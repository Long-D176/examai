import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import { QuestionsService } from '../questions/questions.service';
import { AiController } from './ai.controller';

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
