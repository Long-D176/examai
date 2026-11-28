import { PrismaClient } from '@prisma/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service';
import { AttemptsService } from './attempts.service';

// Bắt đầu thi nhiều lần cùng lúc (bấm đúp, client gửi lại) trên kỳ thi một lượt: mọi request phải nhận cùng một lượt,
// không request nào được báo "hết lượt" (ARCHITECTURE: "Start: unique(exam_id,student_id); race trả lại attempt có sẵn").
const prisma = new PrismaClient();
const attempts = new AttemptsService(prisma as PrismaService);
const suffix = `${Date.now()}`;
const STUDENTS = 20;
const PARALLEL = 6;
// Giãn thời điểm gửi: request sau đếm số lượt đúng lúc request trước vừa commit (khe hở khi đi qua HTTP thật).
const STAGGER_MS = [0, 5, 10, 20, 35, 60];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ids: { lecturer?: string; subject?: string; question?: string; exam?: string; students: string[] } = { students: [] };

describe('concurrent attempt start', () => {
  beforeAll(async () => {
    if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Fixture requires an isolated database ending in _test');
    ids.lecturer = (await prisma.user.create({ data: { email: `start-race-gv-${suffix}@test.local`, displayName: 'GV', passwordHash: 'test', role: 'LECTURER' } })).id;
    for (let index = 0; index < STUDENTS; index++) {
      ids.students.push((await prisma.user.create({ data: { email: `start-race-sv-${suffix}-${index}@test.local`, displayName: `SV ${index}`, passwordHash: 'test', role: 'STUDENT' } })).id);
    }
    ids.subject = (await prisma.subject.create({ data: { code: `START-RACE-${suffix}`, name: 'Start race' } })).id;
    const options = [0, 1, 2, 3].map((position) => ({ position, content: `Phương án ${position}`, isCorrect: position === 0 }));
    ids.question = (await prisma.question.create({ data: { ownerId: ids.lecturer, subjectId: ids.subject, content: 'Câu start race', source: 'start-race-test', status: 'APPROVED', difficulty: 'EASY', options: { create: options } } })).id;
    ids.exam = (await prisma.exam.create({ data: {
      creatorId: ids.lecturer, subjectId: ids.subject, title: `Start race ${suffix}`, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', status: 'PUBLISHED', publishedAt: new Date(),
      opensAt: new Date(Date.now() - 60_000), closesAt: new Date(Date.now() + 3_600_000), durationSeconds: 1_800, maxAttempts: 1, shuffleQuestions: false, shuffleOptions: false,
      candidates: { create: ids.students.map((studentId) => ({ studentId })) },
      questions: { create: { originalQuestionId: ids.question, originalQuestionVersion: 1, content: 'Câu start race', difficultySnapshot: 'EASY', weight: 1, baseOrder: 0, shuffleOptions: false, source: 'start-race-test', options: { create: options } } },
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

  it('every concurrent start on a single-attempt exam returns the same attempt, never "hết lượt"', async () => {
    const failures: string[] = [];
    for (const studentId of ids.students) {
      const results = await Promise.allSettled(Array.from({ length: PARALLEL }, (_, index) => sleep(STAGGER_MS[index]).then(() => attempts.start(ids.exam!, studentId))));
      const rejected = results.filter((result) => result.status === 'rejected');
      for (const result of rejected) failures.push(String((result as PromiseRejectedResult).reason).slice(0, 160));
      const attemptIds = new Set(results.filter((result) => result.status === 'fulfilled').map((result) => (result as PromiseFulfilledResult<{ attempt_id: string }>).value.attempt_id));
      if (attemptIds.size > 1) failures.push(`${attemptIds.size} lượt khác nhau cho cùng sinh viên`);
      expect(await prisma.attempt.count({ where: { examId: ids.exam, studentId } })).toBe(1);
    }
    expect(failures).toEqual([]);
  });

  it('a student whose only attempt is finished is still told the attempts are used up', async () => {
    const studentId = ids.students[0];
    const attempt = await prisma.attempt.findFirstOrThrow({ where: { examId: ids.exam, studentId } });
    await attempts.submit(attempt.id, studentId);
    await expect(attempts.start(ids.exam!, studentId)).rejects.toThrow('Bạn đã sử dụng hết số lượt làm bài');
  });
});
