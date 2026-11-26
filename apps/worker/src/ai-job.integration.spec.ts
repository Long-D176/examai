import { PrismaClient } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { completion, isDistractorCheck, isSelfCheck, NOT_SUPPORTED, startFakeOpenAi, type FakeResponder } from './fake-openai';
import { createWorker } from './worker';

/**
 * Chạy worker thật trên PostgreSQL (database *_test) với một server HTTP giả đóng vai
 * endpoint tương thích OpenAI. Không cần model.
 */
const prisma = new PrismaClient();
const suffix = `${Date.now()}`;
const ids: Record<string, string> = {};
const logs: Record<string, unknown>[] = [];
let closeServer: (() => Promise<void>) | undefined;

const GOOD = (n: number) => ({
  question: `Câu hỏi số ${n} về TLS?`,
  options: [`ServerHello ${n}`, `ClientHello ${n}`, `Finished ${n}`, `Certificate ${n}`],
  answer: 'B',
  explanation: `Tài liệu nêu ClientHello ${n} là thông điệp đầu tiên.`,
});
const CHECK = (answer: string) => completion(JSON.stringify({ answer, evidence: 'Giao thức TLS bắt đầu bằng thông điệp ClientHello.' }));

function okResponder(): FakeResponder {
  let n = 0;
  return (body) => (isDistractorCheck(body) ? { body: NOT_SUPPORTED } : isSelfCheck(body) ? { body: CHECK('B') } : { body: completion(JSON.stringify(GOOD(++n)), 7) });
}

async function server(responder: FakeResponder) {
  const s = await startFakeOpenAi(responder);
  closeServer = s.close;
  return s;
}

function workerFor(baseUrl: string, extra: Record<string, string> = {}) {
  return createWorker({
    prisma,
    env: { AI_DISTRACTOR_CHECK: 'separate', AI_PROVIDER: 'openai_compatible', AI_BASE_URL: baseUrl, AI_MODEL: 'fake-model', AI_REQUEST_TIMEOUT_MS: '3000', AI_MAX_ATTEMPTS_PER_QUESTION: '2', AI_JOB_LEASE_SECONDS: '15', ...extra },
    log: (event) => logs.push(event),
  });
}

async function createJob(count: number, opts: { provider?: string; withDocument?: boolean } = {}) {
  return prisma.aiGenerationJob.create({
    data: {
      ownerId: ids.lecturer,
      provider: opts.provider ?? 'openai_compatible',
      model: opts.provider === 'mock' ? null : 'fake-model',
      requestedSubjectId: ids.subject,
      requestedDifficulty: 'MEDIUM',
      requestedCount: count,
      documents: opts.withDocument === false ? undefined : { create: [{ documentId: ids.document }] },
    },
  });
}

