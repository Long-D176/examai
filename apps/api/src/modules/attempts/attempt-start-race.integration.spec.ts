import { PrismaClient } from '@prisma/client';
import { HttpException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service';
import { AttemptsService } from './attempts.service';
import { hashDevice } from './attempt-device';
import { AttemptSignals } from '../proctoring/attempt-signals';
import { ProctoringService } from '../proctoring/proctoring.service';

// Bắt đầu thi nhiều lần cùng lúc (bấm đúp, client gửi lại) trên kỳ thi một lượt: mọi request phải nhận cùng một lượt,
// không request nào được báo "hết lượt" (ARCHITECTURE: "Start: unique(exam_id,student_id); race trả lại attempt có sẵn").
const prisma = new PrismaClient();
const attempts = new AttemptsService(prisma as PrismaService);
const proctoring = new ProctoringService(prisma as PrismaService, attempts, new AttemptSignals(prisma as PrismaService));
const device = () => ({ ip: '127.0.0.1', userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/131', deviceHash: hashDevice(randomBytes(32).toString('hex'))!, tabId: randomUUID() });
const otherDevice = (error: unknown) => {
  expect(error).toBeInstanceOf(HttpException);
  expect((error as HttpException).getStatus()).toBe(409);
  expect((error as HttpException).getResponse()).toMatchObject({ code: 'ATTEMPT_ON_OTHER_DEVICE' });
};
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
    for (let index = 0; index < STUDENTS + 8; index++) {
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
      await prisma.proctoringEvent.deleteMany({ where });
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
    for (const studentId of ids.students.slice(0, STUDENTS)) {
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

  it('binds exactly one device across parallel starts, even with proctoring OFF and singleDevice=false', async () => {
    await prisma.exam.update({ where: { id: ids.exam }, data: { proctoringLevel: 'OFF', singleDevice: false } });
    for (const studentId of ids.students.slice(STUDENTS, STUDENTS + 6)) {
      const clients = [device(), device()];
      const results = await Promise.all(clients.map(async (client) => {
        try { return { view: await attempts.start(ids.exam!, studentId, client) }; }
        catch (error) { otherDevice(error); return { error }; }
      }));
      const winners = results.flatMap((result, index) => result.view ? [clients[index]] : []);
      expect(winners).toHaveLength(1);
      expect(await prisma.attempt.findMany({ where: { examId: ids.exam, studentId }, select: { deviceHash: true } })).toEqual([{ deviceHash: winners[0].deviceHash }]);
    }
  });

  it('rejects all foreign writes after stale heartbeat and grades saved answers on timeout', async () => {
    const studentId = ids.students[STUDENTS + 6];
    const original = device();
    const stranger = { ...device(), tabId: original.tabId };
    const view = await attempts.start(ids.exam!, studentId, original);
    const id = view.attempt_id;
    const question = view.questions[0];
    const answer = { revision: 1, flagged: false, selected_option_id: question.options[0].id };
    await attempts.save(id, question.attempt_question_id, studentId, answer, original);
    const stale = new Date(Date.now() - 40_000);
    await prisma.attempt.update({ where: { id }, data: { lastHeartbeatAt: stale } });
    const event = { clientEventId: randomUUID(), type: 'TAB_HIDDEN', clientTime: new Date().toISOString() };
    const foreign = [
      attempts.start(ids.exam!, studentId, stranger),
      attempts.view(id, studentId, stranger),
      attempts.state(id, studentId, stranger),
      attempts.save(id, question.attempt_question_id, studentId, { ...answer, revision: 2, selected_option_id: question.options[1].id }, stranger),
      attempts.recordTime(id, question.attempt_question_id, studentId, 12, stranger),
      proctoring.heartbeat(id, studentId, { clientInstanceId: original.tabId }, stranger),
      proctoring.ingest(id, studentId, [event], stranger),
      attempts.submit(id, studentId, false, stranger),
      attempts.view(id, studentId, { ...stranger, deviceHash: null }),
    ];
    for (const rejection of await Promise.allSettled(foreign)) {
      expect(rejection.status).toBe('rejected');
      if (rejection.status === 'rejected') otherDevice(rejection.reason);
    }
    expect(await prisma.attempt.findUnique({ where: { id } })).toMatchObject({ deviceHash: original.deviceHash, status: 'IN_PROGRESS', deadlineAt: view.deadline_at, leaveCount: 0, lastHeartbeatAt: stale, clientInstanceId: original.tabId });
    expect(await prisma.proctoringEvent.findMany({ where: { attemptId: id }, select: { type: true, clientEventId: true } })).toEqual([{ type: 'CONCURRENT_CLIENT', clientEventId: 'srv:other-device' }]);
    const resumed = await attempts.start(ids.exam!, studentId, { ...original, tabId: randomUUID() });
    expect(resumed.deadline_at).toEqual(view.deadline_at);
    expect(resumed.questions[0]).toMatchObject({ revision: 1, selected_option_id: answer.selected_option_id, time_spent_seconds: 0 });
    await prisma.attempt.update({ where: { id }, data: { deadlineAt: new Date(Date.now() - 1000) } });
    await attempts.finalizeIfExpired(id, studentId);
    const graded = await prisma.attempt.findUniqueOrThrow({ where: { id } });
    expect(graded.status).toBe('AUTO_SUBMITTED');
    expect(graded.score?.toNumber()).toBe(10);
  });

  it('binds a pre-migration attempt to exactly one device when resumed in parallel', async () => {
    const studentId = ids.students[STUDENTS + 7];
    const view = await attempts.start(ids.exam!, studentId);
    expect(await prisma.attempt.findUnique({ where: { id: view.attempt_id } })).toMatchObject({ deviceHash: null });
    const clients = [device(), device()];
    const results = await Promise.allSettled(clients.map((client) => attempts.view(view.attempt_id, studentId, client)));
    const winners = results.flatMap((r, index) => r.status === 'fulfilled' ? [index] : []);
    expect(winners).toHaveLength(1);
    const winner = clients[winners[0]];
    const loser = clients[1 - winners[0]];
    await expect(attempts.start(ids.exam!, studentId, loser)).rejects.toMatchObject({ status: 409, response: { code: 'ATTEMPT_ON_OTHER_DEVICE' } });
    expect(await prisma.attempt.findUnique({ where: { id: view.attempt_id } })).toMatchObject({ deviceHash: winner.deviceHash });
  });
});
