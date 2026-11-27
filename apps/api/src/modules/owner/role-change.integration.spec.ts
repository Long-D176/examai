import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { PrismaClient, type Role } from '@prisma/client';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { hash } from 'argon2';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
import { ApiExceptionFilter } from '../../shared/api-exception.filter';
import { base32Encode, encryptSecret, totp } from './totp';

const nestRequire = createRequire(__filename);
nestRequire('ts-node/register/transpile-only');
const { AppModule } = nestRequire('../../app.module.ts');

const db = new PrismaClient();
const tag = `rc${Date.now().toString(36)}`;
const password = 'OnlyTest123!';
const secret = base32Encode(randomBytes(20));
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const oldKey = process.env.OWNER_TOTP_KEY;
let app: INestApplication;
let ownerId = '';
let ownerCookie = '';
let csrf = '';
let seq = 0;
let passwordHash = '';
const users: string[] = [];
const subjects: string[] = [];
const semesters: string[] = [];
const sections: string[] = [];
const exams: string[] = [];
const adminClasses: string[] = [];

const http = () => request(app.getHttpServer());
const owner = (method: 'post' | 'get', path: string) => http()[method](path).set('Cookie', ownerCookie).set('x-csrf-token', csrf);

async function makeUser(role: Role, extra: Record<string, unknown> = {}) {
  const user = await db.user.create({ data: { email: `${role.toLowerCase()}-${tag}-${++seq}@test.local`, displayName: `${tag} ${seq}`, role, passwordHash, ...extra } });
  users.push(user.id);
  return user;
}
async function makeSubject() {
  const subject = await db.subject.create({ data: { code: `${tag}S${++seq}`.toUpperCase(), name: `${tag} subject ${seq}` } });
  subjects.push(subject.id);
  return subject;
}
async function makeSemester(endsInDays: number) {
  const now = Date.now();
  const semester = await db.semester.create({ data: { code: `${tag}H${++seq}`.toUpperCase(), name: `${tag} hk ${seq}`, academicYear: '2026-2027', startsAt: new Date(now - 90 * 86_400_000), endsAt: new Date(now + endsInDays * 86_400_000) } });
  semesters.push(semester.id);
  return semester;
}
async function makeSection(lecturerId: string, endsInDays = 60) {
  const [subject, semester] = [await makeSubject(), await makeSemester(endsInDays)];
  const section = await db.courseSection.create({ data: { subjectId: subject.id, semesterId: semester.id, lecturerId, code: `${tag}L${++seq}`.toUpperCase(), name: `${tag} lop ${seq}`, legacyTerm: 'HK1' } });
  sections.push(section.id);
  return section;
}
async function makeExam(creatorId: string, status: 'DRAFT' | 'PUBLISHED' | 'CLOSED', authorId?: string) {
  const subject = await makeSubject();
  const exam = await db.exam.create({ data: { creatorId, authorId, subjectId: subject.id, title: `${tag} exam ${++seq}`, status, opensAt: new Date(Date.now() - 3_600_000), closesAt: new Date(Date.now() + 3_600_000), durationSeconds: 1800 } });
  exams.push(exam.id);
  return exam;
}
async function freshTotp() {
  await db.ownerTotp.update({ where: { userId: ownerId }, data: { lastUsedStep: null } });
  return totp(secret);
}
function preview(id: string, body: Record<string, unknown>) {
  return owner('post', `/api/v1/owner/users/${id}/role-change/preview`).send(body);
}
async function commit(id: string, body: Record<string, unknown>) {
  const pre = await preview(id, body);
  return owner('post', `/api/v1/owner/users/${id}/role-change`).send({ ...body, reason: 'Kiểm thử đổi vai trò', expectedUpdatedAt: pre.body.user?.updatedAt ?? new Date().toISOString(), totpCode: await freshTotp() });
}
const codes = (body: { blockers?: { code: string }[] }) => (body.blockers ?? []).map((item) => item.code);

beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Only _test databases');
  process.env.OWNER_TOTP_KEY = randomBytes(32).toString('base64');
  passwordHash = await hash(password);
  const ownerUser = await makeUser('OWNER');
  ownerId = ownerUser.id;
  await db.ownerTotp.create({ data: { userId: ownerId, secretEnc: encryptSecret(secret), confirmedAt: new Date() } });
  const token = randomBytes(32).toString('base64url');
  csrf = randomBytes(24).toString('base64url');
  await db.session.create({ data: { userId: ownerId, audience: 'OWNER', tokenHash: sha(token), expiresAt: new Date(Date.now() + 3_600_000) } });
  ownerCookie = `examai_owner_session=${token}; examai_owner_csrf=${csrf}`;
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ApiExceptionFilter());
  await app.init();
  // Bảo đảm luôn có kỹ thuật viên hoạt động khác để các ca không cố ý thử LAST_TECHNICIAN.
  await makeUser('TECHNICIAN');
});

afterAll(async () => {
  await db.attempt.deleteMany({ where: { examId: { in: exams } } });
  await db.examCandidate.deleteMany({ where: { examId: { in: exams } } });
  await db.exam.deleteMany({ where: { id: { in: exams } } });
  await db.enrollment.deleteMany({ where: { sectionId: { in: sections } } });
  await db.courseSection.deleteMany({ where: { id: { in: sections } } });
  await db.aiGenerationJob.deleteMany({ where: { ownerId: { in: users } } });
  await db.lecturerSubject.deleteMany({ where: { lecturerId: { in: users } } });
  await db.studentProfile.deleteMany({ where: { userId: { in: users } } });
  await db.administrativeClass.deleteMany({ where: { id: { in: adminClasses } } });
  await db.subject.deleteMany({ where: { id: { in: subjects } } });
  await db.semester.deleteMany({ where: { id: { in: semesters } } });
  await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: users } }, { entityId: { in: users } }] } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await app?.close();
  await db.$disconnect();
  if (oldKey === undefined) delete process.env.OWNER_TOTP_KEY; else process.env.OWNER_TOTP_KEY = oldKey;
});

describe('quyền truy cập', () => {
  it('chặn cookie app, chặn đổi chính mình, chặn đổi OWNER và chặn đích OWNER', async () => {
    const student = await makeUser('STUDENT');
    await http().post(`/api/v1/owner/users/${student.id}/role-change/preview`).send({ targetRole: 'LECTURER' }).expect(401);
    await preview(ownerId, { targetRole: 'LECTURER' }).expect(403);
    const other = await makeUser('OWNER');
    await preview(other.id, { targetRole: 'LECTURER' }).expect(403);
    await preview(student.id, { targetRole: 'OWNER' }).expect(400);
    await preview(student.id, { targetRole: 'STUDENT' }).expect(400);
  });
  it('xác nhận cần TOTP hợp lệ', async () => {
    const lecturer = await makeUser('LECTURER');
    const pre = await preview(lecturer.id, { targetRole: 'TECHNICIAN' }).expect(201);
    await owner('post', `/api/v1/owner/users/${lecturer.id}/role-change`).send({ targetRole: 'TECHNICIAN', reason: 'Thiếu mã', expectedUpdatedAt: pre.body.user.updatedAt, totpCode: '000000' }).expect(401);
    expect((await db.user.findUniqueOrThrow({ where: { id: lecturer.id } })).role).toBe('LECTURER');
  });
});

