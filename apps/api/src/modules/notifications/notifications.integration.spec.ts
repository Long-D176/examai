import { createHash, randomUUID } from 'node:crypto';
import { type ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PrismaClient, type User } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthGuard } from '../../shared/auth.guard';
import { RolesGuard } from '../../shared/roles.guard';
import { CsrfGuard } from '../../shared/csrf.guard';
import { ExamsService } from '../exams/exams.service';
import { ExamsController } from '../exams/exams.controller';
import { QuestionsService } from '../questions/questions.service';
import { QuestionsController } from '../questions/questions.controller';
import { AttemptsService } from '../attempts/attempts.service';
import { ReportsController } from '../reports/reports.controller';
import { NotificationsController } from './notifications.controller';
import { notifyExamPublished, notifyReviewRequested } from './notices';

const prisma = new PrismaClient();
const db = prisma as PrismaService;
const exams = new ExamsService(db), questions = new QuestionsService(db);
const examApi = new ExamsController(db, exams, questions), questionApi = new QuestionsController(questions, db);
const notices = new NotificationsController(db), attempts = new AttemptsService(db);
const suffix = randomUUID();
let admin: User, lecturer: User, reviewer: User, student: User, other: User;
let subjectId: string, semesterId: string, sectionId: string, questionId: string;
const userIds: string[] = [], examIds: string[] = [];
const rows = (userId: string, type?: string, examId?: string) => prisma.notification.findMany({ where: { userId, ...(type ? { type: type as never } : {}), ...(examId ? { examId } : {}) }, orderBy: { createdAt: 'asc' } });

async function exam(future = false, centralized = false) {
  const record = await prisma.exam.create({ data: { title: `Thông báo ${suffix}`, creatorId: centralized ? admin.id : lecturer.id, type: centralized ? 'CENTRALIZED' : 'CLASS_BASED', subjectId, semesterId, mode: 'ASYNCHRONOUS', opensAt: new Date(Date.now() + (future ? 20 * 60_000 : -60_000)), closesAt: new Date(Date.now() + 86_400_000), durationSeconds: 600, requireFullscreen: false, scopes: { create: { sectionId } }, selections: { create: { questionId, baseOrder: 0, weight: 1 } } } });
  examIds.push(record.id); return record;
}

