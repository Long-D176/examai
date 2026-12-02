import { Difficulty, PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import { ExamsService } from '../exams/exams.service';
import { ReportsController } from '../reports/reports.controller';
import { AttemptsService } from './attempts.service';

vi.mock('./attempt-question-pool', async (importOriginal) => {
  const original = await importOriginal<typeof import('./attempt-question-pool')>();
  let seed = 121;
  return {
    drawAttemptQuestions: (pool: Parameters<typeof original.drawAttemptQuestions>[0], count: number | null) =>
      original.drawAttemptQuestions(pool, count, (max) => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return Math.floor(seed / 2 ** 32 * max);
      }),
  };
});

it('bốc 10/15 câu phân tầng cho ba thí sinh, khôi phục đúng đề và chấm theo câu đã nhận', async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Cần cơ sở dữ liệu kiểm thử');
  const db = new PrismaClient();
  const service = new AttemptsService(db as PrismaService);
  const reports = new ReportsController(db as PrismaService, new ExamsService(db as PrismaService));
  const tag = randomUUID();
  const user = (role: 'STUDENT' | 'LECTURER', index: number) => db.user.create({ data: {
    role, displayName: `Người dùng kiểm thử ${index}`, email: `${tag}-${index}@test.local`, passwordHash: 'test',
  } });
  const teacher = await user('LECTURER', 0);
  const students = await Promise.all([1, 2, 3].map((index) => user('STUDENT', index)));
  const subject = await db.subject.create({ data: { code: tag, name: `Môn kiểm thử ${tag}` } });
  const options = ['Hai', 'Bốn', 'Sáu', 'Tám'].map((content, position) => ({ content, position, isCorrect: position === 0 }));
  const levels: Difficulty[] = [...Array<Difficulty>(7).fill('EASY'), ...Array<Difficulty>(5).fill('MEDIUM'), ...Array<Difficulty>(3).fill('HARD')];
  const originalIds = levels.map(() => randomUUID());
  await db.question.createMany({ data: originalIds.map((id) => ({ id, content: 'Câu kiểm thử', ownerId: teacher.id, subjectId: subject.id, source: 'test' })) });
  const exam = await db.exam.create({ data: {
    title: tag, type: 'CLASS_BASED', creatorId: teacher.id, subjectId: subject.id, status: 'PUBLISHED', mode: 'ASYNCHRONOUS',
    opensAt: new Date(Date.now() - 60_000), closesAt: new Date(Date.now() + 7_200_000), durationSeconds: 3600,
    questionsPerAttempt: 10, shuffleQuestions: false, shuffleOptions: false, requireFullscreen: false,
    candidates: { create: students.map(({ id }) => ({ studentId: id })) },
    questions: { create: levels.map((difficulty, index) => ({
      originalQuestionId: originalIds[index], originalQuestionVersion: 1, content: `Biểu thức số ${index}?`, difficultySnapshot: difficulty,
      baseOrder: index, weight: index + 1, shuffleOptions: false, source: 'test', options: { create: options },
    })) },
  } });
  try {
    const copies: string[] = [];
    const recipients = new Map<string, number>();
    for (const student of students) {
      const view = await service.start(exam.id, student.id);
      expect(view.questions).toHaveLength(10);
      const picked = await db.attemptQuestion.findMany({ where: { attemptId: view.attempt_id }, include: { examQuestion: true }, orderBy: { displayOrder: 'asc' } });
      const count = (level: Difficulty) => picked.filter((item) => item.examQuestion.difficultySnapshot === level).length;
      expect([4, 5]).toContain(count('EASY'));
      expect([3, 4]).toContain(count('MEDIUM'));
      expect(count('HARD')).toBe(2);
      expect(picked.every(({ examQuestion }) => examQuestion.examId === exam.id)).toBe(true);
      expect(new Set(picked.map(({ examQuestionId }) => examQuestionId)).size).toBe(10);
      copies.push(picked.map(({ examQuestionId }) => examQuestionId).sort().join(','));
      for (const { examQuestionId } of picked) recipients.set(examQuestionId, (recipients.get(examQuestionId) ?? 0) + 1);
      const first = view.questions[0];
      await service.save(view.attempt_id, first.attempt_question_id, student.id, { selected_option_id: first.options[0].id, revision: 1, flagged: true });
      const resumed = await service.start(exam.id, student.id);
      expect(resumed.attempt_id).toBe(view.attempt_id);
      expect(resumed.questions.map(({ attempt_question_id }) => attempt_question_id)).toEqual(view.questions.map(({ attempt_question_id }) => attempt_question_id));
      expect(resumed.questions[0]).toMatchObject({ flagged: true, selected_option_id: first.options[0].id, revision: 1 });
      await service.recordTime(view.attempt_id, first.attempt_question_id, student.id, 2);
      await service.submit(view.attempt_id, student.id);
      const scored = await db.attempt.findUniqueOrThrow({ where: { id: view.attempt_id } });
      const totalWeight = picked.reduce((sum, item) => sum + Number(item.examQuestion.weight), 0);
      expect(Number(scored.score)).toBe(Math.round(Number(picked[0].examQuestion.weight) * 1000 / totalWeight) / 100);
      expect(Number(scored.totalWeight)).toBe(totalWeight);
    }
    expect(new Set(copies).size).toBeGreaterThan(1);
    const statistics = await reports.statistics(exam.id, teacher as AuthUser);
    expect(statistics.submitted).toBe(3);
    expect(statistics.scoreDistribution.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(3);
    expect(statistics.questionStats.map(({ questionId, encounteredCount }) => encounteredCount === (recipients.get(questionId) ?? 0))).toEqual(Array(15).fill(true));
    expect(statistics.questionStats.reduce((sum, item) => sum + item.sampleCount, 0)).toBe(30);
    const times = await reports.questionTimes(exam.id, teacher as AuthUser);
    expect(times.items.map(({ questions }) => questions.length)).toEqual([10, 10, 10]);
  } finally {
    const attempt = { examId: exam.id };
    const examQuestion = { examId: exam.id };
    await db.$transaction([
      db.attemptAnswerLog.deleteMany({ where: { attempt } }),
      db.attemptAnswer.deleteMany({ where: { attemptQuestion: { attempt } } }),
      db.attemptOptionOrder.deleteMany({ where: { attemptQuestion: { attempt } } }),
      db.attemptQuestion.deleteMany({ where: { attempt } }),
      db.attempt.deleteMany({ where: attempt }),
      db.examCandidate.deleteMany({ where: attempt }),
      db.examQuestionOption.deleteMany({ where: { examQuestion } }),
      db.examQuestion.deleteMany({ where: examQuestion }),
      db.exam.delete({ where: { id: exam.id } }),
      db.question.deleteMany({ where: { id: { in: originalIds } } }),
      db.subject.delete({ where: { id: subject.id } }),
      db.user.deleteMany({ where: { id: { in: [...students, teacher].map(({ id }) => id) } } }),
    ]);
    await db.$disconnect();
  }
});
