import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service';
import { ExamsService } from './exams.service';
import { AttemptsService } from '../attempts/attempts.service';
import { StudentExamsController } from '../student-exams/student-exams.controller';

const prisma = new PrismaClient();
const service = new ExamsService(prisma as PrismaService);
const suffix = `${Date.now()}`;
let ids: Record<string, string> = {};

describe('academic exam roster', () => {
  beforeAll(async () => {
    const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname;
    if (!databaseName.endsWith('_test')) throw new Error('Fixture requires an isolated database ending in _test');
    const [admin, lan, minh, an, binh, chi, dung] = await Promise.all([
      prisma.user.create({ data: { email: `admin-${suffix}@test.local`, displayName: 'Admin', passwordHash: 'test', role: 'TECHNICIAN' } }),
      prisma.user.create({ data: { email: `lan-${suffix}@test.local`, displayName: 'Cô Lan', passwordHash: 'test', role: 'LECTURER' } }),
      prisma.user.create({ data: { email: `minh-${suffix}@test.local`, displayName: 'Thầy Minh', passwordHash: 'test', role: 'LECTURER' } }),
      prisma.user.create({ data: { email: `an-${suffix}@test.local`, displayName: 'An', passwordHash: 'test', role: 'STUDENT' } }),
      prisma.user.create({ data: { email: `binh-${suffix}@test.local`, displayName: 'Bình', passwordHash: 'test', role: 'STUDENT' } }),
      prisma.user.create({ data: { email: `chi-${suffix}@test.local`, displayName: 'Chi', passwordHash: 'test', role: 'STUDENT' } }),
      prisma.user.create({ data: { email: `dung-${suffix}@test.local`, displayName: 'Dũng', passwordHash: 'test', role: 'STUDENT' } }),
    ]);
    const administrativeClass = await prisma.administrativeClass.create({ data: { code: `CNTT-K18-${suffix}`, name: 'CNTT K18' } });
    await prisma.studentProfile.createMany({ data: [an, binh, chi, dung].map((student, index) => ({ userId: student.id, studentCode: `SV-${suffix}-${index}`, administrativeClassId: administrativeClass.id })) });
    const [current, other] = await Promise.all([
      prisma.semester.create({ data: { code: `CURRENT-${suffix}`, name: 'Học kỳ hiện tại', academicYear: '2026-2027', startsAt: new Date('2026-08-01'), endsAt: new Date('2026-12-31') } }),
      prisma.semester.create({ data: { code: `OTHER-${suffix}`, name: 'Học kỳ khác', academicYear: '2025-2026', startsAt: new Date('2025-08-01'), endsAt: new Date('2025-12-31') } }),
    ]);
    const [database, web] = await Promise.all([
      prisma.subject.create({ data: { code: `DB-${suffix}`, name: 'Cơ sở dữ liệu' } }),
      prisma.subject.create({ data: { code: `WEB-${suffix}`, name: 'Web' } }),
    ]);
    const [db01, db02, web01, dbOther] = await Promise.all([
      prisma.courseSection.create({ data: { code: `DB01-${suffix}`, name: 'CSDL-01', legacyTerm: current.name, subjectId: database.id, semesterId: current.id, lecturerId: lan.id } }),
      prisma.courseSection.create({ data: { code: `DB02-${suffix}`, name: 'CSDL-02', legacyTerm: current.name, subjectId: database.id, semesterId: current.id, lecturerId: minh.id } }),
      prisma.courseSection.create({ data: { code: `WEB01-${suffix}`, name: 'WEB-01', legacyTerm: current.name, subjectId: web.id, semesterId: current.id, lecturerId: minh.id } }),
      prisma.courseSection.create({ data: { code: `DBO-${suffix}`, name: 'CSDL cũ', legacyTerm: other.name, subjectId: database.id, semesterId: other.id, lecturerId: lan.id } }),
    ]);
    await prisma.enrollment.createMany({ data: [
      { sectionId: db01.id, studentId: an.id, status: 'ENROLLED' },
      { sectionId: db02.id, studentId: an.id, status: 'ENROLLED' },
      { sectionId: db02.id, studentId: binh.id, status: 'ENROLLED' },
      { sectionId: web01.id, studentId: chi.id, status: 'ENROLLED' },
      { sectionId: dbOther.id, studentId: dung.id, status: 'ENROLLED' },
      { sectionId: db01.id, studentId: chi.id, status: 'WITHDRAWN' },
    ] });
    const question = await prisma.question.create({ data: { ownerId: lan.id, subjectId: database.id, content: 'Câu hỏi fixture?', difficulty: 'EASY', status: 'APPROVED', source: `fixture-${suffix}`, externalId: 'q1', options: { create: [{ content: 'Đúng', position: 0, isCorrect: true }, { content: 'Sai 1', position: 1 }, { content: 'Sai 2', position: 2 }, { content: 'Sai 3', position: 3 }] } } });
    ids = { admin: admin.id, lan: lan.id, minh: minh.id, an: an.id, binh: binh.id, chi: chi.id, dung: dung.id, current: current.id, database: database.id, db01: db01.id, db02: db02.id, question: question.id };
  });

  afterAll(() => prisma.$disconnect());

  it('enforces lifecycle ownership, pause/resume, drain, force grading and complete scoped deletion', async () => {
    const admin = await prisma.user.findUniqueOrThrow({ where: { id: ids.admin } });
    const lan = await prisma.user.findUniqueOrThrow({ where: { id: ids.lan } });
    const minh = await prisma.user.findUniqueOrThrow({ where: { id: ids.minh } });
    const student = await prisma.user.findUniqueOrThrow({ where: { id: ids.an } });
    const exam = await createExam(ids.lan, 'CLASS_BASED');
    await prisma.exam.update({ where: { id: exam.id }, data: { mode: 'ASYNCHRONOUS', opensAt: new Date(Date.now() - 60000), closesAt: new Date(Date.now() + 86400000), scopes: { create: { sectionId: ids.db01 } } } });
    await service.publish(exam.id, lan);
    await prisma.examCandidate.upsert({ where: { examId_studentId: { examId: exam.id, studentId: ids.chi } }, update: {}, create: { examId: exam.id, studentId: ids.chi } });
    await expect(service.lifecycle(exam.id, minh, 'PAUSE', 'test reason')).rejects.toThrow();
    await expect(service.lifecycle(exam.id, student, 'PAUSE', 'test reason')).rejects.toThrow();
    await expect(service.lifecycle(exam.id, lan, 'DELETE', 'test reason', exam.title)).rejects.toThrow();
    await expect(service.lifecycle(exam.id, admin, 'DELETE', 'test reason', exam.title)).rejects.toThrow('Kỳ thi đang mở');
    const attempts = new AttemptsService(prisma as PrismaService);
    const started = await attempts.start(exam.id, ids.an);
    await service.lifecycle(exam.id, lan, 'PAUSE', 'test reason');
    await expect(attempts.start(exam.id, ids.chi)).rejects.toThrow();
    expect((await attempts.start(exam.id, ids.an)).attempt_id).toBe(started.attempt_id);
    await service.lifecycle(exam.id, lan, 'RESUME', 'test reason');
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } })).admissionPaused).toBe(false);
    await Promise.allSettled([attempts.start(exam.id, ids.chi), service.lifecycle(exam.id, admin, 'DRAIN', 'test reason')]);
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } })).status).toBe('CLOSED');
    expect((await attempts.start(exam.id, ids.an)).attempt_id).toBe(started.attempt_id);
    await expect(service.lifecycle(exam.id, lan, 'RESUME', 'test reason')).rejects.toThrow();
    const aq = await prisma.attemptQuestion.findFirstOrThrow({ where: { attemptId: started.attempt_id }, include: { examQuestion: { include: { options: true } } } });
    const correct = aq.examQuestion.options.find((o) => o.isCorrect)!;
    await attempts.save(started.attempt_id, aq.id, ids.an, { selected_option_id: correct.id, revision: 1, flagged: false });
    const [, forceResult] = await Promise.allSettled([
      attempts.save(started.attempt_id, aq.id, ids.an, { selected_option_id: correct.id, revision: 2, flagged: true }),
      service.lifecycle(exam.id, lan, 'FORCE', 'test reason'),
    ]);
    expect(forceResult.status).toBe('fulfilled');
    if (forceResult.status !== 'fulfilled') throw forceResult.reason;
    const forced = forceResult.value;
    expect(forced.finalized).toBeGreaterThanOrEqual(1);
    const submitted = await prisma.attempt.findUniqueOrThrow({ where: { id: started.attempt_id } });
    expect(submitted.status).toBe('AUTO_SUBMITTED'); expect(Number(submitted.score)).toBe(10);
    expect((await service.lifecycle(exam.id, admin, 'FORCE', 'test repeat')).finalized).toBe(0);
    await expect(service.lifecycle(exam.id, admin, 'DELETE', 'test reason', 'wrong title')).rejects.toThrow();
    await service.lifecycle(exam.id, admin, 'DELETE', 'test reason', exam.title);
    expect(await prisma.exam.findUnique({ where: { id: exam.id } })).toBeNull();
    expect(await prisma.attempt.count({ where: { examId: exam.id } })).toBe(0);
    expect(await prisma.examQuestion.count({ where: { examId: exam.id } })).toBe(0);
    expect(await prisma.examCandidate.count({ where: { examId: exam.id } })).toBe(0);
    expect(await prisma.question.findUnique({ where: { id: ids.question } })).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { entityId: exam.id, action: 'EXAM_DELETE' } })).toBe(1);
    const synchronous = await createExam(ids.lan, 'CLASS_BASED');
    await expect(service.lifecycle(synchronous.id, lan, 'PAUSE', 'test reason')).rejects.toThrow();
  });

  async function createExam(creatorId: string, type: 'CENTRALIZED' | 'CLASS_BASED') {
    const opensAt = new Date(Date.now() + 3_600_000); const closesAt = new Date(opensAt.getTime() + 3_600_000);
    return prisma.exam.create({ data: { creatorId, subjectId: ids.database, semesterId: ids.current, type, title: `${type}-${suffix}-${Math.random()}`, ...(type === 'CENTRALIZED' ? { authorId: ids.lan } : {}), opensAt, closesAt, durationSeconds: 3600, mode: 'SYNCHRONOUS', selections: { create: { questionId: ids.question, baseOrder: 0, weight: 1 } } } });
  }

  it('blocks malformed approved questions at publish without creating snapshots', async () => {
    const bad = await prisma.question.create({ data: { ownerId: ids.lan, subjectId: ids.database, content: 'Câu bị lỗi cấu trúc?', difficulty: 'EASY', status: 'APPROVED', source: `quality-fixture-${suffix}`, options: { create: [{ content: 'Một', position: 0, isCorrect: true }, { content: 'Hai', position: 1 }, { content: 'Ba', position: 2 }] } } });
    const exam = await createExam(ids.lan, 'CLASS_BASED');
    await prisma.examSelection.updateMany({ where: { examId: exam.id }, data: { questionId: bad.id } });
    await prisma.examScope.create({ data: { examId: exam.id, sectionId: ids.db01 } });
    const actor = { id: ids.lan, email: 'lan@test', displayName: 'Lan', role: 'LECTURER' as const, canReviewQuestions: false };
    await expect(service.previewPublish(exam.id, actor)).rejects.toThrow('Cần đúng 4 phương án');
    await expect(service.publish(exam.id, actor)).rejects.toThrow('Cần đúng 4 phương án');
    expect(await prisma.examQuestion.count({ where: { examId: exam.id } })).toBe(0);
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } })).status).toBe('DRAFT');
  });

  it('blocks near duplicate questions in one draft exam', async () => {
    const duplicate = await prisma.question.create({ data: { ownerId: ids.lan, subjectId: ids.database, content: 'Câu hỏi fixture!', difficulty: 'EASY', status: 'APPROVED', source: `duplicate-fixture-${suffix}`, options: { create: [{ content: 'Đúng', position: 0, isCorrect: true }, { content: 'Sai 1', position: 1 }, { content: 'Sai 2', position: 2 }, { content: 'Sai 3', position: 3 }] } } });
    const exam = await createExam(ids.lan, 'CLASS_BASED');
    await prisma.examSelection.create({ data: { examId: exam.id, questionId: duplicate.id, baseOrder: 1, weight: 1 } });
    await prisma.examScope.create({ data: { examId: exam.id, sectionId: ids.db01 } });
    const actor = { id: ids.lan, email: 'lan@test', displayName: 'Lan', role: 'LECTURER' as const, canReviewQuestions: false };
    await expect(service.previewPublish(exam.id, actor)).rejects.toThrow('câu trùng hoặc gần trùng');
    await expect(service.publish(exam.id, actor)).rejects.toThrow('câu trùng hoặc gần trùng');
    expect(await prisma.examQuestion.count({ where: { examId: exam.id } })).toBe(0);
  });

  it('freezes a distinct centralized roster for the subject and semester under concurrent publish', async () => {
    const exam = await createExam(ids.admin, 'CENTRALIZED');
    const adminActor = { id: ids.admin, email: 'admin@test', displayName: 'Admin', role: 'TECHNICIAN' as const, canReviewQuestions: false };
    await expect(service.publish(exam.id, adminActor)).rejects.toThrow('Admin không soạn đề');
    await expect(service.previewPublish(exam.id, { id: ids.minh, email: 'minh@test', displayName: 'Minh', role: 'LECTURER', canReviewQuestions: false })).rejects.toThrow();
    const actor = { id: ids.lan, email: 'lan@test', displayName: 'Lan', role: 'LECTURER' as const, canReviewQuestions: false };
    const results = await Promise.allSettled([service.publish(exam.id, actor), service.publish(exam.id, actor)]);
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    const candidates = await prisma.examCandidate.findMany({ where: { examId: exam.id }, orderBy: { studentId: 'asc' } });
    expect(candidates.map((item) => item.studentId).sort()).toEqual([ids.an, ids.binh].sort());
    expect(await prisma.examScope.count({ where: { examId: exam.id } })).toBe(2);
    expect(await prisma.examQuestion.count({ where: { examId: exam.id } })).toBe(1);

    await prisma.enrollment.update({ where: { sectionId_studentId: { sectionId: ids.db01, studentId: ids.an } }, data: { status: 'WITHDRAWN', withdrawnAt: new Date() } });
    await prisma.enrollment.upsert({ where: { sectionId_studentId: { sectionId: ids.db01, studentId: ids.chi } }, create: { sectionId: ids.db01, studentId: ids.chi }, update: { status: 'ENROLLED', withdrawnAt: null } });
    expect((await prisma.examCandidate.findMany({ where: { examId: exam.id, status: 'ELIGIBLE' } })).map((item) => item.studentId).sort()).toEqual([ids.an, ids.binh].sort());
  });

  it('rejects a centralized publish when the assigned author no longer teaches the subject', async () => {
    const exam = await createExam(ids.admin, 'CENTRALIZED');
    // Thầy Minh chỉ dạy CSDL-02: gỡ lớp đó tạm thời thì Minh không còn đủ điều kiện ra đề.
    await prisma.exam.update({ where: { id: exam.id }, data: { authorId: ids.minh } });
    const minh = { id: ids.minh, email: 'minh@test', displayName: 'Minh', role: 'LECTURER' as const, canReviewQuestions: false };
    await prisma.courseSection.update({ where: { id: ids.db02 }, data: { lecturerId: ids.lan } });
    try {
      await expect(service.previewPublish(exam.id, minh)).rejects.toThrow('không còn dạy lớp học phần');
      await expect(service.publish(exam.id, minh)).rejects.toThrow('không còn dạy lớp học phần');
      expect((await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } })).status).toBe('DRAFT');
    } finally {
      await prisma.courseSection.update({ where: { id: ids.db02 }, data: { lecturerId: ids.minh } });
    }
  });

  it('rejects a stale publish preview when enrollment or configuration changes', async () => {
    const exam = await createExam(ids.admin, 'CENTRALIZED');
    const actor = { id: ids.lan, email: 'lan@test', displayName: 'Lan', role: 'LECTURER' as const, canReviewQuestions: false };
    const preview = await service.previewPublish(exam.id, actor);
    await prisma.exam.update({ where: { id: exam.id }, data: { title: `${exam.title} edited` } });
    await expect(service.publish(exam.id, actor, preview.token)).rejects.toThrow('Dữ liệu kỳ thi đã thay đổi');
    expect(await prisma.examCandidate.count({ where: { examId: exam.id } })).toBe(0);
    expect(await prisma.examQuestion.count({ where: { examId: exam.id } })).toBe(0);
    const updated = await service.previewPublish(exam.id, actor);
    await service.publish(exam.id, actor, updated.token);
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } })).status).toBe('PUBLISHED');
  });

  it('requires another review when a student joins after preview', async () => {
    const exam = await createExam(ids.lan, 'CLASS_BASED');
    const actor = { id: ids.lan, email: 'lan@test', displayName: 'Lan', role: 'LECTURER' as const, canReviewQuestions: false };
    await prisma.examScope.create({ data: { examId: exam.id, sectionId: ids.db01 } });
    const preview = await service.previewPublish(exam.id, actor);
    await prisma.enrollment.create({ data: { sectionId: ids.db01, studentId: ids.dung, status: 'ENROLLED' } });
    try {
      await expect(service.publish(exam.id, actor, preview.token)).rejects.toThrow('Dữ liệu kỳ thi đã thay đổi');
      expect(await prisma.examCandidate.count({ where: { examId: exam.id } })).toBe(0);
    } finally {
      await prisma.enrollment.delete({ where: { sectionId_studentId: { sectionId: ids.db01, studentId: ids.dung } } });
    }
  });

  it('rolls back candidates and status if question snapshot creation fails', async () => {
    const exam = await createExam(ids.admin, 'CENTRALIZED');
    const actor = { id: ids.lan, email: 'lan@test', displayName: 'Lan', role: 'LECTURER' as const, canReviewQuestions: false };
    await prisma.examQuestion.create({ data: { examId: exam.id, originalQuestionId: ids.question, originalQuestionVersion: 1, content: 'Preexisting conflicting snapshot', difficultySnapshot: 'EASY', weight: 1, baseOrder: 0, shuffleOptions: true, source: 'fixture' } });
    const preview = await service.previewPublish(exam.id, actor);
    await expect(service.publish(exam.id, actor, preview.token)).rejects.toThrow();
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } })).status).toBe('DRAFT');
    expect(await prisma.examCandidate.count({ where: { examId: exam.id } })).toBe(0);
    expect(await prisma.examQuestion.count({ where: { examId: exam.id } })).toBe(1);
  });

  it('publishes a synchronous class-based exam only for the lecturer-owned section', async () => {
    await prisma.enrollment.update({ where: { sectionId_studentId: { sectionId: ids.db01, studentId: ids.an } }, data: { status: 'ENROLLED', withdrawnAt: null } });
    await prisma.enrollment.update({ where: { sectionId_studentId: { sectionId: ids.db01, studentId: ids.chi } }, data: { status: 'WITHDRAWN', withdrawnAt: new Date() } });
    const exam = await createExam(ids.lan, 'CLASS_BASED');
    await prisma.examScope.create({ data: { examId: exam.id, sectionId: ids.db01 } });
    await service.publish(exam.id, { id: ids.lan, email: 'lan@test', displayName: 'Lan', role: 'LECTURER', canReviewQuestions: false });
    const candidates = await prisma.examCandidate.findMany({ where: { examId: exam.id } });
    expect(candidates.map((item) => item.studentId)).toEqual([ids.an]);
  });

  it('rejects a colleague section even when subject and semester match', async () => {
    const exam = await createExam(ids.lan, 'CLASS_BASED');
    await prisma.examScope.create({ data: { examId: exam.id, sectionId: ids.db02 } });
    await expect(service.publish(exam.id, { id: ids.lan, email: 'lan@test', displayName: 'Lan', role: 'LECTURER', canReviewQuestions: false })).rejects.toThrow('Lớp học phần không còn thuộc đúng môn');
  });

  it('requires a fresh preview, audits changes and locks reconciliation at opensAt', async () => {
    const exam = await createExam(ids.admin, 'CENTRALIZED');
    const actor = { id: ids.admin, email: 'admin@test', displayName: 'Admin', role: 'TECHNICIAN' as const, canReviewQuestions: false };
    await service.publish(exam.id, { id: ids.lan, email: 'lan@test', displayName: 'Lan', role: 'LECTURER', canReviewQuestions: false });
    const initial = await service.reconcileCandidates(exam.id, actor, { preview: true, reason: 'Kiểm tra danh sách' });
    await prisma.enrollment.update({ where: { sectionId_studentId: { sectionId: ids.db02, studentId: ids.binh } }, data: { status: 'WITHDRAWN' } });
    await expect(service.reconcileCandidates(exam.id, actor, { preview: false, reason: 'Rút đăng ký', previewToken: 'previewToken' in initial ? initial.previewToken : undefined })).rejects.toThrow('Danh sách đã thay đổi');
    const current = await service.reconcileCandidates(exam.id, actor, { preview: true, reason: 'Rút đăng ký' });
    expect(current.revoke).toEqual([ids.binh]);
    await service.reconcileCandidates(exam.id, actor, { preview: false, reason: 'Rút đăng ký', previewToken: 'previewToken' in current ? current.previewToken : undefined });
    expect((await prisma.examCandidate.findUnique({ where: { examId_studentId: { examId: exam.id, studentId: ids.binh } } }))?.status).toBe('REVOKED');
    expect(await prisma.auditLog.count({ where: { entityId: exam.id, action: 'Điều chỉnh danh sách thí sinh' } })).toBe(1);
    await prisma.exam.update({ where: { id: exam.id }, data: { opensAt: new Date(Date.now() - 1000) } });
    await expect(service.reconcileCandidates(exam.id, actor, { preview: true, reason: 'Sau giờ mở' })).rejects.toThrow('danh sách thí sinh đã khóa');
  });

  it('preserves eligibility and history after academic changes, saves revisions and grades snapshots', async () => {
    const exam = await createExam(ids.admin, 'CENTRALIZED');
    await service.publish(exam.id, { id: ids.lan, email: 'lan@test', displayName: 'Lan', role: 'LECTURER', canReviewQuestions: false });
    await prisma.exam.update({ where: { id: exam.id }, data: { opensAt: new Date(Date.now() - 1000), closesAt: new Date(Date.now() + 3600000) } });
    await prisma.enrollment.updateMany({ where: { studentId: ids.an }, data: { status: 'WITHDRAWN' } });
    await prisma.studentProfile.update({ where: { userId: ids.an }, data: { administrativeClassId: null } });
    const attempts = new AttemptsService(prisma as PrismaService);
    const first = await attempts.start(exam.id, ids.an);
    const resumed = await attempts.start(exam.id, ids.an);
    expect(resumed.attempt_id).toBe(first.attempt_id);
    expect(resumed.questions).toEqual(first.questions);
    expect(JSON.stringify(first)).not.toMatch(/isCorrect|correct_option|explanation|context/);
    await expect(attempts.start(exam.id, ids.chi)).rejects.toThrow();
    await expect(attempts.start(exam.id, ids.dung)).rejects.toThrow();
    const correct = await prisma.examQuestionOption.findFirstOrThrow({ where: { examQuestion: { examId: exam.id }, isCorrect: true } });
    const questionId = first.questions[0].attempt_question_id;
    const answer = { revision: 1, selected_option_id: correct.id, flagged: false };
    await attempts.save(first.attempt_id, questionId, ids.an, answer);
    await attempts.save(first.attempt_id, questionId, ids.an, answer);
    await expect(attempts.save(first.attempt_id, questionId, ids.an, { ...answer, selected_option_id: null })).rejects.toThrow('Cùng revision');
    const submitted = await attempts.submit(first.attempt_id, ids.an);
    expect(submitted).not.toHaveProperty('score');
    expect(await attempts.submit(first.attempt_id, ids.an)).toMatchObject({ status: 'SUBMITTED', submitted_at: submitted.submitted_at });
    expect((await prisma.attempt.findUniqueOrThrow({ where: { id: first.attempt_id } })).score?.toString()).toBe('10');
    const student = { id: ids.an, email: 'an@test', displayName: 'An', role: 'STUDENT' as const, canReviewQuestions: false };
    const history = await new StudentExamsController(prisma as PrismaService).list(student);
    expect(history.items.some((item) => item.id === exam.id)).toBe(true);
  });

  it('auto-submits when the server deadline has passed', async () => {
    await prisma.enrollment.upsert({ where: { sectionId_studentId: { sectionId: ids.db01, studentId: ids.binh } }, create: { sectionId: ids.db01, studentId: ids.binh, status: 'ENROLLED' }, update: { status: 'ENROLLED' } });
    const exam = await createExam(ids.admin, 'CENTRALIZED');
    await service.publish(exam.id, { id: ids.lan, email: 'lan@test', displayName: 'Lan', role: 'LECTURER', canReviewQuestions: false });
    await prisma.exam.update({ where: { id: exam.id }, data: { opensAt: new Date(Date.now() - 1000), closesAt: new Date(Date.now() + 3600000) } });
    const attempts = new AttemptsService(prisma as PrismaService);
    const started = await attempts.start(exam.id, ids.binh);
    await prisma.attempt.update({ where: { id: started.attempt_id }, data: { deadlineAt: new Date(Date.now() - 1000) } });
    expect((await attempts.submit(started.attempt_id, ids.binh)).status).toBe('AUTO_SUBMITTED');
    expect((await prisma.attempt.findUniqueOrThrow({ where: { id: started.attempt_id } })).status).toBe('AUTO_SUBMITTED');
  });
});
