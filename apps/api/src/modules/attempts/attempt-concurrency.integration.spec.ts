import { HttpException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service';
import { ApiExceptionFilter } from '../../shared/api-exception.filter';
import { AttemptsService } from './attempts.service';

// Ghi thời gian từng câu chạy song song với nộp bài: mọi lỗi phải là lỗi nghiệp vụ hoặc xung đột 409, không được 500.
const prisma = new PrismaClient();
const attempts = new AttemptsService(prisma as PrismaService);
const suffix = `${Date.now()}`;
const ids: { lecturer?: string; subject?: string; question?: string; exam?: string; students: string[] } = { students: [] };
const ROUNDS = 12;

function statusOf(error: unknown) {
  let status = 0;
  const response = { locals: {}, status(code: number) { status = code; return this; }, json() { return this; } };
  const host = { switchToHttp: () => ({ getResponse: () => response, getRequest: () => ({ path: '/test' }) }) };
  new ApiExceptionFilter().catch(error, host as never);
  return status;
}

describe('attempt time tracking vs submit', () => {
  beforeAll(async () => {
    if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Fixture requires an isolated database ending in _test');
    ids.lecturer = (await prisma.user.create({ data: { email: `race-lecturer-${suffix}@test.local`, displayName: 'GV', passwordHash: 'test', role: 'LECTURER' } })).id;
    for (let index = 0; index < ROUNDS; index++) {
      ids.students.push((await prisma.user.create({ data: { email: `race-student-${suffix}-${index}@test.local`, displayName: `SV ${index}`, passwordHash: 'test', role: 'STUDENT' } })).id);
    }
    ids.subject = (await prisma.subject.create({ data: { code: `RACE-${suffix}`, name: 'Race' } })).id;
    const options = [0, 1, 2, 3].map((position) => ({ position, content: `Phương án ${position}`, isCorrect: position === 0 }));
    ids.question = (await prisma.question.create({ data: { ownerId: ids.lecturer, subjectId: ids.subject, content: 'Câu race', source: 'race-test', status: 'APPROVED', difficulty: 'EASY', options: { create: options } } })).id;
    ids.exam = (await prisma.exam.create({ data: {
      creatorId: ids.lecturer, subjectId: ids.subject, title: `Race ${suffix}`, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', status: 'PUBLISHED', publishedAt: new Date(),
      opensAt: new Date(Date.now() - 60_000), closesAt: new Date(Date.now() + 3_600_000), durationSeconds: 1_800, maxAttempts: 1, shuffleQuestions: false, shuffleOptions: false,
      candidates: { create: ids.students.map((studentId) => ({ studentId })) },
      questions: { create: { originalQuestionId: ids.question, originalQuestionVersion: 1, content: 'Câu race', difficultySnapshot: 'EASY', weight: 1, baseOrder: 0, shuffleOptions: false, source: 'race-test', options: { create: options } } },
    } })).id;
  });

  afterAll(async () => {
    if (ids.exam) {
      const where = { attempt: { examId: ids.exam } };
      await prisma.attemptAnswer.deleteMany({ where: { attemptQuestion: where } });
      await prisma.attemptOptionOrder.deleteMany({ where: { attemptQuestion: where } });
      await prisma.attemptQuestion.deleteMany({ where });
      await prisma.attempt.deleteMany({ where: { examId: ids.exam } });
      await prisma.examCandidate.deleteMany({ where: { examId: ids.exam } });
      await prisma.examQuestionOption.deleteMany({ where: { examQuestion: { examId: ids.exam } } });
      await prisma.examQuestion.deleteMany({ where: { examId: ids.exam } });
      await prisma.exam.delete({ where: { id: ids.exam } });
    }
    if (ids.question) { await prisma.questionOption.deleteMany({ where: { questionId: ids.question } }); await prisma.question.delete({ where: { id: ids.question } }); }
    if (ids.subject) await prisma.subject.delete({ where: { id: ids.subject } });
    await prisma.user.deleteMany({ where: { id: { in: [ids.lecturer!, ...ids.students].filter(Boolean) } } });
    await prisma.$disconnect();
  });

  it('never surfaces a database serialization failure as HTTP 500', async () => {
    const unexpected: string[] = [];
    let submitted = 0;
    let submitRejected = 0;
    let saveConflicts = 0;
    for (const studentId of ids.students) {
      const view = await attempts.start(ids.exam!, studentId);
      const questionId = view.questions[0].attempt_question_id;
      const optionId = view.questions[0].options[0].id;
      // Lưu đáp án (revision 1) chạy cùng lúc với ghi thời gian và nộp bài trên cùng bài làm.
      const results = await Promise.allSettled([
        attempts.recordTime(view.attempt_id, questionId, studentId, 5),
        attempts.submit(view.attempt_id, studentId),
        attempts.save(view.attempt_id, questionId, studentId, { selected_option_id: optionId, revision: 1, flagged: false }),
        attempts.recordTime(view.attempt_id, questionId, studentId, 5),
      ]);
      for (const result of results) {
        if (result.status === 'fulfilled') continue;
        const status = statusOf(result.reason);
        if (status >= 500) {
          const code = result.reason instanceof Prisma.PrismaClientKnownRequestError ? `${result.reason.code} ${JSON.stringify(result.reason.meta)}` : String(result.reason);
          unexpected.push(code.slice(0, 200));
        } else if (!(result.reason instanceof HttpException) && status !== 409) unexpected.push(`status ${status}`);
      }
      // Bài làm phải kết thúc ở trạng thái đã nộp (nếu submit bị xung đột thì gửi lại như client).
      // Lưu đáp án chỉ được từ chối bằng lỗi nghiệp vụ (bài đã nộp), không được vì xung đột giao dịch.
      if (results[2].status === 'rejected' && statusOf(results[2].reason) === 409 && !(results[2].reason instanceof HttpException)) saveConflicts++;
      if (results[1].status === 'rejected') { submitRejected++; await attempts.submit(view.attempt_id, studentId); }
      const stored = await prisma.attempt.findUniqueOrThrow({ where: { id: view.attempt_id } });
      if (stored.status === 'SUBMITTED') submitted++;
    }
    expect(unexpected).toEqual([]);
    expect(submitted).toBe(ROUNDS);
    expect(saveConflicts).toBe(0);
    expect(submitRejected).toBe(0); // submit tự thử lại khi xung đột, client không phải gửi lại
  });
});
