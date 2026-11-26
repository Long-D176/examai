import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AttemptsService } from './attempts.service';

function createPrismaMock(previousAttempts: number[]) {
  const mock = {
    $executeRaw: vi.fn().mockResolvedValue(0),
    $queryRaw: vi.fn().mockImplementation(async () => [{ now: new Date() }]),
    attempt: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi
        .fn()
        .mockResolvedValue(previousAttempts.map((attemptNumber) => ({ attemptNumber }))),
      create: vi.fn().mockResolvedValue({ id: 'attempt-new' }),
    },
    exam: {
      findFirst: vi.fn().mockResolvedValue({
        id: 'exam-1',
        mode: 'ASYNCHRONOUS',
        maxAttempts: 2,
        opensAt: new Date(Date.now() - 60_000),
        closesAt: new Date(Date.now() + 86_400_000),
        durationSeconds: 3_600,
        shuffleQuestions: false,
        questions: [],
      }),
    },
    user: {
      findFirst: vi.fn().mockResolvedValue({ id: 'student-1' }),
    },
  };
  return Object.assign(mock, { $transaction: (fn: (tx: typeof mock) => unknown) => fn(mock) });
}

describe('AttemptsService attempt limits', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('rejects a locked account before resuming an existing attempt', async () => {
    const prisma = createPrismaMock([]);
    prisma.user.findFirst.mockResolvedValue(null as never);
    prisma.attempt.findFirst.mockResolvedValue({ id: 'active-attempt' } as never);
    const service = new AttemptsService(prisma as never);
    await expect(service.start('exam-1', 'student-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.attempt.findFirst).not.toHaveBeenCalled();
    expect(prisma.attempt.create).not.toHaveBeenCalled();
  });

  it('creates the next numbered attempt when the student still has a turn', async () => {
    const prisma = createPrismaMock([1]);
    const service = new AttemptsService(prisma as never);
    vi.spyOn(service, 'view').mockResolvedValue({ attempt_id: 'attempt-new' } as never);

    await service.start('exam-1', 'student-1');

    expect(prisma.attempt.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ attemptNumber: 2 }),
      }),
    );
  });

  it('rejects a new attempt after the configured limit is exhausted', async () => {
    const prisma = createPrismaMock([2, 1]);
    const service = new AttemptsService(prisma as never);

    await expect(service.start('exam-1', 'student-1')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.attempt.create).not.toHaveBeenCalled();
  });

  it('persists a permutation of questions and options without exposing answer flags', async () => {
    const prisma = createPrismaMock([]);
    const questions = [0, 1, 2].map((index) => ({ id: `q-${index}`, shuffleOptions: true, options: [0, 1, 2, 3].map((option) => ({ id: `q-${index}-o-${option}`, isCorrect: option === 0 })) }));
    prisma.exam.findFirst.mockResolvedValue({ id: 'exam-1', mode: 'ASYNCHRONOUS', maxAttempts: 2, opensAt: new Date(Date.now() - 60_000), closesAt: new Date(Date.now() + 86_400_000), durationSeconds: 3_600, shuffleQuestions: true, questions } as never);
    const service = new AttemptsService(prisma as never);
    vi.spyOn(service, 'view').mockResolvedValue({ attempt_id: 'attempt-new', questions: [] } as never);
    await service.start('exam-1', 'student-1');
    const data = prisma.attempt.create.mock.calls[0][0].data as { questions: { create: { examQuestionId: string; optionOrders: { create: { examOptionId: string }[] } }[] } };
    expect(new Set(data.questions.create.map((question) => question.examQuestionId))).toEqual(new Set(questions.map((question) => question.id)));
    for (const question of data.questions.create) expect(new Set(question.optionOrders.create.map((option) => option.examOptionId))).toEqual(new Set(questions.find((item) => item.id === question.examQuestionId)!.options.map((option) => option.id)));
    expect(JSON.stringify(data)).not.toMatch(/isCorrect|seed|explanation/);
  });
});
