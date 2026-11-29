import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { hash } from 'argon2';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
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
const subjectIds: string[] = [];
const docs: string[] = [];
const suffix = Date.now();
const previous = process.env.AI_PROVIDER;
let network: ReturnType<typeof vi.spyOn>;
const path = '/api/v1/ai/subject-check';
const body = () => ({ documentId: docs[0], subjectId: subjectIds[0] });

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL ?? '');
  // CI dùng localhost; máy dev Windows dùng 127.0.0.1. Chỉ nhận database cục bộ tên kết thúc bằng _test.
  if (!url.pathname.endsWith('_test') || !['127.0.0.1', 'localhost'].includes(url.hostname)) throw new Error('Requires an isolated local _test DB');
  process.env.AI_PROVIDER = 'mock';
  network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'));
  for (let i = 0; i < 2; i++) ids.push((await db.user.create({ data: { email: `subject-${suffix}-${i}@test.local`, passwordHash: await hash('Subject123!'), displayName: 'Test', role: 'LECTURER', mustChangePassword: false } })).id);
  for (const [i, name] of ['Mạng', 'Sinh học', 'Ngoài phân công'].entries()) subjectIds.push((await db.subject.create({ data: { code: `S-${suffix}-${i}`, name } })).id);
  await db.lecturerSubject.createMany({ data: subjectIds.slice(0, 2).map(subjectId => ({ subjectId, lecturerId: ids[0] })) });
  for (let i = 0; i < 3; i++) docs.push((await db.knowledgeDocument.create({ data: {
    ownerId: ids[i === 1 ? 1 : 0], sourceName: 'Synthetic test', contentHash: `s-${suffix}-${i}`, storagePath: 'test-only', status: i === 2 ? 'PENDING' : 'READY',
    chunks: { create: { page: 1, ordinal: 0, text: 'Sinh học' } },
  } })).id);
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1'); app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ApiExceptionFilter()); await app.init();
  agent = request.agent(app.getHttpServer());
  const login = await agent.post('/api/v1/auth/login').send({ email: `subject-${suffix}-0@test.local`, password: 'Subject123!' }).expect(201);
  csrf = login.body.csrfToken;
});
afterAll(async () => {
  network?.mockRestore();
  if (previous === undefined) delete process.env.AI_PROVIDER; else process.env.AI_PROVIDER = previous;
  await app?.close();
  await db.aiGenerationJob.deleteMany({ where: { ownerId: { in: ids } } });
  await db.knowledgeDocument.deleteMany({ where: { id: { in: docs } } });
  await db.lecturerSubject.deleteMany({ where: { lecturerId: { in: ids } } });
  await db.subject.deleteMany({ where: { id: { in: subjectIds } } });
  await db.session.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

it('requires login, lecturer role and CSRF', async () => {
  await request(app.getHttpServer()).post(path).send(body()).expect(401);
  await agent.post(path).send(body()).expect(403);
  for (const role of ['STUDENT', 'TECHNICIAN'] as const) {
    await db.user.update({ where: { id: ids[0] }, data: { role } });
    await agent.post(path).set('x-csrf-token', csrf).send(body()).expect(403);
  }
  await db.user.update({ where: { id: ids[0] }, data: { role: 'LECTURER' } });
});
it('checks assignment and hides documents belonging to others or not READY', async () => {
  await agent.post(path).set('x-csrf-token', csrf).send({ ...body(), subjectId: subjectIds[2] }).expect(403);
  for (const documentId of [docs[1], docs[2], '00000000-0000-4000-8000-000000000000']) await agent.post(path).set('x-csrf-token', csrf).send({ ...body(), documentId }).expect(404);
  await agent.post(path).set('x-csrf-token', csrf).send({ ...body(), documentId: 'invalid' }).expect(400);
});
it('returns only public fields, does not write jobs or call network in mock', async () => {
  const before = await db.aiGenerationJob.count();
  const response = await agent.post(path).set('x-csrf-token', csrf).send(body()).expect(200);
  expect(response.body).toEqual({ status: 'MISMATCH', suggested: { id: subjectIds[1], name: 'Sinh học' }, reason: 'Trùng từ với môn, chủ đề hoặc câu trong ngân hàng.', isMock: true });
  expect(await db.aiGenerationJob.count()).toBe(before);
  expect(network).not.toHaveBeenCalled();
});
it('returns AI_DISABLED and accepts legacy quality through the real ValidationPipe', async () => {
  process.env.AI_PROVIDER = 'disabled';
  const response = await agent.post(path).set('x-csrf-token', csrf).send(body()).expect(409);
  expect(response.body.code).toBe('AI_DISABLED');
  process.env.AI_PROVIDER = 'mock';
  const job = await agent.post('/api/v1/ai/jobs').set('x-csrf-token', csrf).send({ subjectId: subjectIds[0], quality: 'FAST', count: 1, difficulty: 'EASY' }).expect(202);
  expect((await db.aiGenerationJob.findUniqueOrThrow({ where: { id: job.body.id } })).quality).toBe('THOROUGH');
});
it('limits subject checks to 20 per minute', async () => {
  const statuses: number[] = [];
  for (let i = 0; i < 21; i++) statuses.push((await agent.post(path).set('x-csrf-token', csrf).send(body())).status);
  expect(statuses).toContain(200);
  expect(statuses.at(-1)).toBe(429);
});
