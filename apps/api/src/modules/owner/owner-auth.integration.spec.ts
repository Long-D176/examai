import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { hash } from 'argon2';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { randomBytes, createHash } from 'node:crypto';
import { ApiExceptionFilter } from '../../shared/api-exception.filter';
import { base32Encode, encryptSecret, totp } from './totp';

const nestRequire = createRequire(__filename);
nestRequire('ts-node/register/transpile-only');
const { AppModule } = nestRequire('../../app.module.ts');
const db = new PrismaClient();
const suffix = `owner-${Date.now()}`;
const password = 'OnlyTest123!';
const secret = base32Encode(randomBytes(20));
const ids: string[] = [];
let ownerId = '', techId = '', csrf = '';
let app: INestApplication;
let agent: ReturnType<typeof request.agent>;
let appAgent: ReturnType<typeof request.agent>;
const oldKey = process.env.OWNER_TOTP_KEY;
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Only _test databases');
  process.env.OWNER_TOTP_KEY = randomBytes(32).toString('base64');
  const passwordHash = await hash(password);
  for (const role of ['OWNER', 'TECHNICIAN'] as const) {
    const user = await db.user.create({ data: { email: `${role.toLowerCase()}-${suffix}@test.local`, displayName: suffix, role, passwordHash } });
    ids.push(user.id); if (role === 'OWNER') ownerId = user.id; else techId = user.id;
  }
  await db.ownerTotp.create({ data: { userId: ownerId, secretEnc: encryptSecret(secret) } });
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1'); app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ApiExceptionFilter()); await app.init();
  agent = request.agent(app.getHttpServer()); appAgent = request.agent(app.getHttpServer());
});
afterAll(async () => {
  await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { entityId: { in: ids } }] } });
  await db.studentProfile.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await app?.close(); await db.$disconnect();
  if (oldKey === undefined) delete process.env.OWNER_TOTP_KEY; else process.env.OWNER_TOTP_KEY = oldKey;
});
async function challenge() {
  const token = randomBytes(32).toString('base64url');
  await db.ownerLoginChallenge.create({ data: { userId: ownerId, tokenHash: sha(token), expiresAt: new Date(Date.now() + 300000) } });
  return token;
}
it('rejects roles at the wrong login endpoint with generic errors', async () => {
  const wrongApp = await agent.post('/api/v1/auth/login').send({ email: `owner-${suffix}@test.local`, password }).expect(401);
  const wrongOwner = await agent.post('/api/v1/owner/auth/login').send({ email: `technician-${suffix}@test.local`, password }).expect(401);
  expect(wrongApp.body.message).toEqual(wrongOwner.body.message);
});
it('password creates only challenge; first TOTP confirms enrollment and issues strict owner cookies', async () => {
  const login = await agent.post('/api/v1/owner/auth/login').send({ email: `owner-${suffix}@test.local`, password }).expect(201);
  expect(login.headers['set-cookie']).toBeUndefined();
  expect(await db.session.count({ where: { userId: ownerId } })).toBe(0);
  await agent.get('/api/v1/owner/auth/me').expect(401);
  const verified = await agent.post('/api/v1/owner/auth/verify').send({ challenge: login.body.challenge, code: totp(secret) }).expect(201);
  csrf = verified.body.csrfToken;
  expect((verified.headers['set-cookie'] as unknown as string[]).every((cookie: string) => cookie.includes('SameSite=Strict') && cookie.includes('examai_owner_'))).toBe(true);
  expect((await db.ownerTotp.findUniqueOrThrow({ where: { userId: ownerId } })).confirmedAt).not.toBeNull();
  await agent.get('/api/v1/owner/auth/me').expect(200);
  await agent.post('/api/v1/owner/auth/verify').send({ challenge: login.body.challenge, code: totp(secret) }).expect(401);
});
it('rejects replay on another challenge, expired challenges and the sixth attempt', async () => {
  const replay = await challenge();
  await agent.post('/api/v1/owner/auth/verify').send({ challenge: replay, code: totp(secret) }).expect(401);
  const expired = await challenge();
  await db.ownerLoginChallenge.update({ where: { tokenHash: sha(expired) }, data: { expiresAt: new Date(0) } });
  await agent.post('/api/v1/owner/auth/verify').send({ challenge: expired, code: totp(secret) }).expect(401);
  const exhausted = await challenge();
  for (let i = 0; i < 5; i++) await agent.post('/api/v1/owner/auth/verify').send({ challenge: exhausted, code: 'xxxxxx' }).expect(401);
  expect((await db.ownerLoginChallenge.findUniqueOrThrow({ where: { tokenHash: sha(exhausted) } })).attempts).toBe(5);
  await db.ownerTotp.update({ where: { userId: ownerId }, data: { lastUsedStep: null } });
  await agent.post('/api/v1/owner/auth/verify').send({ challenge: exhausted, code: totp(secret) }).expect(401);
});
it('checks audience even when attacker renames cookie, and keeps APP working', async () => {
  const logged = await appAgent.post('/api/v1/auth/login').send({ email: `technician-${suffix}@test.local`, password }).expect(201);
  await appAgent.get('/api/v1/owner/users').expect(401);
  await agent.get('/api/v1/users').expect(401);
  const appCookie = (logged.headers['set-cookie'] as unknown as string[]).find(c => c.startsWith('examai_session='))!.split(';')[0];
  await request(app.getHttpServer()).get('/api/v1/owner/users').set('Cookie', appCookie.replace('examai_session', 'examai_owner_session')).expect(401);
  const token = randomBytes(32).toString('base64url');
  await db.session.create({ data: { userId: ownerId, audience: 'OWNER', tokenHash: sha(token), expiresAt: new Date(Date.now() + 60000) } });
  await request(app.getHttpServer()).get('/api/v1/users').set('Cookie', `examai_session=${token}`).expect(401);
  await appAgent.get('/api/v1/users').expect(200);
});
it.each(['TECHNICIAN', 'LECTURER', 'STUDENT'])('owner creates %s with forced password change', async role => {
  const result = await agent.post('/api/v1/owner/users').set('x-csrf-token', csrf).send({ email: `${role.toLowerCase()}-new-${suffix}@test.local`, displayName: suffix, role, password }).expect(201);
  ids.push(result.body.id); expect(result.body.mustChangePassword).toBe(true);
  expect(result.body).not.toHaveProperty('passwordHash');
});
it('owner import uses owner audience/CSRF, shared validation and actor audit; replay returns no passwords', async () => {
  const file = Buffer.from(`Họ tên,Email,Vai trò,Mã SV
Import Student,import-student-${suffix}@test.local,STUDENT,IS${Date.now()}
Import Lecturer,import-lecturer-${suffix}@test.local,LECTURER,
Skip Tech,skip-tech-${suffix}@test.local,TECHNICIAN,
Skip Owner,skip-owner-${suffix}@test.local,OWNER,`);
  const path = '/api/v1/owner/users/import';
  await request(app.getHttpServer()).post(path + '/preview').attach('file', file, 'users.csv').expect(401);
  await appAgent.post(path + '/preview').attach('file', file, 'users.csv').expect(401);
  await agent.post(path + '/preview').attach('file', file, 'users.csv').expect(403);
  const rejected = await agent.post(path + '/preview').set('x-csrf-token', csrf)
    .attach('file', Buffer.from('MZgiả đuôi CSV'), 'users.csv').expect(400);
  expect(rejected.body.message).toBe('Tệp không đúng định dạng hoặc bị hỏng. Hãy dùng tệp mẫu.');
  const preview = await agent.post(path + '/preview').set('x-csrf-token', csrf).attach('file', file, 'users.csv').expect(201);
  expect(preview.body.summary).toMatchObject({ create: 2, skipped: 2 });
  expect(JSON.stringify(preview.body)).not.toContain('password');
  const rows = preview.body.rows.filter((r: { action: string }) => r.action === 'CREATE').map((r: Record<string, unknown>) => ({ rowNumber: r.rowNumber, displayName: r.displayName, email: r.email, role: r.role, studentCode: r.studentCode }));
  await agent.post(path + '/commit').send({ rows }).expect(403);
  await agent.post(path + '/commit').set('x-csrf-token', csrf).send({ rows: [{ ...rows[0], role: 'OWNER' }] }).expect(400);
  // Express rejects this oversized JSON before DTO validation; preview also enforces 2,000 rows.
  await agent.post(path + '/commit').set('x-csrf-token', csrf).send({ rows: Array.from({ length: 2001 }, () => rows[0]) }).expect(413);
  const committed = await agent.post(path + '/commit').set('x-csrf-token', csrf).send({ rows }).expect(201);
  const users = await db.user.findMany({ where: { email: { in: rows.map((r: { email: string }) => r.email) } } });
  ids.push(...users.map(u => u.id));
  expect(committed.body.created).toBe(2);
  expect(committed.body.credentials).toHaveLength(2);
  expect(users.every(u => u.mustChangePassword)).toBe(true);
  const audit = await db.auditLog.findFirstOrThrow({ where: { actorId: ownerId, action: 'Nhập danh sách tài khoản' }, orderBy: { createdAt: 'desc' } });
  expect(audit.diff).toMatchObject({ created: 2 });
  expect(JSON.stringify(audit)).not.toMatch(/password/i);
  const replay = await agent.post(path + '/commit').set('x-csrf-token', csrf).send({ rows }).expect(201);
  expect(replay.body).toMatchObject({ created: 0, existing: 2, credentials: [] });
  const lookup = await agent.get('/api/v1/owner/lookups').expect(200);
  expect(Array.isArray(lookup.body.courseSections)).toBe(true);
  for (const format of ['xlsx', 'csv']) {
    const template = await agent.get(path + '/template?format=' + format).expect(200);
    expect(template.headers['content-disposition']).toContain('attachment');
  }
});
it('rejects creation of OWNER, missing owner CSRF and mutations of OWNER', async () => {
  await agent.post('/api/v1/owner/users').set('x-csrf-token', csrf).send({ email: `denied-${suffix}@test.local`, displayName: suffix, role: 'OWNER', password }).expect(400);
  await agent.patch(`/api/v1/owner/users/${techId}`).send({ status: 'LOCKED' }).expect(403);
  await agent.patch(`/api/v1/owner/users/${ownerId}`).set('x-csrf-token', csrf).send({ status: 'LOCKED' }).expect(403);
  await agent.post(`/api/v1/owner/users/${ownerId}/reset-password`).set('x-csrf-token', csrf).send({ newPassword: password }).expect(403);
});
it('requires a fresh TOTP for technician reset, revokes sessions and prevents reuse', async () => {
  await agent.post(`/api/v1/owner/users/${techId}/reset-password`).set('x-csrf-token', csrf).send({ newPassword: password }).expect(401);
  await db.ownerTotp.update({ where: { userId: ownerId }, data: { lastUsedStep: null } });
  await agent.post(`/api/v1/owner/users/${techId}/reset-password`).set('x-csrf-token', csrf).send({ newPassword: password, totpCode: totp(secret) }).expect(201);
  await appAgent.get('/api/v1/auth/me').expect(401);
  await agent.patch(`/api/v1/owner/users/${techId}`).set('x-csrf-token', csrf).send({ status: 'LOCKED', totpCode: totp(secret) }).expect(401);
});
it('cannot lock the last active technician', async () => {
  const others = await db.user.findMany({ where: { role: 'TECHNICIAN', status: 'ACTIVE', id: { not: techId } }, select: { id: true } });
  try {
    await db.user.updateMany({ where: { id: { in: others.map(u => u.id) } }, data: { status: 'LOCKED' } });
    await agent.patch(`/api/v1/owner/users/${techId}`).set('x-csrf-token', csrf).send({ status: 'LOCKED', totpCode: totp(secret) }).expect(409);
    expect((await db.user.findUniqueOrThrow({ where: { id: techId } })).status).toBe('ACTIVE');
  } finally { await db.user.updateMany({ where: { id: { in: others.map(u => u.id) } }, data: { status: 'ACTIVE' } }); }
});
it('one challenge and TOTP can issue only one session under concurrent verification', async () => {
  await db.ownerTotp.update({ where: { userId: ownerId }, data: { lastUsedStep: null } });
  const token = await challenge();
  const results = await Promise.all([1, 2].map(() => request(app.getHttpServer()).post('/api/v1/owner/auth/verify').send({ challenge: token, code: totp(secret) })));
  expect(results.map(r => r.status).sort()).toEqual([201, 401]);
});
it('recovery codes are one-use and cannot replace initial enrollment', async () => {
  const recovery = randomBytes(12).toString('hex');
  await db.ownerRecoveryCode.create({ data: { userId: ownerId, codeHash: await hash(recovery) } });
  const first = await challenge();
  await agent.post('/api/v1/owner/auth/verify').send({ challenge: first, code: recovery }).expect(201);
  const second = await challenge();
  await agent.post('/api/v1/owner/auth/verify').send({ challenge: second, code: recovery }).expect(401);
  await db.ownerTotp.update({ where: { userId: ownerId }, data: { confirmedAt: null } });
  const another = randomBytes(12).toString('hex');
  await db.ownerRecoveryCode.create({ data: { userId: ownerId, codeHash: await hash(another) } });
  await agent.post('/api/v1/owner/auth/verify').send({ challenge: second, code: another }).expect(401);
});