describe('blocker', () => {
  beforeEach(() => undefined);
  it('ATTEMPT_IN_PROGRESS và ACTIVE_CANDIDATE', async () => {
    const technician = await makeUser('TECHNICIAN');
    const student = await makeUser('STUDENT');
    const exam = await makeExam(technician.id, 'PUBLISHED');
    await db.examCandidate.create({ data: { examId: exam.id, studentId: student.id } });
    await db.attempt.create({ data: { examId: exam.id, studentId: student.id, deadlineAt: new Date(Date.now() + 600_000) } });
    const res = await preview(student.id, { targetRole: 'LECTURER' }).expect(201);
    expect(codes(res.body)).toEqual(expect.arrayContaining(['ATTEMPT_IN_PROGRESS', 'ACTIVE_CANDIDATE']));
    expect(res.body.canProceed).toBe(false);
    const done = await commit(student.id, { targetRole: 'LECTURER' });
    expect(done.status).toBe(409);
    expect(done.body.code).toBe('ROLE_CHANGE_BLOCKED');
    expect(codes(done.body.details)).toContain('ATTEMPT_IN_PROGRESS');
  });
  it('ACTIVE_SECTION chỉ tính học kỳ chưa kết thúc', async () => {
    const lecturer = await makeUser('LECTURER');
    await makeSection(lecturer.id, -10);
    expect(codes((await preview(lecturer.id, { targetRole: 'TECHNICIAN' })).body)).not.toContain('ACTIVE_SECTION');
    await makeSection(lecturer.id, 30);
    expect(codes((await preview(lecturer.id, { targetRole: 'TECHNICIAN' })).body)).toContain('ACTIVE_SECTION');
  });
  it('ACTIVE_EXAM cho người tạo và người ra đề, bỏ qua kỳ thi đã đóng', async () => {
    const technician = await makeUser('TECHNICIAN');
    const author = await makeUser('LECTURER');
    await makeExam(technician.id, 'CLOSED');
    expect(codes((await preview(technician.id, { targetRole: 'LECTURER' })).body)).not.toContain('ACTIVE_EXAM');
    await makeExam(technician.id, 'DRAFT', author.id);
    expect(codes((await preview(technician.id, { targetRole: 'LECTURER' })).body)).toContain('ACTIVE_EXAM');
    expect(codes((await preview(author.id, { targetRole: 'STUDENT', studentCode: `${tag}A${++seq}` })).body)).toContain('ACTIVE_EXAM');
  });
  it('ACTIVE_AI_JOB', async () => {
    const lecturer = await makeUser('LECTURER');
    const subject = await makeSubject();
    await db.aiGenerationJob.create({ data: { ownerId: lecturer.id, provider: 'mock', requestedSubjectId: subject.id, requestedDifficulty: 'EASY', requestedCount: 1 } });
    expect(codes((await preview(lecturer.id, { targetRole: 'TECHNICIAN' })).body)).toContain('ACTIVE_AI_JOB');
  });
  it('LAST_TECHNICIAN', async () => {
    const technician = await makeUser('TECHNICIAN');
    const others = await db.user.findMany({ where: { role: 'TECHNICIAN', status: 'ACTIVE', id: { not: technician.id } }, select: { id: true } });
    try {
      await db.user.updateMany({ where: { id: { in: others.map((u) => u.id) } }, data: { status: 'LOCKED' } });
      expect(codes((await preview(technician.id, { targetRole: 'LECTURER' })).body)).toContain('LAST_TECHNICIAN');
    } finally {
      await db.user.updateMany({ where: { id: { in: others.map((u) => u.id) } }, data: { status: 'ACTIVE' } });
    }
  });
  it('STUDENT_CODE_TAKEN và bắt buộc mã sinh viên', async () => {
    const holder = await makeUser('STUDENT');
    const code = `${tag}C${++seq}`.toUpperCase();
    await db.studentProfile.create({ data: { userId: holder.id, studentCode: code } });
    const lecturer = await makeUser('LECTURER');
    await preview(lecturer.id, { targetRole: 'STUDENT' }).expect(400);
    expect(codes((await preview(lecturer.id, { targetRole: 'STUDENT', studentCode: code })).body)).toContain('STUDENT_CODE_TAKEN');
  });
});

