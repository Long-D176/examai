import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PrismaClient, type Role } from '@prisma/client';
import { hash } from 'argon2';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ApiExceptionFilter } from '../../shared/api-exception.filter';

const nestRequire = createRequire(__filename);
nestRequire('ts-node/register/transpile-only');
const { AppModule } = nestRequire('../../app.module.ts');
const db = new PrismaClient();
const tag = `account-roles-${randomUUID().slice(0, 8)}`;
const password = 'OnlyAccountTest123!';
const userIds: string[] = [];
const subjectIds: string[] = [];
const classIds: string[] = [];
let semesterId: string;
let technicianId: string;
let lecturerWithReview: string;
let lecturerWithoutReview: string;
let lecturerWithoutSubject: string;
let studentA: string;
let studentB: string;
let app: INestApplication;
let technician: ReturnType<typeof request.agent>;
let lecturer: ReturnType<typeof request.agent>;
let csrf: string;
const base = '/api/v1/users';

beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw Error('Cần database _test');
  const passwordHash = await hash(password);
  const createUser = async (label: string, role: Role) => {
    const { id } = await db.user.create({ data: { email: `${label}-${tag}@test.local`, displayName: `${label} ${tag}`, role, passwordHash } });
    userIds.push(id);
    return id;
  };
  technicianId = await createUser('ktv', 'TECHNICIAN');
  lecturerWithReview = await createUser('gv-on', 'LECTURER');
  lecturerWithoutReview = await createUser('gv-off', 'LECTURER');
  lecturerWithoutSubject = await createUser('gv-zero', 'LECTURER');
  studentA = await createUser('sv-a', 'STUDENT');
  studentB = await createUser('sv-b', 'STUDENT');
  await db.studentProfile.create({ data: { userId: studentA, studentCode: tag } });
  for (const letter of ['A', 'B']) {
    subjectIds.push((await db.subject.create({ data: { code: `${tag}-${letter}`, name: `Môn ${letter}` } })).id);
  }
  await db.lecturerSubject.createMany({ data: [
    { lecturerId: lecturerWithReview, subjectId: subjectIds[0] },
    { lecturerId: lecturerWithoutReview, subjectId: subjectIds[1] },
  ] });
  await db.user.update({ where: { id: lecturerWithReview }, data: { canReviewQuestions: true } });
  semesterId = (await db.semester.create({ data: {
    code: tag, name: tag, academicYear: '2026-2027', startsAt: new Date('2026-08-01'), endsAt: new Date('2026-12-31'),
  } })).id;
  for (const letter of ['A', 'B']) {
    classIds.push((await db.courseSection.create({ data: {
      code: `${tag}-${letter}`, name: `Lớp ${letter}`, semesterId, legacyTerm: tag,
      lecturerId: lecturerWithReview, subjectId: subjectIds[0],
    } })).id);
  }
  await db.enrollment.create({ data: { studentId: studentA, sectionId: classIds[0] } });
  app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('api/v1');
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.useGlobalFilters(new ApiExceptionFilter());
  await app.init();
  technician = request.agent(app.getHttpServer());
  lecturer = request.agent(app.getHttpServer());
  csrf = (await technician.post('/api/v1/auth/login').send({ email: `ktv-${tag}@test.local`, password }).expect(201)).body.csrfToken;
  await lecturer.post('/api/v1/auth/login').send({ email: `gv-on-${tag}@test.local`, password }).expect(201);
});