describe('AI worker with an OpenAI-compatible provider', () => {
  it('khi máy chủ tắt AI, job mock tồn đọng cũng FAILED và không sinh ứng viên', async () => {
    const job = await createJob(1, { provider: 'mock', withDocument: false });
    await workerFor('http://127.0.0.1:9', { AI_PROVIDER: 'disabled' }).aiTick(job.id);
    expect(await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: 'FAILED', errorCode: 'AI_DISABLED' });
    expect(await prisma.aiGeneratedCandidate.count({ where: { jobId: job.id } })).toBe(0);
  });
  beforeAll(async () => {
    const databaseName = new URL(process.env.DATABASE_URL ?? '').pathname;
    if (!databaseName.endsWith('_test')) throw new Error('Worker integration tests require a database ending in _test');
    const lecturer = await prisma.user.create({ data: { email: `ai-lecturer-${suffix}@test.local`, displayName: 'GV AI', passwordHash: 'test', role: 'LECTURER' } });
    const student = await prisma.user.create({ data: { email: `ai-student-${suffix}@test.local`, displayName: 'SV AI', passwordHash: 'test', role: 'STUDENT' } });
    const subject = await prisma.subject.create({ data: { code: `AI-${suffix}`, name: 'Mạng máy tính' } });
    const document = await prisma.knowledgeDocument.create({
      data: { ownerId: lecturer.id, sourceName: 'tls.pdf', contentHash: `hash-${suffix}`, storagePath: '/dev/null', status: 'READY' },
    });
    await prisma.knowledgeChunk.createMany({
      data: Array.from({ length: 12 }, (_, i) => ({
        documentId: document.id,
        page: Math.floor(i / 3) + 1,
        ordinal: i % 3,
        text: `Trang ${Math.floor(i / 3) + 1} đoạn ${i % 3}. Giao thức TLS bắt đầu bằng thông điệp ClientHello. ` + 'Nội dung bổ sung. '.repeat(30),
      })),
    });
    Object.assign(ids, { lecturer: lecturer.id, student: student.id, subject: subject.id, document: document.id });
  });

  afterEach(async () => {
    await closeServer?.();
    closeServer = undefined;
  });

  afterAll(() => prisma.$disconnect());

  it('runs a job end to end: per-question context, sources, tokens, tracing', async () => {
    const s = await server(okResponder());
    const job = await createJob(4);
    await workerFor(s.baseUrl).aiTick(job.id);
    const done = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id }, include: { candidates: { orderBy: { slot: 'asc' } } } });
    expect(done).toMatchObject({ status: 'SUCCEEDED', errorCode: null, leaseUntil: null, attemptCount: 1, promptTokens: 92, completionTokens: 92 });
    expect(done.stats).toMatchObject({ requested: 4, valid: 4, stored: 4, missing: 0, usedSchema: true });
    expect(done.candidates.map((c) => c.slot)).toEqual([0, 1, 2, 3]);
    const pages = done.candidates.map((c) => (c.payload as { sources: { page: number }[] }).sources[0].page);
    expect(new Set(pages).size).toBeGreaterThan(1); // trải nhiều phần của tài liệu
    for (const c of done.candidates) {
      const payload = c.payload as { options: string[]; answer: number; context: string; sources: { documentId: string; sourceName: string }[] };
      expect(c.validationErrors).toBeNull();
      expect(payload.options[payload.answer]).toMatch(/^ClientHello/); // đáp án đúng vẫn đúng sau khi xáo
      expect(payload.sources[0]).toMatchObject({ documentId: ids.document, sourceName: 'tls.pdf' });
      expect(payload.context).toContain('ClientHello');
      expect(c.generationMeta).toMatchObject({ provider: 'openai_compatible', model: 'fake-model', attempts: 1, selfCheck: { agrees: true } });
    }
    // Mỗi câu nhận một context riêng, không phải 8 chunk đầu nối lại.
    const contexts = s.requests.filter((r) => !isSelfCheck(r) && !isDistractorCheck(r)).map((r) => (r.messages as { content: string }[])[1].content);
    expect(new Set(contexts).size).toBe(4);
    expect(contexts[0]).toContain('Môn học: Mạng máy tính');
  });

  it('marks a partial result when some questions fail self-check, and keeps failed ones visible', async () => {
    let n = 0;
    const s = await server((body) => {
      if (isDistractorCheck(body)) return { body: NOT_SUPPORTED };
      if (isSelfCheck(body)) return { body: CHECK(n <= 2 ? 'B' : 'C') };
      n++;
      return { body: completion(JSON.stringify(GOOD(n))) };
    });
    const job = await createJob(3);
    await workerFor(s.baseUrl).aiTick(job.id);
    const done = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id }, include: { candidates: { orderBy: { slot: 'asc' } } } });
    expect(done).toMatchObject({ status: 'SUCCEEDED', errorCode: 'PARTIAL_RESULT' });
    expect((await prisma.notification.findFirstOrThrow({ where: { dedupeKey: `ai:${job.id}:1` } })).body).toContain('một phần');
    expect(done.candidates.map((c) => c.validationErrors)).toEqual([null, null, ['self_check_mismatch:C']]);
  });

  it('fails with NO_VALID_CANDIDATES when every question fails self-check', async () => {
    const s = await server((body) => (isSelfCheck(body) ? { body: CHECK('A') } : { body: completion(JSON.stringify(GOOD(Math.random()))) }));
    const job = await createJob(2);
    await workerFor(s.baseUrl).aiTick(job.id);
    const done = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id }, include: { candidates: true } });
    expect(done).toMatchObject({ status: 'FAILED', errorCode: 'NO_VALID_CANDIDATES' });
    expect(done.candidates).toHaveLength(2);
  });

  it('fails with PROVIDER_INVALID_OUTPUT when the endpoint returns garbage', async () => {
    const s = await server(() => ({ body: completion('<think>…</think> xin lỗi, không có JSON') }));
    const job = await createJob(2);
    await workerFor(s.baseUrl).aiTick(job.id);
    const done = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id }, include: { candidates: true } });
    expect(done).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_INVALID_OUTPUT', candidates: [] });
    expect(s.requests).toHaveLength(4); // 2 câu × 2 lần thử
  });

  it('fails with PROVIDER_TIMEOUT on a hanging endpoint while overdue attempts are still graded', async () => {
    const s = await server(() => 'hang');
    const exam = await prisma.exam.create({ data: { creatorId: ids.lecturer, subjectId: ids.subject, title: `Đề AI ${suffix}`, opensAt: new Date(Date.now() - 7_200_000), closesAt: new Date(Date.now() + 7_200_000), durationSeconds: 600 } });
    const attempt = await prisma.attempt.create({ data: { examId: exam.id, studentId: ids.student, deadlineAt: new Date(Date.now() - 1000) } });
    const job = await createJob(1);
    const worker = workerFor(s.baseUrl, { AI_REQUEST_TIMEOUT_MS: '2500' });
    const ai = worker.aiTick(job.id);
    const gradeStarted = Date.now();
    await worker.gradeTick();
    expect(Date.now() - gradeStarted).toBeLessThan(2000); // không bị job AI chặn
    expect((await prisma.attempt.findUniqueOrThrow({ where: { id: attempt.id } })).status).toBe('AUTO_SUBMITTED');
    await worker.gradeTick();
    expect(await prisma.notification.count({ where: { userId: ids.student, dedupeKey: `attempt:${attempt.id}` } })).toBe(1);
    await ai;
    expect(await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_TIMEOUT', leaseUntil: null });
  });

  it('fails with PROVIDER_UNREACHABLE when the endpoint is down', async () => {
    const job = await createJob(1);
    await workerFor('http://127.0.0.1:9/v1').aiTick(job.id);
    expect(await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: 'FAILED', errorCode: 'PROVIDER_UNREACHABLE' });
  });

  it('refuses a job without documents and a remote endpoint without calling it', async () => {
    const s = await server(okResponder());
    const noDocs = await createJob(1, { withDocument: false });
    await workerFor(s.baseUrl).aiTick(noDocs.id);
    expect(await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: noDocs.id } })).toMatchObject({ status: 'FAILED', errorCode: 'AI_DOCUMENT_REQUIRED' });
    const remote = await createJob(1);
    await workerFor('https://api.example.com/v1').aiTick(remote.id);
    expect(await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: remote.id } })).toMatchObject({ status: 'FAILED', errorCode: 'REMOTE_ENDPOINT_NOT_ALLOWED' });
    expect(s.requests).toHaveLength(0);
  });

  it('resumes a job abandoned by a dead worker without duplicating candidates', async () => {
    const s = await server(okResponder());
    const job = await createJob(3);
    // Worker trước đã nhận job, lưu câu ở slot 1 rồi chết: lease hết hạn, job vẫn RUNNING.
    await prisma.aiGenerationJob.update({ where: { id: job.id }, data: { status: 'RUNNING', attemptCount: 1, leaseUntil: new Date(Date.now() - 1000) } });
    await prisma.aiGeneratedCandidate.create({ data: { jobId: job.id, slot: 1, payload: { question: 'Câu từ lượt trước?', options: ['a', 'b', 'c', 'd'], answer: 0, explanation: 'e' } } });
    await workerFor(s.baseUrl).aiTick(job.id);
    const done = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id }, include: { candidates: { orderBy: { slot: 'asc' } } } });
    expect(done).toMatchObject({ status: 'SUCCEEDED', attemptCount: 2 });
    expect(done.candidates.map((c) => c.slot)).toEqual([0, 1, 2]);
    expect((done.candidates[1].payload as { question: string }).question).toBe('Câu từ lượt trước?');
    expect(s.requests.filter((r) => !isSelfCheck(r) && !isDistractorCheck(r))).toHaveLength(2);
    expect(done.stats).toMatchObject({ resumedSlots: 1 });
  });

  it('does not reclaim a job whose lease is still valid, and gives up after 3 attempts', async () => {
    const s = await server(okResponder());
    const leased = await createJob(1);
    await prisma.aiGenerationJob.update({ where: { id: leased.id }, data: { status: 'RUNNING', attemptCount: 1, leaseUntil: new Date(Date.now() + 60_000) } });
    const worker = workerFor(s.baseUrl);
    expect(await worker.claimAiJob(leased.id)).toBeUndefined();
    const exhausted = await createJob(1);
    await prisma.aiGenerationJob.update({ where: { id: exhausted.id }, data: { status: 'RUNNING', attemptCount: 3, leaseUntil: new Date(Date.now() - 1000) } });
    expect(await worker.claimAiJob(exhausted.id)).toBeUndefined();
    await worker.gradeTick();
    expect(await prisma.notification.count({ where: { dedupeKey: `ai:${exhausted.id}:3` } })).toBe(1);
    await worker.gradeTick();
    expect(await prisma.notification.count({ where: { dedupeKey: `ai:${exhausted.id}:3` } })).toBe(1);
    expect(await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: exhausted.id } })).toMatchObject({ status: 'FAILED', errorCode: 'LEASE_EXPIRED_RETRIES_EXHAUSTED' });
  });

  it('returns the job to the queue on shutdown and keeps finished slots', async () => {
    let gen = 0;
    const s = await server((body) => {
      if (isDistractorCheck(body)) return { body: NOT_SUPPORTED };
      if (isSelfCheck(body)) return { body: CHECK('B') };
      gen++;
      return gen === 1 ? { body: completion(JSON.stringify(GOOD(1))) } : 'hang';
    });
    const job = await createJob(3);
    const worker = workerFor(s.baseUrl, { AI_REQUEST_TIMEOUT_MS: '30000' });
    const running = worker.aiTick(job.id);
    for (let i = 0; i < 50 && gen < 2; i++) await new Promise((r) => setTimeout(r, 100));
    await worker.shutdown(5000);
    await running;
    const after = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id }, include: { candidates: true } });
    expect(after).toMatchObject({ status: 'PENDING', leaseUntil: null });
    expect(await prisma.notification.count({ where: { dedupeKey: { startsWith: `ai:${job.id}:` } } })).toBe(0);
    expect(after.candidates.map((c) => c.slot)).toEqual([0]);
  });

  it('fails a job released on shutdown after its last allowed attempt instead of leaving it stuck', async () => {
    const s = await server(okResponder());
    const job = await createJob(1);
    await prisma.aiGenerationJob.update({ where: { id: job.id }, data: { status: 'PENDING', attemptCount: 3, leaseUntil: null } });
    const worker = workerFor(s.baseUrl);
    expect(await worker.claimAiJob(job.id)).toBeUndefined();
    await worker.gradeTick();
    expect(await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: 'FAILED', errorCode: 'SHUTDOWN_RETRIES_EXHAUSTED' });
    expect(await prisma.notification.count({ where: { dedupeKey: `ai:${job.id}:3` } })).toBe(1);
  });

  it('a worker that lost its lease writes no candidate for the job', async () => {
    let jobId = '';
    let takeover: Promise<unknown> | undefined;
    const s = await server((body) => {
      if (isDistractorCheck(body)) return { body: NOT_SUPPORTED };
      if (isSelfCheck(body)) return { body: CHECK('B') };
      // Worker khác nhận lại job ngay khi worker này đang sinh câu đầu tiên.
      // .then() để truy vấn chạy ngay: PrismaPromise chỉ thực thi khi được await/then.
      takeover ??= prisma.aiGenerationJob.update({ where: { id: jobId }, data: { attemptCount: { increment: 1 }, leaseUntil: new Date(Date.now() + 60_000) } }).then((job) => job);
      return { body: completion(JSON.stringify(GOOD(1))), delayMs: 300 };
    });
    const job = await createJob(2);
    jobId = job.id;
    const worker = workerFor(s.baseUrl);
    await worker.aiTick(job.id);
    await takeover;
    const after = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id }, include: { candidates: true } });
    expect(after.candidates).toHaveLength(0);
    expect(after).toMatchObject({ status: 'RUNNING', attemptCount: 2 });
    expect(await prisma.notification.count({ where: { dedupeKey: { startsWith: `ai:${job.id}:` } } })).toBe(0);
  });

  it('the fenced write refuses a stale token even after the earlier ownership check passed', async () => {
    const s = await server(okResponder());
    const job = await createJob(1);
    const worker = workerFor(s.baseUrl);
    const claimed = (await worker.claimAiJob(job.id))!;
    const row = { jobId: job.id, slot: 0, payload: { question: 'q' } };
    // Worker khác nhận lại job: token cũ không còn hiệu lực.
    await prisma.aiGenerationJob.update({ where: { id: job.id }, data: { attemptCount: { increment: 1 }, leaseUntil: new Date(Date.now() + 60_000) } });
    expect(await worker.writeCandidateIfOwner(job.id, claimed.token, [row])).toBeNull();
    expect(await prisma.aiGeneratedCandidate.count({ where: { jobId: job.id } })).toBe(0);
    expect(await worker.writeCandidateIfOwner(job.id, claimed.token + 1, [row])).toEqual({ count: 1 });
  });

  it('keeps the mock provider behaviour unchanged', async () => {
    const job = await createJob(2, { provider: 'mock' });
    await createWorker({ prisma, env: {}, log: () => undefined }).aiTick(job.id);
    const done = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id }, include: { candidates: { orderBy: { slot: 'asc' } } } });
    expect(done.status).toBe('SUCCEEDED');
    expect((await prisma.notification.findFirstOrThrow({ where: { dedupeKey: `ai:${job.id}:1` } })).body).toContain('mock');
    expect(done.candidates.map((c) => (c.payload as { question: string }).question)).toEqual(['Câu hỏi AI mô phỏng số 1?', 'Câu hỏi AI mô phỏng số 2?']);
    const failing = await createJob(1, { provider: 'mock' });
    await createWorker({ prisma, env: { MOCK_AI_MODE: 'malformed' }, log: () => undefined }).aiTick(failing.id);
    expect(await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: failing.id } })).toMatchObject({ status: 'FAILED', errorCode: 'VALIDATION_FAILED' });
  });

  it('runs batched parallel slots, resumes only missing slots and saves soft bank similarity', async () => {
    const q = GOOD(1);
    const bank = await prisma.question.create({ data: { ownerId: ids.lecturer, subjectId: ids.subject, content: q.question, source: 'test', status: 'PENDING', options: { create: q.options.map((content, position) => ({ content, position, isCorrect: position === 1 })) } } });
    try {
      let n = 0;
      const s = await server(body => ({ body: isDistractorCheck(body) ? completion(JSON.stringify(['A', 'C', 'D'].map(letter => ({ letter, supported: false, quote: '' }))), 2) : isSelfCheck(body) ? CHECK('B') : completion(JSON.stringify(GOOD(++n)), 7) }));
      const job = await createJob(4);
      await prisma.aiGeneratedCandidate.create({ data: { jobId: job.id, slot: 2, payload: { question: 'Câu từ lượt trước?', options: ['x', 'y', 'z', 'w'], answer: 0 } } });
      const worker = workerFor(s.baseUrl, { AI_DISTRACTOR_CHECK: 'batched', AI_SLOT_CONCURRENCY: '3' });
      await worker.aiTick(job.id);
      const done = await prisma.aiGenerationJob.findUniqueOrThrow({ where: { id: job.id }, include: { candidates: true } });
      expect(done.status).toBe('SUCCEEDED');
      expect((await prisma.notification.findFirstOrThrow({ where: { dedupeKey: `ai:${job.id}:1` } })).body).not.toContain('mock');
      expect(done.candidates.map(c => c.slot).sort()).toEqual([0, 1, 2, 3]);
      expect(done.stats).toMatchObject({ resumedSlots: 1, stored: 4, modelCalls: 9 });
      expect(s.requests).toHaveLength(9);
      const duplicate = done.candidates.find(c => (c.payload as { question: string }).question === q.question)!;
      expect(duplicate.validationErrors).toBeNull();
      expect(duplicate.generationMeta).toMatchObject({ similar: [expect.objectContaining({ questionId: bank.id, level: 'NEAR_DUPLICATE' })], warnings: ['near_duplicate_in_bank'] });
    } finally { await prisma.question.delete({ where: { id: bank.id } }); }
  });

  it('never logs document text, questions or answers', () => {
    const text = JSON.stringify(logs);
    expect(text).not.toContain('ClientHello');
    expect(text).not.toContain('Câu hỏi số');
  });
});
