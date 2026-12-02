import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { hash } from 'argon2';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { ApiExceptionFilter } from '../../shared/api-exception.filter';

const nestRequire = createRequire(__filename);
nestRequire('ts-node/register/transpile-only');
const { AppModule } = nestRequire('../../app.module.ts');
const db = new PrismaClient();
let app: INestApplication;
let agent: ReturnType<typeof request.agent>;
let csrf = '';
const ids: string[] = [];
const suffix = `rolesplit-${Date.now()}`;
const password = 'OnlyTest123!';
let ownerId = '';
let technicianId = '';

beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Only _test databases');
  const passwordHash = await hash(password);
  for (const role of ['TECHNICIAN', 'OWNER'] as const) {
    const user = await db.user.create({ data: { email: `${role.toLowerCase()}-${suffix}@test.local`, displayName: suffix, role, passwordHash } });
    ids.push(user.id);
    if (role === 'OWNER') ownerId = user.id; else technicianId = user.id;
  }
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ApiExceptionFilter());
  await app.init();
  agent = request.agent(app.getHttpServer());
  const login = await agent.post('/api/v1/auth/login').send({ email: `TECHNICIAN-${suffix}@test.local`, password }).expect(201);
  csrf = login.body.csrfToken;
});

afterAll(async () => {
  await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { entityId: { in: ids } }] } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await app?.close();
  await db.$disconnect();
});

it.each(['LECTURER', 'STUDENT'])('creates %s', async (role) => {
  const response = await agent.post('/api/v1/users').set('x-csrf-token', csrf).send({ role, email: `${role}-${suffix}@test.local`, displayName: suffix, password }).expect(201);
  ids.push(response.body.id);
  expect(response.body.role).toBe(role);
});

it.each(['TECHNICIAN', 'OWNER'])('cannot create %s', async (role) => {
  await agent.post('/api/v1/users').set('x-csrf-token', csrf).send({ role, email: `denied-${role}-${suffix}@test.local`, displayName: suffix, password }).expect(403);
});

it.each(['TECHNICIAN', 'OWNER'])('cannot edit, lock or reset %s', async (role) => {
  const id = role === 'OWNER' ? ownerId : technicianId;
  const before = await db.user.findUniqueOrThrow({ where: { id } });
  await agent.patch(`/api/v1/users/${id}`).set('x-csrf-token', csrf).send({ displayName: 'Changed' }).expect(403);
  await agent.patch(`/api/v1/users/${id}`).set('x-csrf-token', csrf).send({ status: 'LOCKED' }).expect(403);
  await agent.post(`/api/v1/users/${id}/reset-password`).set('x-csrf-token', csrf).send({ currentPassword: password, newPassword: 'NewTest123!' }).expect(403);
  const after = await db.user.findUniqueOrThrow({ where: { id } });
  expect(after.displayName).toBe(before.displayName);
  expect(after.status).toBe(before.status);
  expect(after.passwordHash === before.passwordHash).toBe(true);
});

it('hides OWNER from list and export, rejects OWNER filter, keeps technicians visible', async () => {
  await agent.get(`/api/v1/users/${ownerId}/detail`).expect(404);
  await agent.get(`/api/v1/users/${technicianId}/detail`).expect(200);
  await agent.get('/api/v1/users?role=OWNER').expect(400);
  const list = await agent.get('/api/v1/users').query({ search: suffix }).expect(200);
  expect(list.body.items.some((u: { id: string }) => u.id === ownerId)).toBe(false);
  expect(list.body.items.some((u: { id: string }) => u.id === technicianId)).toBe(true);
  const exported = await agent.get('/api/v1/users/export').query({ format: 'csv', search: suffix }).expect(200);
  expect(exported.text.toLowerCase()).not.toContain(`owner-${suffix}`);
});

it('hides owner actor and owner target from audit items, counts and action choices', async () => {
  const hiddenAction = `hidden-${suffix}`;
  await db.auditLog.createMany({ data: [
    { actorId: ownerId, action: hiddenAction, entityType: 'Người dùng', entityId: technicianId },
    { actorId: technicianId, action: hiddenAction, entityType: 'Người dùng', entityId: ownerId },
    { actorId: technicianId, action: `visible-${suffix}`, entityType: 'Người dùng', entityId: technicianId },
  ] });
  const response = await agent.get('/api/v1/audit').query({ search: suffix }).expect(200);
  expect(response.body.items.some((item: { action: string }) => item.action === hiddenAction)).toBe(false);
  expect(response.body.actions).not.toContain(hiddenAction);
  const hidden = await agent.get('/api/v1/audit').query({ action: hiddenAction }).expect(200);
  expect(hidden.body.pagination.total).toBe(0);
});

it('skips privileged import labels and existing owner email without exposing its id', async () => {
  const csv = [
    'Họ và tên,Email,Vai trò',
    `Test Admin,new-admin-${suffix}@test.local,Admin`,
    `Test Technician,new-tech-${suffix}@test.local,Kỹ thuật viên`,
    `Existing Account,OWNER-${suffix}@test.local,Giảng viên`,
  ].join('\n');
  const response = await agent.post('/api/v1/admin/students/import/preview')
    .set('x-csrf-token', csrf).attach('file', Buffer.from(csv), 'roster.csv').expect(201);
  expect(response.body.summary.skipped).toBe(3);
  expect(response.body.rows.every((row: { action: string }) => row.action === 'SKIP')).toBe(true);
  expect(JSON.stringify(response.body)).not.toContain(ownerId);
});

it('từ chối tệp CSV giả đuôi trong luồng nhập tài khoản của Kỹ thuật viên', async () => {
  const response = await agent.post('/api/v1/admin/students/import/preview')
    .set('x-csrf-token', csrf).attach('file', Buffer.from('MZgiả đuôi CSV'), 'roster.csv').expect(400);
  expect(response.body.message).toBe('Tệp không đúng định dạng hoặc bị hỏng. Hãy dùng tệp mẫu.');
});
