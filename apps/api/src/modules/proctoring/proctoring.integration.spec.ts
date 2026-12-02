import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import { AttemptsService } from '../attempts/attempts.service';
import { AttemptSignals } from './attempt-signals';
import { ProctorBatchDto } from './dto';
import { ProctoringService } from './proctoring.service';

// Chống gian lận end-to-end ở tầng service trên database *_test thật: tín hiệu server, giới hạn rời bài, một thiết bị, dải IP, báo cáo.
const prisma = new PrismaClient();
const signals = new AttemptSignals(prisma as PrismaService);
const attempts = new AttemptsService(prisma as PrismaService, signals);
const service = new ProctoringService(prisma as PrismaService, attempts, signals);
const suffix = `${Date.now()}`;
const QUESTIONS = 12;
const ids: { lecturer?: string; other?: string; subject?: string; exam?: string; questions: string[]; students: string[] } = { questions: [], students: [] };
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const meta = (ip = '10.0.0.10', userAgent = CHROME) => ({ ip, userAgent });
const lecturer = () => ({ id: ids.lecturer!, role: 'LECTURER' }) as AuthUser;
const event = (type: string, metadata?: Record<string, unknown>, clientTime = new Date()) => ({ clientEventId: randomUUID(), type, clientTime: clientTime.toISOString(), metadata });
const types = async (attemptId: string) => (await prisma.proctoringEvent.findMany({ where: { attemptId }, select: { type: true } })).map((e) => e.type);
const setPolicy = (data: Record<string, unknown>) => prisma.exam.update({ where: { id: ids.exam! }, data });

