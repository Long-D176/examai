import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { hash } from 'argon2';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { ApiExceptionFilter } from './api-exception.filter';

// ts-node giữ emitDecoratorMetadata của Nest; esbuild của Vitest không sinh metadata DI/DTO.
const nestRequire = createRequire(__filename);
nestRequire('ts-node/register/transpile-only');
const { AppModule } = nestRequire('../app.module.ts');

const db = new PrismaClient();
let app: INestApplication;
let id = '';
const email = `completion-${Date.now()}@test.local`;
const password = 'Initial123!';
beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Chỉ dùng DB _test');
  id = (await db.user.create({ data: { email, passwordHash: await hash(password), displayName: 'Bảo mật', role: 'LECTURER', mustChangePassword: true } })).id;
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ApiExceptionFilter());
  await app.init();
});
afterAll(async () => {
  if (id) { await db.session.deleteMany({ where: { userId: id } }); await db.user.delete({ where: { id } }); }
  await app?.close();
  await db.$disconnect();
});

it('T03: hạn chế API, đổi mật khẩu gỡ cờ và thu hồi mọi phiên', async () => {
  const agent = request.agent(app.getHttpServer());
  const login = await agent.post('/api/v1/auth/login').send({ email, password }).expect(201);
  expect(login.body.user.mustChangePassword).toBe(true);
  await agent.get('/api/v1/auth/me').expect(200);
  const blocked = await agent.get('/api/v1/ai/config').expect(403);
  expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
  const csrf = login.body.csrfToken;
  await agent.post('/api/v1/auth/change-password').set('x-csrf-token', csrf).send({ currentPassword: password, newPassword: 'Changed123!', confirmPassword: 'Changed123!' }).expect(201);
  expect((await db.user.findUniqueOrThrow({ where: { id } })).mustChangePassword).toBe(false);
  expect(await db.session.count({ where: { userId: id, revokedAt: null } })).toBe(0);
  await agent.get('/api/v1/auth/me').expect(401);
});

it('T02: config và tạo job qua HTTP khi AI tắt', async () => {
  const previous = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = 'disabled';
  try {
    const agent = request.agent(app.getHttpServer());
    const login = await agent.post('/api/v1/auth/login').send({ email, password: 'Changed123!' }).expect(201);
    expect((await agent.get('/api/v1/ai/config').expect(200)).body.disabled).toBe(true);
    const result = await agent.post('/api/v1/ai/jobs').set('x-csrf-token', login.body.csrfToken).send({ subjectId: '00000000-0000-4000-8000-000000000001', difficulty: 'EASY', count: 1 }).expect(409);
    expect(result.body).toMatchObject({ code: 'AI_DISABLED', message: 'Chức năng AI đang tắt trên máy chủ này' });
    expect(await db.aiGenerationJob.count({ where: { ownerId: id } })).toBe(0);
  } finally {
    if (previous === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = previous;
  }
});

it('T12: metrics chỉ dành cho TECHNICIAN, không lộ định danh hay nội dung thi', async () => {
  await request(app.getHttpServer()).get('/api/v1/admin/operational-metrics').expect(401);
  const agent = request.agent(app.getHttpServer());
  await agent.post('/api/v1/auth/login').send({ email, password: 'Changed123!' }).expect(201);
  await agent.get('/api/v1/admin/operational-metrics').expect(403);
  await db.user.update({ where: { id }, data: { role: 'TECHNICIAN' } });
  const response = await agent.get('/api/v1/admin/operational-metrics').expect(200);
  expect(Object.keys(response.body).sort()).toEqual(['failedAiJobsLast24Hours', 'loginCounterScope', 'loginFailuresLastFiveMinutes', 'overdueAttempts']);
});
