import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import { QuestionsService } from '../questions/questions.service';
import { AiController } from './ai.controller';
import { ReportsController } from '../reports/reports.controller';

// Nhận câu AI: tạo câu và đánh dấu ứng viên trong một giao dịch; bấm đồng thời không tạo hai câu; ứng viên kẹt được nối lại.
const prisma = new PrismaClient();
const controller = new AiController(prisma as PrismaService, new QuestionsService(prisma as PrismaService));
const suffix = `${Date.now()}`;
let lecturer: AuthUser;
let subjectId = '';
let jobId = '';

const payload = (n: number) => ({
  question: `Câu AI nhận thử ${suffix} số ${n}?`,
  options: ['Phương án một', 'Phương án hai', 'Phương án ba', 'Phương án bốn'].map((o) => `${o} ${n}`),
  answer: 1,
  explanation: 'Giải thích',
});

async function candidate(n: number) {
  return prisma.aiGeneratedCandidate.create({ data: { jobId, payload: payload(n), slot: n } });
}

describe('AI candidate accept', () => {
  beforeAll(async () => {
    if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Fixture requires an isolated database ending in _test');
    const user = await prisma.user.create({ data: { email: `ai-accept-${suffix}@test.local`, displayName: 'GV AI', passwordHash: 'test', role: 'LECTURER' } });
    lecturer = { id: user.id, email: user.email, displayName: user.displayName, role: 'LECTURER', canReviewQuestions: false };
    subjectId = (await prisma.subject.create({ data: { code: `AIA-${suffix}`, name: 'AI accept' } })).id;
    await prisma.lecturerSubject.create({ data: { lecturerId: user.id, subjectId } });
    jobId = (await prisma.aiGenerationJob.create({ data: { ownerId: user.id, provider: 'mock', requestedSubjectId: subjectId, requestedDifficulty: 'EASY', requestedCount: 5, status: 'SUCCEEDED' } })).id;
  });

  afterAll(async () => {
    const questions = await prisma.question.findMany({ where: { subjectId }, select: { id: true } });
    await prisma.aiGeneratedCandidate.deleteMany({ where: { jobId } });
    await prisma.aiGenerationJob.deleteMany({ where: { id: jobId } });
    await prisma.questionOption.deleteMany({ where: { questionId: { in: questions.map((q) => q.id) } } });
    await prisma.question.deleteMany({ where: { subjectId } });
    await prisma.lecturerSubject.deleteMany({ where: { subjectId } });
    if (subjectId) await prisma.subject.delete({ where: { id: subjectId } });
    if (lecturer) await prisma.user.delete({ where: { id: lecturer.id } });
    await prisma.$disconnect();
  });

  it('creates exactly one PENDING question when accept is clicked twice at once', async () => {
    const c = await candidate(1);
    const results = await Promise.allSettled([controller.accept(c.id, lecturer), controller.accept(c.id, lecturer)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const questions = await prisma.question.findMany({ where: { externalId: c.id } });
    expect(questions).toHaveLength(1);
    expect(questions[0].status).toBe('PENDING');
    const stored = await prisma.aiGeneratedCandidate.findUniqueOrThrow({ where: { id: c.id } });
    expect(stored).toMatchObject({ status: 'ACCEPTED', acceptedQuestionId: questions[0].id });
  });

  it('persists a stale review after editing and still requires human approval', async () => {
    const c = await candidate(99);
    await prisma.aiGeneratedCandidate.update({ where: { id: c.id }, data: {
      generationMeta: { attempts: 2, model: 'private', questionReview: { version: 1, rows: [] } },
    } });
    await controller.updateCandidate(c.id, { ...payload(99), answer: 2 }, lecturer);
    const job = await controller.get(jobId, lecturer);
    const edited = job.candidates.find(row => row.id === c.id);
    expect(edited?.generationMeta).toEqual({ attempts: 2, questionReview: { version: 1, stale: true } });
    await controller.accept(c.id, lecturer);
    expect(await prisma.question.findFirstOrThrow({ where: { externalId: c.id } })).toMatchObject({ status: 'PENDING' });
  });

  it('retains original AI answer and reasons, rejects obsolete edits and isolates histories', async () => {
    const c = await candidate(46);
    await controller.updateCandidate(c.id, { ...payload(46), answer: 2, revision: 1, reason: 'Sửa khóa' }, lecturer);
    await expect(controller.rejectCandidate(c.id, lecturer, { revision: 1 })).rejects.toThrow();
    await controller.rejectCandidate(c.id, lecturer, { revision: 2, reason: 'Thiếu nguồn' });
    const history = await controller.history(c.id, lecturer);
    expect(history).toMatchObject([{ action: 'REJECT', reason: 'Thiếu nguồn' }, { action: 'EDIT', reason: 'Sửa khóa', before: { payload: { answer: 1 } } }]);
    await expect(controller.history(c.id, { ...lecturer, id: subjectId })).rejects.toThrow();
  });

  it('compares the frozen version, queues aggregate data and creates only one separate draft', async () => {
    vi.stubEnv('AI_PROVIDER', 'mock');
    const reports = new ReportsController(prisma as PrismaService, {} as never);
    const questions = new QuestionsService(prisma as PrismaService);
    const dto = { subjectId, content: 'Câu hỏi cần kiểm tra?', difficulty: 'EASY' as const,
      context: 'Học liệu minh họa cho kiểm thử.', options: ['Một', 'Hai', 'Ba', 'Bốn'].map((content,i) => ({ content, isCorrect: i === 0 })) };
    const original = await questions.create(lecturer.id, dto);
    const prediction = await controller.predict(original.id, lecturer);
    await prisma.aiInsight.update({ where: { id: prediction!.id }, data: { status: 'SUCCEEDED', provider: 'fake', completedAt: new Date(Date.now()-600000), result: { difficulty: 'HARD', reason: 'Tính toán' } } });
    await questions.update(original.id, lecturer.id, { ...dto, content: 'Bản sau', version: 1 });
    expect(await controller.questionInsights(original.id, lecturer)).toMatchObject({ version: 2, prediction: null, history: [{ content: dto.content }] });
    const exam = await prisma.exam.create({ data: { title: 'Exam review ' + suffix, creatorId: lecturer.id, subjectId,
      status: 'CLOSED', opensAt: new Date(Date.now()-500000), closesAt: new Date(Date.now()-200000), durationSeconds: 300 } });
    const students: string[] = [];
    try {
      const snap = await prisma.examQuestion.create({ data: { examId: exam.id, originalQuestionId: original.id, originalQuestionVersion: 1,
        content: dto.content, context: dto.context, difficultySnapshot: 'EASY', baseOrder: 0, source: 'test', weight: 1, shuffleOptions: true,
        options: { create: dto.options.map((o, position) => ({ ...o, position })) } }, include: { options: { orderBy: { position: 'asc' } } } });
      await expect(reports.insight(exam.id, snap.id, { ...lecturer, role: 'TECHNICIAN' })).rejects.toThrow();
      await expect(reports.suggest(exam.id, snap.id, lecturer)).rejects.toThrow('10');
      for (let i = 0; i < 10; i++) {
        const student = await prisma.user.create({ data: { email: 'insight-' + suffix + '-' + i + '@test.local', displayName: 'Student', passwordHash: 'test', role: 'STUDENT' } });
        students.push(student.id);
        await prisma.attempt.create({ data: { examId: exam.id, studentId: student.id, status: 'SUBMITTED', deadlineAt: exam.closesAt, submittedAt: exam.closesAt,
          score: i < 6 ? 10 : 0, questions: { create: { examQuestionId: snap.id, displayOrder: 0,
            answer: i >= 8 ? undefined : { create: { selectedExamOptionId: snap.options[i < 6 ? 0 : 1].id } } } } } });
      }
      expect(await reports.insight(exam.id, snap.id, lecturer)).toMatchObject({ prediction: { difficulty: 'HARD' } });
      const task = await reports.suggest(exam.id, snap.id, lecturer);
      const stored = await prisma.aiInsight.findUniqueOrThrow({ where: { id: task!.id } });
      expect(stored.input).toMatchObject({ metrics: { counts: [6,2,0,0], received: 10, answered: 8 } });
      expect(JSON.stringify(stored.input)).not.toContain(students[0]);
      await prisma.aiInsight.update({ where: { id: stored.id }, data: { status: 'SUCCEEDED', result: payload(81) } });
      const results = await Promise.allSettled([controller.decide(stored.id, 'draft', lecturer), controller.decide(stored.id, 'draft', lecturer)]);
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      expect(await prisma.question.findFirst({ where: { externalId: stored.id } })).toMatchObject({ status: 'DRAFT' });
      expect(await prisma.examQuestion.findUnique({ where: { id: snap.id } })).toMatchObject({ content: dto.content });
      expect(await prisma.attempt.count({ where: { examId: exam.id, score: 10 } })).toBe(6);
    } finally {
      vi.unstubAllEnvs();
      await prisma.attemptAnswer.deleteMany({ where: { attemptQuestion: { attempt: { examId: exam.id } } } });
      await prisma.attemptQuestion.deleteMany({ where: { attempt: { examId: exam.id } } });
      await prisma.attempt.deleteMany({ where: { examId: exam.id } });
      await prisma.examQuestionOption.deleteMany({ where: { examQuestion: { examId: exam.id } } });
      await prisma.examQuestion.deleteMany({ where: { examId: exam.id } });
      await prisma.exam.delete({ where: { id: exam.id } });
      await prisma.user.deleteMany({ where: { id: { in: students } } });
    }
  });

  it('repairs a candidate left DRAFT after its question was already created', async () => {
    const c = await candidate(2);
    const orphan = await new QuestionsService(prisma as PrismaService).create(lecturer.id, {
      subjectId, content: payload(2).question, difficulty: 'EASY', source: 'ai:mock', sourceType: 'ai-generated', externalId: c.id,
      options: payload(2).options.map((content, i) => ({ content, isCorrect: i === 1 })),
    }, 'PENDING');
    const accepted = await controller.accept(c.id, lecturer);
    expect(accepted.id).toBe(orphan.id);
    expect(await prisma.question.count({ where: { externalId: c.id } })).toBe(1);
    expect((await prisma.aiGeneratedCandidate.findUniqueOrThrow({ where: { id: c.id } })).acceptedQuestionId).toBe(orphan.id);
  });

  it('leaves the candidate DRAFT and creates no question when creation fails', async () => {
    const c = await candidate(3);
    await prisma.lecturerSubject.delete({ where: { lecturerId_subjectId: { lecturerId: lecturer.id, subjectId } } });
    await expect(controller.accept(c.id, lecturer)).rejects.toThrow();
    await prisma.lecturerSubject.create({ data: { lecturerId: lecturer.id, subjectId } });
    expect((await prisma.aiGeneratedCandidate.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('DRAFT');
    expect(await prisma.question.count({ where: { externalId: c.id } })).toBe(0);
  });

  it('giữ định dạng đã lọc từ bản sửa AI vào ngân hàng chờ duyệt', async () => {
    const c = await candidate(4);
    await controller.updateCandidate(c.id, { ...payload(4),
      questionHtml: `<p><strong>${payload(4).question}</strong><script>evil()</script></p>`,
      optionsHtml: ['<em onclick="evil()">Một mới</em>', '', '', ''],
      explanationHtml: '<p><u>Giải thích mới</u></p>',
    }, lecturer);
    const question = await controller.accept(c.id, lecturer);
    expect(question).toMatchObject({ status: 'PENDING', content: payload(4).question,
      contentHtml: `<p><strong>${payload(4).question}</strong></p>`, explanation: 'Giải thích mới', explanationHtml: '<p><u>Giải thích mới</u></p>' });
    expect(question.options[0]).toMatchObject({ content: 'Một mới', contentHtml: '<em>Một mới</em>' });
    expect(question.options[1].contentHtml).toBeNull();
  });
});
