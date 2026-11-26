import { ConflictException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service';
import { AttemptsService } from './attempts.service';

// K-001: lưu đáp án chờ khóa qua hạn nộp không được nhận. K-002: lưu sau hạn phải chốt bài ngay, không đợi worker.
const prisma = new PrismaClient();
const blocker = new PrismaClient();
const attempts = new AttemptsService(prisma as PrismaService);
const suffix = `${Date.now()}`;
const ids: { lecturer?: string; subject?: string; question?: string; exam?: string; students: string[] } = { students: [] };

async function startWithDeadline(studentId: string, millisecondsFromNow: number) {
  const view = await attempts.start(ids.exam!, studentId);
  await prisma.attempt.update({ where: { id: view.attempt_id }, data: { deadlineAt: new Date(Date.now() + millisecondsFromNow) } });
  return { attemptId: view.attempt_id, questionId: view.questions[0].attempt_question_id, optionId: view.questions[0].options[0].id };
}

async function stored(attemptId: string, questionId: string) {
  const attempt = await prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } });
  const answer = await prisma.attemptAnswer.findUniqueOrThrow({ where: { attemptQuestionId: questionId } });
  return { attempt, answer };
}

describe('attempt deadline enforcement', () => {
  beforeAll(async () => {
    if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Fixture requires an isolated database ending in _test');
    ids.lecturer = (await prisma.user.create({ data: { email: `deadline-lecturer-${suffix}@test.local`, displayName: 'GV', passwordHash: 'test', role: 'LECTURER' } })).id;
    for (let index = 0; index < 2; index++) {
      ids.students.push((await prisma.user.create({ data: { email: `deadline-student-${suffix}-${index}@test.local`, displayName: `SV ${index}`, passwordHash: 'test', role: 'STUDENT' } })).id);
    }
    ids.subject = (await prisma.subject.create({ data: { code: `DL-${suffix}`, name: 'Deadline' } })).id;
    const options = [0, 1, 2, 3].map((position) => ({ position, content: `Phương án ${position}`, isCorrect: position === 0 }));
    ids.question = (await prisma.question.create({ data: { ownerId: ids.lecturer, subjectId: ids.subject, content: 'Câu deadline', source: 'deadline-test', status: 'APPROVED', difficulty: 'EASY', options: { create: options } } })).id;
    ids.exam = (await prisma.exam.create({ data: {
      creatorId: ids.lecturer, subjectId: ids.subject, title: `Deadline ${suffix}`, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', status: 'PUBLISHED', publishedAt: new Date(),
      opensAt: new Date(Date.now() - 60_000), closesAt: new Date(Date.now() + 3_600_000), durationSeconds: 1_800, maxAttempts: 1, shuffleQuestions: false, shuffleOptions: false,
      candidates: { create: ids.students.map((studentId) => ({ studentId })) },
      questions: { create: { originalQuestionId: ids.question, originalQuestionVersion: 1, content: 'Câu deadline', difficultySnapshot: 'EASY', weight: 1, baseOrder: 0, shuffleOptions: false, source: 'deadline-test', options: { create: options } } },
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
    await blocker.$disconnect();
  });

  it('rejects a save that was sent before the deadline but acquired the lock after it', async () => {
    const { attemptId, questionId, optionId } = await startWithDeadline(ids.students[0], 1_500);
    let save!: Promise<unknown>;
    // Một giao dịch khác giữ khóa dòng bài làm cho tới sau hạn nộp; lượt lưu gửi trước hạn phải xếp hàng chờ.
    await blocker.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Attempt" WHERE "id" = ${attemptId}::uuid FOR UPDATE`;
      save = attempts.save(attemptId, questionId, ids.students[0], { selected_option_id: optionId, revision: 1, flagged: false });
      save.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 2_500));
    }, { timeout: 10_000 });
    await expect(save).rejects.toBeInstanceOf(ConflictException);
    const { attempt, answer } = await stored(attemptId, questionId);
    expect(answer.revision).toBe(0);
    expect(answer.selectedExamOptionId).toBeNull();
    expect(attempt.status).toBe('AUTO_SUBMITTED');
  });

  it('finalizes the attempt when a save arrives after the deadline, without the worker', async () => {
    const { attemptId, questionId, optionId } = await startWithDeadline(ids.students[1], -1_000);
    await expect(
      attempts.save(attemptId, questionId, ids.students[1], { selected_option_id: optionId, revision: 1, flagged: false }),
    ).rejects.toBeInstanceOf(ConflictException);
    const { attempt, answer } = await stored(attemptId, questionId);
    expect(attempt.status).toBe('AUTO_SUBMITTED');
    expect(attempt.submittedAt).not.toBeNull();
    expect(Number(attempt.score)).toBe(0);
    expect(answer.revision).toBe(0);
  });
});