describe('notifications on isolated PostgreSQL', () => {
  beforeAll(async () => {
    if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Chỉ dùng database có tên kết thúc _test');
    [admin, lecturer, reviewer, student, other] = await Promise.all((['TECHNICIAN', 'LECTURER', 'LECTURER', 'STUDENT', 'STUDENT'] as const).map(async (role, index) => {
      const user = await prisma.user.create({ data: { email: `notices-${index}-${suffix}@test.local`, displayName: `Notice ${index}`, passwordHash: 'test', role, canReviewQuestions: index === 2 } }); userIds.push(user.id); return user;
    }));
    subjectId = (await prisma.subject.create({ data: { code: `NOTICE-${suffix}`, name: 'Môn thông báo' } })).id;
    semesterId = (await prisma.semester.create({ data: { code: `NOTICE-${suffix}`, name: 'Học kỳ thông báo', academicYear: '2026-2027', startsAt: new Date('2026-01-01'), endsAt: new Date('2027-01-01'), mappingVerified: true } })).id;
    await prisma.lecturerSubject.createMany({ data: [lecturer, reviewer].map(l => ({ lecturerId: l.id, subjectId })) });
    sectionId = (await prisma.courseSection.create({ data: { code: `NOTICE-${suffix}`, name: 'Lớp thông báo', legacyTerm: 'test', subjectId, semesterId, lecturerId: lecturer.id } })).id;
    await prisma.enrollment.create({ data: { sectionId, studentId: student.id, status: 'ENROLLED' } });
    questionId = (await questions.create(lecturer.id, { subjectId, content: 'Giao thức nào bảo vệ kết nối web?', difficulty: 'EASY', options: ['TLS', 'FTP', 'HTTP', 'DNS'].map((content, i) => ({ content, isCorrect: i === 0 })) })).id;
    await prisma.question.update({ where: { id: questionId }, data: { status: 'APPROVED' } });
  });
  afterAll(async () => {
    if (userIds.length) {
      await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.proctoringEvent.deleteMany({ where: { attempt: { examId: { in: examIds } } } });
      await prisma.attemptAnswer.deleteMany({ where: { attemptQuestion: { attempt: { examId: { in: examIds } } } } });
      await prisma.attemptOptionOrder.deleteMany({ where: { attemptQuestion: { attempt: { examId: { in: examIds } } } } });
      await prisma.attemptQuestion.deleteMany({ where: { attempt: { examId: { in: examIds } } } });
      await prisma.attempt.deleteMany({ where: { examId: { in: examIds } } });
      await prisma.examQuestionOption.deleteMany({ where: { examQuestion: { examId: { in: examIds } } } });
      await prisma.examQuestion.deleteMany({ where: { examId: { in: examIds } } });
      await prisma.candidateEnrollmentSource.deleteMany({ where: { candidate: { examId: { in: examIds } } } });
      await prisma.examCandidate.deleteMany({ where: { examId: { in: examIds } } });
      await prisma.examSelection.deleteMany({ where: { examId: { in: examIds } } });
      await prisma.examRule.deleteMany({ where: { examId: { in: examIds } } });
      await prisma.examScope.deleteMany({ where: { examId: { in: examIds } } });
      await prisma.exam.deleteMany({ where: { id: { in: examIds } } });
      await prisma.questionOption.deleteMany({ where: { question: { ownerId: { in: userIds } } } });
      await prisma.question.deleteMany({ where: { ownerId: { in: userIds } } });
      if (sectionId) await prisma.enrollment.deleteMany({ where: { sectionId } });
      if (sectionId) await prisma.courseSection.delete({ where: { id: sectionId } });
      await prisma.lecturerSubject.deleteMany({ where: { lecturerId: { in: userIds } } });
      if (subjectId) await prisma.subject.delete({ where: { id: subjectId } });
      if (semesterId) await prisma.semester.delete({ where: { id: semesterId } });
      await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await prisma.$disconnect();
  });

  it('publish, repeated pause/resume and FORCE notify students and the other lecturer', async () => {
    const e = await exam(); await exams.publish(e.id, lecturer);
    expect(await rows(student.id, 'EXAM_PUBLISHED', e.id)).toHaveLength(1);
    const attempt = await attempts.start(e.id, student.id);
    for (let i = 0; i < 2; i++) { await exams.lifecycle(e.id, admin, 'PAUSE', 'Thông báo thử'); await exams.lifecycle(e.id, admin, 'RESUME', 'Thông báo thử'); }
    expect(await rows(student.id, 'EXAM_ADMISSION_PAUSED', e.id)).toHaveLength(2);
    expect(await rows(lecturer.id, 'EXAM_ADMISSION_RESUMED', e.id)).toHaveLength(2);
    await exams.lifecycle(e.id, admin, 'FORCE', 'Thu bài thử');
    expect((await rows(student.id, 'EXAM_CLOSED', e.id))[0].body).toContain('Đã tự động thu bài');
    await attempts.submit(attempt.attempt_id, student.id);
    expect(await rows(student.id, 'ATTEMPT_RECORDED', e.id)).toHaveLength(1);
    const report = new ReportsController(db, exams);
    await Promise.all([report.publish(e.id, { showScore: true, showAnswers: false, showExplanations: false }, lecturer), report.publish(e.id, { showScore: true, showAnswers: false, showExplanations: false }, lecturer)]);
    expect(await rows(student.id, 'RESULTS_PUBLISHED', e.id)).toHaveLength(1);
    expect(await rows(student.id, 'EXAM_CLOSED', e.id)).toHaveLength(1);
    expect(await rows(admin.id)).toHaveLength(0);
  });

  it('manual submit retries create one receipt and own lifecycle actions are suppressed', async () => {
    const e = await exam(); await exams.publish(e.id, lecturer);
    const attempt = await attempts.start(e.id, student.id);
    await Promise.all([attempts.submit(attempt.attempt_id, student.id), attempts.submit(attempt.attempt_id, student.id)]);
    expect(await rows(student.id, 'ATTEMPT_RECORDED', e.id)).toHaveLength(1);
    await exams.lifecycle(e.id, lecturer, 'DRAIN', 'Đóng bài thử');
    expect((await rows(student.id, 'EXAM_CLOSED', e.id))[0].body).toContain('Bài đang làm vẫn tiếp tục');
    expect(await rows(lecturer.id, 'EXAM_CLOSED', e.id)).toHaveLength(0);
  });

  it('author assignment/removal/reassignment/deletion preserve each occurrence', async () => {
    const e = await exam(false, true);
    const assigned = await examApi.setAuthor(e.id, { authorId: lecturer.id, expectedUpdatedAt: e.updatedAt.toISOString() }, admin);
    const removed = await examApi.setAuthor(e.id, { authorId: null, expectedUpdatedAt: assigned.updatedAt.toISOString() }, admin);
    await examApi.setAuthor(e.id, { authorId: lecturer.id, expectedUpdatedAt: removed.updatedAt.toISOString() }, admin);
    expect(await rows(lecturer.id, 'PAPER_ASSIGNED', e.id)).toHaveLength(2);
    expect(await rows(lecturer.id, 'PAPER_UNASSIGNED', e.id)).toHaveLength(1);
    await examApi.removeDraft(e.id, admin);
    const deleted = (await rows(lecturer.id, 'PAPER_UNASSIGNED')).find(n => n.body.includes('Bản nháp đã được xóa'));
    expect(deleted).toMatchObject({ examId: null, link: null });
  });

  it('review submission, rejection, resubmission, approval and bulk grouping respect audiences', async () => {
    const q = await questions.create(lecturer.id, { subjectId, content: 'Thiết bị nào định tuyến gói tin?', difficulty: 'EASY', options: ['Router', 'Hub', 'Cable', 'Monitor'].map((content, i) => ({ content, isCorrect: i === 0 })) });
    await questionApi.submitReview(q.id, lecturer);
    await questions.reject(q.id, reviewer, 'Cần sửa');
    await questionApi.submitReview(q.id, lecturer);
    expect(await rows(reviewer.id, 'QUESTION_REVIEW_REQUESTED')).toHaveLength(2);
    await questions.approve(q.id, reviewer);
    expect(await rows(lecturer.id, 'QUESTION_REJECTED')).toHaveLength(1);
    expect(await rows(lecturer.id, 'QUESTION_APPROVED')).toHaveLength(1);
    await prisma.$transaction(tx => notifyReviewRequested(tx, subjectId, 12, lecturer.id, 'batch-test'));
    await prisma.$transaction(tx => notifyReviewRequested(tx, subjectId, 12, lecturer.id, 'batch-test'));
    expect((await rows(reviewer.id, 'QUESTION_REVIEW_REQUESTED')).filter(n => n.title === '12 câu hỏi chờ duyệt')).toHaveLength(1);
  });

  it('roster revocation/restoration and lazy reminders are idempotent and eligibility gated', async () => {
    const e = await exam(true); await exams.publish(e.id, lecturer);
    await Promise.all([notices.count(student), notices.list(student)]);
    expect(await rows(student.id, 'EXAM_REMINDER', e.id)).toHaveLength(1);
    await prisma.enrollment.update({ where: { sectionId_studentId: { sectionId, studentId: student.id } }, data: { status: 'WITHDRAWN' } });
    let preview = await exams.reconcileCandidates(e.id, lecturer, { preview: true, reason: 'Kiểm thử' });
    await exams.reconcileCandidates(e.id, lecturer, { preview: false, reason: 'Kiểm thử', previewToken: 'previewToken' in preview ? preview.previewToken : undefined });
    expect(await rows(student.id, 'CANDIDATE_REVOKED', e.id)).toHaveLength(1);
    await prisma.enrollment.update({ where: { sectionId_studentId: { sectionId, studentId: student.id } }, data: { status: 'ENROLLED' } });
    preview = await exams.reconcileCandidates(e.id, lecturer, { preview: true, reason: 'Kiểm thử' });
    await exams.reconcileCandidates(e.id, lecturer, { preview: false, reason: 'Kiểm thử', previewToken: 'previewToken' in preview ? preview.previewToken : undefined });
    expect(await rows(student.id, 'CANDIDATE_RESTORED', e.id)).toHaveLength(1);
    const paused = await exam(true); await exams.publish(paused.id, lecturer, undefined, true); await exams.lifecycle(paused.id, admin, 'PAUSE', 'Thử nhắc');
    await notices.count(student); await notices.count(other);
    expect(await rows(student.id, 'EXAM_REMINDER', paused.id)).toHaveLength(0);
    expect(await rows(other.id, 'EXAM_REMINDER')).toHaveLength(0);
  });

  it('uses real session/RBAC/CSRF guards; foreign IDs are 404 and read-all stays scoped', async () => {
    const token = randomUUID();
    await prisma.session.create({ data: { userId: admin.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 60_000) } });
    const request = { method: 'GET', cookies: { examai_session: token, examai_csrf: 'test' }, headers: {}, user: admin };
    const context = { getHandler: () => notices.list, getClass: () => NotificationsController, switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
    expect(await new AuthGuard(db).canActivate(context)).toBe(true);
    try { new RolesGuard(new Reflector()).canActivate(context); throw new Error('Expected 403'); } catch (error) { expect((error as HttpException).getStatus()).toBe(403); }
    request.user = student; expect(new RolesGuard(new Reflector()).canActivate(context)).toBe(true);
    request.method = 'POST'; expect(() => new CsrfGuard().canActivate(context)).toThrow();
    request.headers = { 'x-csrf-token': 'test' }; expect(new CsrfGuard().canActivate(context)).toBe(true);
    const foreign = (await rows(reviewer.id))[0];
    await expect(notices.read(foreign.id, student)).rejects.toMatchObject({ status: 404 });
    await expect(notices.list(student, foreign.id)).rejects.toMatchObject({ status: 404 });
    await notices.readAll(student);
    expect((await notices.count(student)).count).toBe(0);
    expect((await notices.count(reviewer)).count).toBeGreaterThan(0);
  });

  it('paginates deterministic ties, validates bounds, and exposes only public fields', async () => {
    const createdAt = new Date();
    await prisma.notification.createMany({ data: Array.from({ length: 6 }, (_, i) => ({ userId: other.id, type: 'QUESTION_APPROVED' as const, title: 'Thông báo', body: 'Thử', dedupeKey: `tie-${i}`, createdAt })) });
    const first = await notices.list(other, undefined, '3');
    const second = await notices.list(other, first.nextCursor!, '3');
    expect(new Set([...first.items, ...second.items].map(n => n.id)).size).toBe(6);
    expect(second.nextCursor).toBeNull();
    expect(Object.keys(first.items[0]).sort()).toEqual(['id', 'type', 'title', 'body', 'link', 'readAt', 'createdAt'].sort());
    await expect(notices.list(other, undefined, '51')).rejects.toMatchObject({ status: 400 });
    await notices.read(first.items[0].id, other);
    expect((await notices.list(other, undefined, '20', '1')).items).toHaveLength(5);
  });

  it('batches 2000 recipients, deduplicates a replay and rolls back with its event', async () => {
    const e = await exam(true), eventId = randomUUID();
    const recipients = Array.from({ length: 2000 }, () => randomUUID());
    let elapsed = 0;
    await expect(prisma.$transaction(async tx => {
      await tx.user.createMany({ data: recipients.map(id => ({ id, email: `load-${id}@test.local`, displayName: 'Synthetic load', role: 'STUDENT' as const, passwordHash: 'test' })) });
      const start = performance.now();
      await notifyExamPublished(tx, e, recipients, lecturer.id, eventId);
      await notifyExamPublished(tx, e, recipients, lecturer.id, eventId);
      elapsed = performance.now() - start;
      expect(await tx.notification.count({ where: { dedupeKey: `published:${eventId}` } })).toBe(2000);
      throw new Error('Intentional event rollback');
    }, { timeout: 30_000 })).rejects.toThrow('Intentional event rollback');
    expect(await prisma.notification.count({ where: { dedupeKey: `published:${eventId}` } })).toBe(0);
    expect(await prisma.user.count({ where: { id: { in: recipients } } })).toBe(0);
    console.info(`Notification batch 2000 + deduplicated replay: ${Math.round(elapsed)} ms; rollback verified`);
  });
});