describe('xác nhận', () => {
  it('STUDENT → LECTURER: rút lớp, giữ hồ sơ, thu hồi phiên, ghi nhật ký', async () => {
    const lecturer = await makeUser('LECTURER');
    const section = await makeSection(lecturer.id, 30);
    const student = await makeUser('STUDENT');
    const code = `${tag}P${++seq}`.toUpperCase();
    await db.studentProfile.create({ data: { userId: student.id, studentCode: code } });
    await db.enrollment.create({ data: { sectionId: section.id, studentId: student.id } });
    const token = randomBytes(32).toString('base64url');
    await db.session.create({ data: { userId: student.id, tokenHash: sha(token), expiresAt: new Date(Date.now() + 3_600_000) } });
    await http().get('/api/v1/auth/me').set('Cookie', `examai_session=${token}`).expect(200);

    const done = await commit(student.id, { targetRole: 'LECTURER' });
    expect(done.status).toBe(201);
    expect(done.body.user.role).toBe('LECTURER');
    expect((await db.enrollment.findFirstOrThrow({ where: { studentId: student.id } })).status).toBe('WITHDRAWN');
    expect((await db.studentProfile.findUniqueOrThrow({ where: { userId: student.id } })).studentCode).toBe(code);
    await http().get('/api/v1/auth/me').set('Cookie', `examai_session=${token}`).expect(401);
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: student.id, action: 'Đổi vai trò' } });
    expect(audit.diff).toMatchObject({ role: { from: 'STUDENT', to: 'LECTURER' }, withdrawnEnrollments: [section.id] });
  });
  it('LECTURER → STUDENT → LECTURER: xóa phân công môn, không tự khôi phục', async () => {
    const lecturer = await makeUser('LECTURER', { canReviewQuestions: true });
    const subject = await makeSubject();
    await db.lecturerSubject.create({ data: { lecturerId: lecturer.id, subjectId: subject.id } });
    const adminClass = await db.administrativeClass.create({ data: { code: `${tag}K${++seq}`.toUpperCase(), name: 'Lớp kiểm thử' } });
    adminClasses.push(adminClass.id);
    const first = await commit(lecturer.id, { targetRole: 'STUDENT', studentCode: `${tag}R${++seq}`, administrativeClassId: adminClass.id });
    expect(first.status).toBe(201);
    expect(await db.lecturerSubject.count({ where: { lecturerId: lecturer.id } })).toBe(0);
    const profile = await db.studentProfile.findUniqueOrThrow({ where: { userId: lecturer.id } });
    expect(profile.administrativeClassId).toBe(adminClass.id);
    const back = await commit(lecturer.id, { targetRole: 'LECTURER' });
    expect(back.status).toBe(201);
    const user = await db.user.findUniqueOrThrow({ where: { id: lecturer.id } });
    expect(user.role).toBe('LECTURER');
    expect(user.canReviewQuestions).toBe(false);
    expect(await db.lecturerSubject.count({ where: { lecturerId: lecturer.id } })).toBe(0);
  });
  it('khóa lạc quan: tài khoản thay đổi sau xem trước → 409 USER_CHANGED', async () => {
    const lecturer = await makeUser('LECTURER');
    const pre = await preview(lecturer.id, { targetRole: 'TECHNICIAN' }).expect(201);
    await db.user.update({ where: { id: lecturer.id }, data: { displayName: `${tag} renamed` } });
    const res = await owner('post', `/api/v1/owner/users/${lecturer.id}/role-change`).send({ targetRole: 'TECHNICIAN', reason: 'Đổi sau xem trước', expectedUpdatedAt: pre.body.user.updatedAt, totpCode: await freshTotp() });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('USER_CHANGED');
  });
  it('hai yêu cầu đồng thời hạ hai kỹ thuật viên cuối: chỉ một thành công', async () => {
    const a = await makeUser('TECHNICIAN');
    const b = await makeUser('TECHNICIAN');
    const others = await db.user.findMany({ where: { role: 'TECHNICIAN', status: 'ACTIVE', id: { notIn: [a.id, b.id] } }, select: { id: true } });
    try {
      await db.user.updateMany({ where: { id: { in: others.map((u) => u.id) } }, data: { status: 'LOCKED' } });
      const [pa, pb] = await Promise.all([preview(a.id, { targetRole: 'LECTURER' }), preview(b.id, { targetRole: 'LECTURER' })]);
      await db.ownerTotp.update({ where: { userId: ownerId }, data: { lastUsedStep: null } });
      // Hai mã của hai bước liền nhau để lần dùng mã thứ hai không bị chặn vì dùng lại.
      const now = Date.now() / 1000;
      const results = await Promise.all([
        owner('post', `/api/v1/owner/users/${a.id}/role-change`).send({ targetRole: 'LECTURER', reason: 'Đồng thời A', expectedUpdatedAt: pa.body.user.updatedAt, totpCode: totp(secret, now - 30) }),
        owner('post', `/api/v1/owner/users/${b.id}/role-change`).send({ targetRole: 'LECTURER', reason: 'Đồng thời B', expectedUpdatedAt: pb.body.user.updatedAt, totpCode: totp(secret, now) }),
      ]);
      const roles = await db.user.findMany({ where: { id: { in: [a.id, b.id] } }, select: { role: true } });
      expect(roles.filter((r) => r.role === 'TECHNICIAN')).toHaveLength(1);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    } finally {
      await db.user.updateMany({ where: { id: { in: others.map((u) => u.id) } }, data: { status: 'ACTIVE' } });
    }
  });
});