describe('proctoring', () => {
  beforeAll(async () => {
    if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Fixture requires an isolated database ending in _test');
    ids.lecturer = (await prisma.user.create({ data: { email: `pr-lecturer-${suffix}@test.local`, displayName: 'GV', passwordHash: 'test', role: 'LECTURER' } })).id;
    ids.other = (await prisma.user.create({ data: { email: `pr-other-${suffix}@test.local`, displayName: 'GV khác', passwordHash: 'test', role: 'LECTURER' } })).id;
    for (let index = 0; index < 9; index++) ids.students.push((await prisma.user.create({ data: { email: `pr-student-${suffix}-${index}@test.local`, displayName: `SV ${index}`, passwordHash: 'test', role: 'STUDENT' } })).id);
    ids.subject = (await prisma.subject.create({ data: { code: `PR-${suffix}`, name: 'Proctoring' } })).id;
    const options = [0, 1, 2, 3].map((position) => ({ position, content: `Phương án ${position}`, isCorrect: position === 0 }));
    for (let index = 0; index < QUESTIONS; index++) ids.questions.push((await prisma.question.create({ data: { ownerId: ids.lecturer, subjectId: ids.subject, content: `Câu ${index} về giám sát thi`, source: 'proctoring-test', status: 'APPROVED', difficulty: 'MEDIUM', options: { create: options } } })).id);
    ids.exam = (await prisma.exam.create({ data: {
      creatorId: ids.lecturer, subjectId: ids.subject, title: `Proctoring ${suffix}`, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', status: 'PUBLISHED', publishedAt: new Date(),
      opensAt: new Date(Date.now() - 60_000), closesAt: new Date(Date.now() + 3_600_000), durationSeconds: 1_800, maxAttempts: 1, shuffleQuestions: true, shuffleOptions: true,
      candidates: { create: ids.students.map((studentId) => ({ studentId })) },
      questions: { create: ids.questions.map((questionId, baseOrder) => ({ originalQuestionId: questionId, originalQuestionVersion: 1, content: `Câu ${baseOrder} về giám sát thi`, difficultySnapshot: 'MEDIUM', weight: 1, baseOrder, shuffleOptions: true, source: 'proctoring-test', options: { create: options } })) },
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
      await prisma.auditLog.deleteMany({ where: { entityId: ids.exam } });
      await prisma.exam.delete({ where: { id: ids.exam } });
    }
    await prisma.questionOption.deleteMany({ where: { questionId: { in: ids.questions } } });
    await prisma.question.deleteMany({ where: { id: { in: ids.questions } } });
    if (ids.subject) await prisma.subject.delete({ where: { id: ids.subject } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: [ids.lecturer!, ids.other!] } } });
    await prisma.user.deleteMany({ where: { id: { in: [ids.lecturer!, ids.other!, ...ids.students].filter(Boolean) } } });
    await prisma.$disconnect();
  });

  it('only accepts client event codes from the catalog', async () => {
    const check = async (type: string) => (await validate(plainToInstance(ProctorBatchDto, { events: [event(type)] }))).length;
    expect(await check('TAB_HIDDEN')).toBe(0);
    expect(await check('INPUT_IDLE')).toBe(0);
    expect(await check('IP_CHANGE')).toBeGreaterThan(0); // mã server, client không được tự gửi
    expect(await check('visibility_hidden')).toBeGreaterThan(0);
    expect((await validate(plainToInstance(ProctorBatchDto, { events: Array.from({ length: 51 }, () => event('COPY')) }))).length).toBeGreaterThan(0);
  });

  it('ba lần tải lại với các phiên cũ không làm tăng rủi ro lên cao', async () => {
    const studentId = ids.students[8];
    const view = await attempts.start(ids.exam!, studentId, meta('10.0.88.1'));
    const expiresAt = new Date(Date.now() + 3_600_000);
    const prior = new Date(Date.now() - 60_000);
    await prisma.session.createMany({ data: [
      { userId: studentId, tokenHash: randomUUID(), expiresAt, createdAt: prior, lastSeenAt: new Date() },
      { userId: studentId, tokenHash: randomUUID(), expiresAt, createdAt: prior, lastSeenAt: prior },
      { userId: studentId, tokenHash: randomUUID(), expiresAt, createdAt: prior, lastSeenAt: new Date(), revokedAt: new Date() },
    ] });
    for (let index = 0; index < 3; index++) {
      await service.ingest(view.attempt_id, studentId, [event('PAGE_RELOAD')], meta('10.0.88.1'));
    }
    expect(await types(view.attempt_id)).toEqual(['PAGE_RELOAD', 'PAGE_RELOAD', 'PAGE_RELOAD']);
    const report = await service.integrity(ids.exam!, lecturer());
    const item = report.items.find(({ attemptId }) => attemptId === view.attempt_id);
    expect(item?.riskLevel).toBe('LOW');
    expect(item?.flags.map(({ code }) => code)).not.toContain('CONCURRENT_LOGIN');
    await service.ingest(view.attempt_id, studentId, [event('MULTI_MONITOR'), event('MULTI_MONITOR')], meta('10.0.88.1'));
    await service.ingest(view.attempt_id, studentId, [event('MULTI_MONITOR')], meta('10.0.88.1'));
    const monitor = await prisma.proctoringEvent.findMany({ where: { attemptId: view.attempt_id, type: 'MULTI_MONITOR' } });
    expect(monitor).toMatchObject([{ severity: 'INFO' }]);
  });

  it('records start IP/UA, answer history, IP and device changes', async () => {
    const view = await attempts.start(ids.exam!, ids.students[0], meta('10.0.0.10'));
    expect(view.proctoring).toMatchObject({ level: 'BASIC', block_copy_paste: true, idle_threshold_sec: 45, leave_count: 0 });
    const stored = await prisma.attempt.findUniqueOrThrow({ where: { id: view.attempt_id } });
    expect(stored).toMatchObject({ startIp: '10.0.0.10', startUserAgent: CHROME });
    const q = view.questions[0];
    await service.heartbeat(view.attempt_id, ids.students[0], { clientInstanceId: 'tab-1' }, meta('10.0.0.10'));
    await attempts.save(view.attempt_id, q.attempt_question_id, ids.students[0], { selected_option_id: q.options[0].id, flagged: false, revision: 1 }, meta('10.0.0.10'), 'tab-1');
    await attempts.save(view.attempt_id, q.attempt_question_id, ids.students[0], { selected_option_id: q.options[1].id, flagged: false, revision: 2 }, meta('10.9.9.9', IPHONE), 'tab-1');
    await attempts.save(view.attempt_id, q.attempt_question_id, ids.students[0], { selected_option_id: q.options[2].id, flagged: false, revision: 3 }, meta('10.9.9.9', IPHONE), 'tab-1');
    const logs = await prisma.attemptAnswerLog.findMany({ where: { attemptId: view.attempt_id }, orderBy: { revision: 'asc' } });
    expect(logs.map((log) => [log.revision, log.selectedExamOptionId, log.ip])).toEqual([[1, q.options[0].id, '10.0.0.10'], [2, q.options[1].id, '10.9.9.9'], [3, q.options[2].id, '10.9.9.9']]);
    // Mỗi IP / họ thiết bị mới chỉ ghi một lần dù lưu nhiều lần.
    expect((await types(view.attempt_id)).sort()).toEqual(['IP_CHANGE', 'UA_CHANGE']);
    const server = await prisma.proctoringEvent.findFirstOrThrow({ where: { attemptId: view.attempt_id, type: 'UA_CHANGE' } });
    expect(server).toMatchObject({ source: 'server', severity: 'HIGH', ip: '10.9.9.9' });
  });

  it('stores client events with server severity, dedupes resends and enforces the cap', async () => {
    const view = await attempts.start(ids.exam!, ids.students[1], meta());
    const first = event('COPY', { length: 42 });
    const result = await service.ingest(view.attempt_id, ids.students[1], [first, first, event('TAB_VISIBLE', { awayMs: 4000 })], meta());
    expect(result).toMatchObject({ accepted: 2, leave_count: 0 });
    expect(await service.ingest(view.attempt_id, ids.students[1], [first], meta())).toMatchObject({ accepted: 0 });
    const copy = await prisma.proctoringEvent.findFirstOrThrow({ where: { attemptId: view.attempt_id, type: 'COPY' } });
    expect(copy).toMatchObject({ severity: 'HIGH', source: 'client', ip: '10.0.0.10' });
    // Đồng hồ máy lệch > 2 phút được ghi nhận một lần.
    await service.ingest(view.attempt_id, ids.students[1], [event('MOUSE_LEAVE', {}, new Date(Date.now() - 10 * 60_000))], meta());
    expect(await types(view.attempt_id)).toContain('CLOCK_SKEW');
    const previous = process.env.EVENT_CAP_PER_ATTEMPT;
    process.env.EVENT_CAP_PER_ATTEMPT = '5';
    try {
      const results = await Promise.allSettled(Array.from({ length: 10 }, () => service.ingest(view.attempt_id, ids.students[1], [event('CONTEXT_MENU')], meta())));
      expect(await prisma.proctoringEvent.count({ where: { attemptId: view.attempt_id, source: 'client' } })).toBe(5);
      for (const r of results) if (r.status === 'rejected') expect(r.reason).toBeInstanceOf(BadRequestException);
    } finally {
      if (previous === undefined) delete process.env.EVENT_CAP_PER_ATTEMPT; else process.env.EVENT_CAP_PER_ATTEMPT = previous;
    }
    await expect(service.ingest(view.attempt_id, ids.students[2], [event('COPY')], meta())).rejects.toBeInstanceOf(NotFoundException);
  });

  it('auto-submits on the server once the leave limit is exceeded and ignores later events', async () => {
    await setPolicy({ maxTabSwitches: 2, autoSubmitOnLimit: true });
    try {
      const view = await attempts.start(ids.exam!, ids.students[2], meta());
      expect((await service.ingest(view.attempt_id, ids.students[2], [event('TAB_HIDDEN'), event('WINDOW_BLUR')], meta()))).toMatchObject({ leave_count: 2, auto_submitted: false });
      const third = await service.ingest(view.attempt_id, ids.students[2], [event('TAB_HIDDEN')], meta());
      expect(third).toMatchObject({ leave_count: 3, auto_submitted: true });
      expect((await prisma.attempt.findUniqueOrThrow({ where: { id: view.attempt_id } })).status).toBe('AUTO_SUBMITTED');
      expect(await types(view.attempt_id)).toEqual(expect.arrayContaining(['LEAVE_LIMIT_EXCEEDED', 'AUTO_SUBMIT_LIMIT']));
      expect(await service.ingest(view.attempt_id, ids.students[2], [event('COPY')], meta())).toMatchObject({ accepted: 0, ignored: 1 });
    } finally {
      await setPolicy({ maxTabSwitches: null, autoSubmitOnLimit: false });
    }
  });

  it('single device: a second tab takes over, the old tab is locked out of saving', async () => {
    const view = await attempts.start(ids.exam!, ids.students[3], meta());
    const q = view.questions[0];
    await attempts.view(view.attempt_id, ids.students[3], { ...meta(), tabId: 'tab-A' });
    await attempts.view(view.attempt_id, ids.students[3], { ...meta(), tabId: 'tab-B' });
    expect(await service.heartbeat(view.attempt_id, ids.students[3], { clientInstanceId: 'tab-B' }, meta())).toMatchObject({ superseded: false });
    expect(await service.heartbeat(view.attempt_id, ids.students[3], { clientInstanceId: 'tab-A' }, meta())).toMatchObject({ superseded: true });
    await expect(attempts.save(view.attempt_id, q.attempt_question_id, ids.students[3], { selected_option_id: q.options[0].id, flagged: false, revision: 1 }, meta(), 'tab-A')).rejects.toBeInstanceOf(ConflictException);
    // Bỏ header x-exam-client cũng bị chặn khi đã có tab đang làm.
    await expect(attempts.save(view.attempt_id, q.attempt_question_id, ids.students[3], { selected_option_id: q.options[0].id, flagged: false, revision: 1 }, meta())).rejects.toBeInstanceOf(ConflictException);
    await expect(attempts.save(view.attempt_id, q.attempt_question_id, ids.students[3], { selected_option_id: q.options[0].id, flagged: false, revision: 1 }, meta(), 'tab-B')).resolves.toMatchObject({ revision: 1 });
    expect(await types(view.attempt_id)).toContain('CONCURRENT_CLIENT');
  });

  it('records heartbeat gaps, resumed sessions and saves without telemetry', async () => {
    const view = await attempts.start(ids.exam!, ids.students[4], meta());
    await attempts.view(view.attempt_id, ids.students[4], { ...meta(), tabId: 'h-1' });
    await prisma.attempt.update({ where: { id: view.attempt_id }, data: { lastHeartbeatAt: new Date(Date.now() - 5 * 60_000) } });
    const q = view.questions[0];
    await attempts.save(view.attempt_id, q.attempt_question_id, ids.students[4], { selected_option_id: q.options[0].id, flagged: false, revision: 1 }, meta(), 'h-1');
    await service.heartbeat(view.attempt_id, ids.students[4], { clientInstanceId: 'h-1' }, meta());
    await prisma.attempt.update({ where: { id: view.attempt_id }, data: { lastHeartbeatAt: new Date(Date.now() - 5 * 60_000) } });
    await attempts.view(view.attempt_id, ids.students[4], { ...meta(), tabId: 'h-2' });
    expect(await types(view.attempt_id)).toEqual(expect.arrayContaining(['NO_TELEMETRY', 'HEARTBEAT_GAP', 'RESUMED_SESSION']));
  });

  it('blocks starting outside the allowed network and records out-of-range requests', async () => {
    await setPolicy({ allowedCidrs: ['192.168.50.0/24'] });
    try {
      await expect(attempts.start(ids.exam!, ids.students[5], meta('10.1.1.1'))).rejects.toBeInstanceOf(ForbiddenException);
      const view = await attempts.start(ids.exam!, ids.students[5], meta('192.168.50.7'));
      const q = view.questions[0];
      await attempts.save(view.attempt_id, q.attempt_question_id, ids.students[5], { selected_option_id: q.options[0].id, flagged: false, revision: 1 }, meta('172.16.0.1'));
      expect(await types(view.attempt_id)).toContain('IP_OUTSIDE_ALLOWLIST');
      await expect(attempts.start(ids.exam!, ids.students[5], meta('172.16.0.1'))).rejects.toBeInstanceOf(ForbiddenException); // tiếp tục bài cũng bị chặn
    } finally {
      await setPolicy({ allowedCidrs: [] });
    }
  });

  it('OFF level stores no client telemetry', async () => {
    await setPolicy({ proctoringLevel: 'OFF' });
    try {
      const view = await attempts.start(ids.exam!, ids.students[6], meta());
      expect(view.proctoring.level).toBe('OFF');
      expect(await service.ingest(view.attempt_id, ids.students[6], [event('COPY')], meta())).toMatchObject({ accepted: 0 });
      expect(await types(view.attempt_id)).toEqual([]);
    } finally {
      await setPolicy({ proctoringLevel: 'BASIC' });
    }
  });

  it('policy: owner/admin only, validates CIDR, 0 = unlimited, audited', async () => {
    await expect(service.policy(ids.exam!, { id: ids.other!, role: 'LECTURER' } as AuthUser)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.updatePolicy(ids.exam!, lecturer(), { allowedCidrs: ['300.1.1.1/8'] })).rejects.toBeInstanceOf(BadRequestException);
    expect(await service.updatePolicy(ids.exam!, lecturer(), { maxTabSwitches: 5, allowedCidrs: ['10.0.0.0/8'] })).toMatchObject({ maxTabSwitches: 5, allowedCidrs: ['10.0.0.0/8'], editable: true });
    expect(await service.updatePolicy(ids.exam!, lecturer(), { maxTabSwitches: 0, allowedCidrs: [] })).toMatchObject({ maxTabSwitches: null, allowedCidrs: [] });
    expect(await prisma.auditLog.count({ where: { entityId: ids.exam!, action: 'Cập nhật cấu hình giám sát' } })).toBe(2);
  });

  it('integrity report ranks risky attempts, timeline merges events and answers, review is audited', async () => {
    const view = await attempts.start(ids.exam!, ids.students[7], meta('10.0.0.77'));
    await service.heartbeat(view.attempt_id, ids.students[7], { clientInstanceId: 'r-1' }, meta('10.0.0.77'));
    await service.ingest(view.attempt_id, ids.students[7], [event('COPY'), event('DEVTOOLS_KEY'), event('TAB_HIDDEN'), event('INPUT_IDLE', { idleMs: 80_000 })], meta('10.0.0.77'));
    for (const [index, q] of view.questions.entries()) await attempts.save(view.attempt_id, q.attempt_question_id, ids.students[7], { selected_option_id: q.options[index % 2].id, flagged: false, revision: 1 }, meta('10.0.0.77'), 'r-1');
    await attempts.submit(view.attempt_id, ids.students[7]);

    const report = await service.integrity(ids.exam!, lecturer());
    expect(report.items[0].attemptId).toBe(view.attempt_id);
    expect(report.items[0].riskLevel).not.toBe('LOW');
    expect(report.items[0].flags.map((f) => f.code)).toEqual(expect.arrayContaining(['COPY', 'DEVTOOLS_KEY', 'TAB_HIDDEN', 'INPUT_IDLE', 'ANSWER_BURST']));
    expect(report.summary.attempts).toBe(9);
    await expect(service.integrity(ids.exam!, { id: ids.other!, role: 'LECTURER' } as AuthUser)).rejects.toBeInstanceOf(NotFoundException);

    const timeline = await service.timeline(ids.exam!, view.attempt_id, lecturer());
    expect(timeline.entries.filter((e) => e.kind === 'answer')).toHaveLength(QUESTIONS);
    expect(timeline.entries.some((e) => e.kind === 'event' && e.type === 'COPY')).toBe(true);
    expect(timeline.startIp).toBe('10.0.0.77');

    const reviewed = await service.review(ids.exam!, view.attempt_id, lecturer(), { status: 'CONFIRMED', note: 'Sao chép đề' });
    expect(reviewed).toMatchObject({ status: 'CONFIRMED', note: 'Sao chép đề' });
    expect(await prisma.auditLog.count({ where: { entityId: view.attempt_id, action: 'Xác nhận vi phạm quy chế thi' } })).toBe(1);
    expect((await service.integrity(ids.exam!, lecturer())).summary.confirmed).toBe(1);

    const other = report.items.find((item) => item.attemptId !== view.attempt_id)!;
    const pair = await service.comparePair(ids.exam!, view.attempt_id, other.attemptId, lecturer());
    expect(pair.rows).toHaveLength(QUESTIONS);
    await prisma.auditLog.deleteMany({ where: { entityId: view.attempt_id } });
  });
});