afterAll(async () => {
  await app?.close();
  if (userIds.length) {
    await db.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
    await db.enrollment.deleteMany({ where: { sectionId: { in: classIds } } });
    await db.courseSection.deleteMany({ where: { id: { in: classIds } } });
    if (semesterId) await db.semester.delete({ where: { id: semesterId } });
    await db.studentProfile.deleteMany({ where: { userId: { in: userIds } } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.subject.deleteMany({ where: { id: { in: subjectIds } } });
  }
  await db.$disconnect();
});

it('lọc giảng viên, phân trang gọn và giữ bộ lọc khi xuất', async () => {
  for (const [review, expected] of [['on', lecturerWithReview], ['off', lecturerWithoutReview], ['nosubj', lecturerWithoutSubject]]) {
    const { body } = await technician.get(base).query({ search: tag, role: 'LECTURER', review, view: 'summary', pageSize: 1 }).expect(200);
    expect(body.pagination.total).toBe(1);
    expect(body.items.map(({ id }: { id: string }) => id)).toEqual([expected]);
    expect(body.items[0]).not.toHaveProperty('subjectAssignments');
  }
  const subject = { search: tag, role: 'LECTURER', subjectId: subjectIds[0] };
  const { body } = await technician.get(base).query({ ...subject, view: 'summary' }).expect(200);
  expect(body.items).toMatchObject([{ id: lecturerWithReview, sectionCount: 2, subjectCount: 1 }]);
  const exported = await technician.get(`${base}/export`).query({ ...subject, format: 'csv', review: 'on' }).expect(200);
  expect(exported.text).toContain(`gv-on-${tag}`);
  expect(exported.text).not.toContain(`gv-off-${tag}`);
  const students = await technician.get(base).query({ search: tag, role: 'STUDENT', classId: classIds[0], view: 'summary' }).expect(200);
  expect(students.body.items).toMatchObject([{ id: studentA, studentCode: tag, sectionCount: 1 }]);
  const detail = await technician.get(`${base}/${lecturerWithReview}/detail`).expect(200);
  expect(detail.body.subjectAssignments).toMatchObject([{ subject: { id: subjectIds[0] } }]);
});

it('từ chối bộ lọc sai, vai trò khác và thao tác thiếu CSRF', async () => {
  for (const [query, message] of [
    [{ review: 'invalid' }, 'Bộ lọc quyền duyệt không hợp lệ'],
    [{ subjectId: 'invalid' }, 'Môn phụ trách không hợp lệ'],
  ] as const) {
    expect((await technician.get(base).query(query).expect(400)).body.message).toBe(message);
  }
  await lecturer.get(base).query({ review: 'on' }).expect(403);
  await lecturer.post(`${base}/bulk/review`).send({ userIds: [lecturerWithoutReview], canReviewQuestions: true }).expect(403);
  await technician.post(`${base}/bulk/review`).send({ userIds: [lecturerWithoutReview], canReviewQuestions: true }).expect(403);
});

it('cấp và thu quyền theo lô, ghi audit và giới hạn 200 tài khoản', async () => {
  const post = (userIds: string[], canReviewQuestions: boolean) =>
    technician.post(`${base}/bulk/review`).set('x-csrf-token', csrf).send({ userIds, canReviewQuestions });
  await post(Array.from({ length: 201 }, () => randomUUID()), true).expect(400);
  const grant = await post([lecturerWithReview, lecturerWithoutReview, lecturerWithoutSubject, studentA, technicianId], true).expect(201);
  expect(grant.body.updated).toBe(1);
  expect(grant.body.skipped).toEqual([
    { id: lecturerWithReview, reason: 'Quyền duyệt đã ở trạng thái yêu cầu' },
    { id: lecturerWithoutSubject, reason: 'Giảng viên chưa có môn phụ trách' },
    { id: studentA, reason: 'Không tìm thấy giảng viên' },
    { id: technicianId, reason: 'Không tìm thấy giảng viên' },
  ]);
  const revoke = await post([lecturerWithoutReview], false).expect(201);
  expect(revoke.body).toEqual({ updated: 1, skipped: [] });
  const audit = await db.auditLog.findMany({ where: { actorId: technicianId, entityId: lecturerWithoutReview } });
  expect(audit.map(({ action }) => action)).toEqual(expect.arrayContaining(['Cấp quyền duyệt câu hỏi', 'Thu quyền duyệt câu hỏi']));
});

it('chặn cấp quyền khi chưa có môn, thêm môn theo hợp và tự tắt quyền khi bỏ môn cuối', async () => {
  const patch = (id: string) => technician.patch(`${base}/${id}`).set('x-csrf-token', csrf).send({ canReviewQuestions: true });
  expect((await patch(lecturerWithoutSubject).expect(400)).body.message).toBe('Giảng viên chưa có môn phụ trách');
  const result = await technician.post(`${base}/bulk/subjects`).set('x-csrf-token', csrf)
    .send({ userIds: [lecturerWithoutSubject, lecturerWithoutReview, studentA], subjectIds: [subjectIds[0]] }).expect(201);
  expect(result.body.updated).toBe(2);
  expect(result.body.skipped).toMatchObject([{ id: studentA }]);
  const assigned = await db.lecturerSubject.findMany({ where: { lecturerId: lecturerWithoutReview } });
  expect(assigned.map(({ subjectId }) => subjectId)).toEqual(expect.arrayContaining(subjectIds));
  await patch(lecturerWithoutSubject).expect(200);
  const clear = (id: string) => technician.put(`${base}/${id}/subjects`).set('x-csrf-token', csrf).send({ subjectIds: [] });
  expect((await clear(lecturerWithoutSubject).expect(200)).body.reviewDisabled).toBe(true);
  expect((await db.user.findUniqueOrThrow({ where: { id: lecturerWithoutSubject } })).canReviewQuestions).toBe(false);
  const audit = await db.auditLog.findFirstOrThrow({ where: { actorId: technicianId, entityId: lecturerWithoutSubject, action: 'Phân công môn học' } });
  expect(audit.diff).toMatchObject({ canReviewQuestions: { from: true, to: false } });
  expect((await clear(lecturerWithReview).expect(409)).body.message).toContain('Hãy chuyển giảng viên phụ trách');
  const exam = await db.exam.create({ data: {
    creatorId: lecturerWithReview, subjectId: subjectIds[0], semesterId, type: 'CLASS_BASED',
    title: tag, durationSeconds: 1800, opensAt: new Date('2026-09-10T03:00:00Z'), closesAt: new Date('2026-09-10T04:00:00Z'),
    scopes: { create: { sectionId: classIds[0] } },
  } });
  try {
    expect((await clear(lecturerWithReview).expect(409)).body.message).toContain('Lớp đã được gán vào kỳ thi');
    expect(await db.lecturerSubject.count({ where: { lecturerId: lecturerWithReview } })).toBe(1);
    expect((await db.courseSection.findUniqueOrThrow({ where: { id: classIds[0] } })).lecturerId).toBe(lecturerWithReview);
  } finally {
    await db.exam.delete({ where: { id: exam.id } });
  }
});

it('cảnh báo xung đột trước khi thêm sinh viên theo lô và giữ lớp cũ', async () => {
  const post = (confirmConflicts = false) => technician.post(`${base}/bulk/classes`).set('x-csrf-token', csrf)
    .send({ userIds: [studentA, studentB], classIds: [classIds[1]], confirmConflicts });
  const conflict = await post().expect(409);
  expect(conflict.body.code).toBe('SUBJECT_ENROLLMENT_CONFLICT');
  expect(conflict.body.details.conflicts).toMatchObject([{ studentId: studentA, existingSectionId: classIds[0] }]);
  expect(await db.enrollment.count({ where: { sectionId: classIds[1] } })).toBe(0);
  expect((await post(true).expect(201)).body).toEqual({ updated: 2, skipped: [] });
  expect(await db.enrollment.count({ where: { sectionId: { in: classIds }, status: 'ENROLLED' } })).toBe(3);
  expect((await post().expect(201)).body.updated).toBe(0);
  expect(await db.auditLog.count({ where: { actorId: technicianId, entityId: { in: [studentA, studentB] }, action: 'Cập nhật đăng ký học' } })).toBe(2);
});
