import { isExpired, overdueAttemptWhere } from '@examai/contracts/exam-freeze';
import { notifyAiFinished, notifyAttemptRecorded } from './notices';
import { createSimilarityIndex, similarityLevel, similarityMinScore } from './similarity';
import { runSlots, slotConcurrency } from './slot-pool';
import { AttemptStatus, Prisma, PrismaClient } from '@prisma/client';
import { mockCandidates, validateCandidate } from './ai';
import { selectContextWindows, type SourceChunk } from './chunks';
import { generateForWindow, shuffleOptions } from './generate';
import { createProvider, ProviderError, readProviderConfig, type ChatProvider, type ProviderConfig } from './provider';

type LockedAttempt = { id: string; status: AttemptStatus };
export type Logger = (event: Record<string, unknown>) => void;

export type WorkerOptions = {
  prisma: PrismaClient;
  env?: NodeJS.ProcessEnv;
  log?: Logger;
  /** cho test: thay provider thật bằng provider giả */
  providerFactory?: (config: ProviderConfig, jobModel?: string | null) => ChatProvider;
};

const MAX_JOB_ATTEMPTS = 3;

export function createWorker({ prisma, env = process.env, log = (e) => console.info(JSON.stringify(e)), providerFactory = createProvider }: WorkerOptions) {
  const leaseSeconds = Math.max(15, Number(env.AI_JOB_LEASE_SECONDS ?? 120));
  const maxAttemptsPerQuestion = Math.max(1, Math.min(5, Number(env.AI_MAX_ATTEMPTS_PER_QUESTION ?? 3)));
  const shutdownController = new AbortController();
  let grading = false;
  let generating: Promise<void> | undefined;

  async function finalizeOverdue() {
    const ids = await prisma.attempt.findMany({ where: overdueAttemptWhere(new Date()), select: { id: true }, take: 20 });
    for (const { id } of ids) {
      await prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<LockedAttempt[]>`SELECT "id", "status" FROM "Attempt" WHERE "id" = ${id}::uuid FOR UPDATE`;
        if (!rows[0] || rows[0].status !== 'IN_PROGRESS') return;
        const current = await tx.attempt.findUniqueOrThrow({ where: { id }, include: { exam: { select: { frozenAt: true } } } });
        const [clock] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
        if (!isExpired(current.deadlineAt, current.exam, clock.now)) return;
        const questions = await tx.attemptQuestion.findMany({ where: { attemptId: id }, include: { examQuestion: true, answer: { include: { selectedExamOption: true } } } });
        let correctCount = 0; let earned = new Prisma.Decimal(0); let total = new Prisma.Decimal(0);
        for (const item of questions) {
          total = total.add(item.examQuestion.weight);
          const correct = Boolean(item.answer?.selectedExamOption?.isCorrect);
          const itemEarned = correct ? item.examQuestion.weight : new Prisma.Decimal(0);
          if (correct) { correctCount++; earned = earned.add(itemEarned); }
          await tx.attemptQuestion.update({ where: { id: item.id }, data: { earnedWeight: itemEarned } });
        }
        const score = total.isZero() ? new Prisma.Decimal(0) : earned.div(total).mul(10).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
        const recorded = await tx.attempt.update({ where: { id }, data: { status: 'AUTO_SUBMITTED', submittedAt: new Date(), correctCount, rawEarnedWeight: earned, totalWeight: total, score } });
        const exam = await tx.exam.findUniqueOrThrow({ where: { id: recorded.examId }, select: { title: true } });
        await notifyAttemptRecorded(tx, { ...recorded, submittedAt: recorded.submittedAt! }, exam.title);
      });
    }
    return ids.length;
  }

  /** Job RUNNING có lease hết hạn mà đã dùng hết lượt nhận: đánh FAILED thay vì treo mãi. */
  async function failAbandonedJobs() {
    return prisma.$transaction(async tx => {
      const jobs = await tx.aiGenerationJob.findMany({ where: { attemptCount: { gte: MAX_JOB_ATTEMPTS }, OR: [{ status: 'RUNNING', leaseUntil: { lt: new Date() } }, { status: 'PENDING', leaseUntil: null }] }, select: { id: true, status: true, attemptCount: true } });
      let count = 0;
      for (const job of jobs) {
        const result = await tx.aiGenerationJob.updateMany({ where: { id: job.id, status: job.status, attemptCount: job.attemptCount, ...(job.status === 'RUNNING' ? { leaseUntil: { lt: new Date() } } : { leaseUntil: null }) }, data: { status: 'FAILED', leaseUntil: null, errorCode: job.status === 'RUNNING' ? 'LEASE_EXPIRED_RETRIES_EXHAUSTED' : 'SHUTDOWN_RETRIES_EXHAUSTED' } });
        if (result.count) { await notifyAiFinished(tx, job.id); count++; }
      }
      return count;
    });
  }

  /**
   * Nhận một job PENDING, hoặc RUNNING mà lease đã hết (worker trước chết giữa chừng).
   * attemptCount sau khi tăng là "fencing token": mọi ghi sau đó kiểm tra token này.
   */
  async function claimAiJob(onlyJobId?: string): Promise<{ id: string; token: number } | undefined> {
    const rows = await prisma.$queryRaw<{ id: string; attemptCount: number }[]>`
      WITH candidate AS (
        SELECT "id" FROM "AiGenerationJob"
        WHERE ("status" = 'PENDING'::"JobStatus" OR ("status" = 'RUNNING'::"JobStatus" AND "leaseUntil" < NOW()))
          AND (${onlyJobId ?? null}::uuid IS NULL OR "id" = ${onlyJobId ?? null}::uuid)
          AND ("leaseUntil" IS NULL OR "leaseUntil" < NOW()) AND "attemptCount" < ${MAX_JOB_ATTEMPTS}
        ORDER BY "createdAt" ASC FOR UPDATE SKIP LOCKED LIMIT 1
      )
      UPDATE "AiGenerationJob" job SET "status" = 'RUNNING'::"JobStatus", "leaseUntil" = NOW() + make_interval(secs => ${leaseSeconds}), "attemptCount" = "attemptCount" + 1
      FROM candidate WHERE job."id" = candidate."id" RETURNING job."id", job."attemptCount"`;
    return rows[0] ? { id: rows[0].id, token: rows[0].attemptCount } : undefined;
  }

  async function finish(id: string, token: number, data: Prisma.AiGenerationJobUpdateManyMutationInput) {
    await prisma.$transaction(async tx => {
      const result = await tx.aiGenerationJob.updateMany({ where: { id, attemptCount: token, status: 'RUNNING' }, data: { ...data, leaseUntil: null } });
      if (result.count) await notifyAiFinished(tx, id);
      else log({ event: 'ai_job_lease_lost', jobId: id });
    });
  }

  /**
   * Fencing: khoá dòng job và kiểm token trong cùng giao dịch với lệnh ghi, để worker đã mất lease
   * (job bị worker khác nhận lại sau lần kiểm token gần nhất) không chiếm slot của worker mới.
   * Trả null khi token không còn hiệu lực.
   */
  async function writeCandidateIfOwner(id: string, token: number, data: Prisma.AiGeneratedCandidateCreateManyInput[]) {
    return prisma.$transaction(async (tx) => {
      const owner = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "AiGenerationJob" WHERE "id" = ${id}::uuid AND "attemptCount" = ${token} AND "status" = 'RUNNING'::"JobStatus" FOR UPDATE`;
      if (!owner.length) return null;
      return tx.aiGeneratedCandidate.createMany({ data, skipDuplicates: true });
    });
  }

  async function processMockJob(id: string, token: number, job: { requestedSubjectId: string; requestedCount: number; documents: { document: { chunks: { text: string }[] } }[] }) {
    if (env.MOCK_AI_MODE === 'timeout') throw new ProviderError('PROVIDER_TIMEOUT');
    const context = job.documents.flatMap((link) => link.document.chunks.map((chunk) => chunk.text)).join('\n\n');
    const corpus = await prisma.question.findMany({ where: { subjectId: job.requestedSubjectId, status: { not: 'ARCHIVED' } }, select: { id: true, content: true, options: { where: { isCorrect: true }, select: { content: true } } } });
    const find = createSimilarityIndex(corpus.map(q => ({ id: q.id, content: q.content, correctOption: q.options[0]?.content ?? '' })));
    const values = mockCandidates(job.requestedCount, context, env.MOCK_AI_MODE ?? 'success');
    for (const [slot, value] of values.entries()) {
      const validated = validateCandidate(value);
      const p = value as { question?: string; options?: string[]; answer?: number };
      const similar = find({ id: '', content: p.question ?? '', correctOption: p.options?.[p.answer ?? -1] ?? '' }, { limit: 3, minScore: similarityMinScore(env.SIMILARITY_MIN_SCORE) }).map(hit => ({ questionId: hit.id, score: hit.score, level: similarityLevel(hit.score) }));
      const created = await writeCandidateIfOwner(id, token, [{ jobId: id, slot, payload: value as Prisma.InputJsonValue, validationErrors: validated.errors as Prisma.InputJsonValue | undefined, generationMeta: { provider: 'mock', similar, warnings: similar.some(hit => hit.level === 'NEAR_DUPLICATE') ? ['near_duplicate_in_bank'] : [] } }]);
      if (created === null) throw new ProviderError('LEASE_LOST');
    }
    const invalid = values.some((value) => validateCandidate(value).errors);
    await finish(id, token, { status: invalid ? 'FAILED' : 'SUCCEEDED', errorCode: invalid ? 'VALIDATION_FAILED' : null });
  }

  async function processRealJob(id: string, token: number, signal: AbortSignal) {
    const job = await prisma.aiGenerationJob.findUniqueOrThrow({
      where: { id },
      include: { documents: { include: { document: { select: { id: true, sourceName: true, createdAt: true } } } }, candidates: { select: { slot: true, payload: true, validationErrors: true } } },
    });
    if (!job.documents.length) throw new ProviderError('AI_DOCUMENT_REQUIRED');
    const provider = providerFactory(readProviderConfig(env), job.model);
    const docs = [...job.documents].sort((a, b) => a.document.createdAt.getTime() - b.document.createdAt.getTime() || a.document.id.localeCompare(b.document.id));
    const chunks: SourceChunk[] = [];
    for (const { document } of docs) {
      const rows = await prisma.knowledgeChunk.findMany({ where: { documentId: document.id }, orderBy: [{ page: 'asc' }, { ordinal: 'asc' }], select: { id: true, page: true, ordinal: true, text: true } });
      chunks.push(...rows.map((row) => ({ ...row, documentId: document.id, sourceName: document.sourceName })));
    }
    const windows = selectContextWindows(chunks, job.requestedCount);
    if (!windows.length) throw new ProviderError('DOCUMENT_HAS_NO_TEXT');
    const subject = await prisma.subject.findUnique({ where: { id: job.requestedSubjectId }, select: { name: true } });

    const corpus = await prisma.question.findMany({ where: { subjectId: job.requestedSubjectId, status: { not: 'ARCHIVED' } }, select: { id: true, content: true, options: { where: { isCorrect: true }, select: { content: true } } } });
    const findBankSimilar = createSimilarityIndex(corpus.map(q => ({ id: q.id, content: q.content, correctOption: q.options[0]?.content ?? '' })));
    // Job bị nhận lại sau khi worker chết: giữ các câu đã lưu, chỉ sinh các vị trí còn thiếu.
    const doneSlots = new Set(job.candidates.map((c) => c.slot).filter((slot): slot is number => slot !== null));
    const existing: [string, string][] = job.candidates.map((c) => {
      const p = c.payload as { question?: string; options?: string[]; answer?: number };
      return [p.question ?? '', p.options?.[p.answer ?? -1] ?? ''];
    });
    const stats = { requested: job.requestedCount, quality: job.quality, resumedSlots: doneSlots.size, calls: 0, modelCalls: 0, failures: {} as Record<string, number>, usedSchema: false, startedAt: new Date().toISOString() };
    const started = Date.now();

    const fast = job.quality === 'FAST';
    const slots = Array.from({ length: job.requestedCount }, (_, i) => i).filter(slot => !doneSlots.has(slot));
    await runSlots(slots, slotConcurrency(env.AI_SLOT_CONCURRENCY), signal, async (slot, signal) => {
      if (signal.aborted) throw new ProviderError(shutdownController.signal.aborted ? 'WORKER_SHUTDOWN' : 'LEASE_LOST');
      const outcome = await generateForWindow(provider, windows[slot], {
        subject: subject?.name,
        difficulty: job.requestedDifficulty,
        maxAttempts: fast ? Math.min(2, maxAttemptsPerQuestion) : maxAttemptsPerQuestion,
        skipDistractorCheck: fast,
        distractorCheck: env.AI_DISTRACTOR_CHECK,
        existing,
        signal,
      });
      stats.calls += outcome.attempts;
      stats.modelCalls += outcome.modelCalls;
      if (signal.aborted) throw new ProviderError(shutdownController.signal.aborted ? 'WORKER_SHUTDOWN' : 'LEASE_LOST');
      stats.usedSchema ||= outcome.usedSchema;
      for (const code of outcome.failures) stats.failures[code] = (stats.failures[code] ?? 0) + 1;
      const owned = await prisma.aiGenerationJob.updateMany({
        where: { id, attemptCount: token, status: 'RUNNING' },
        data: { promptTokens: { increment: outcome.promptTokens }, completionTokens: { increment: outcome.completionTokens } },
      });
      if (!owned.count) throw new ProviderError('LEASE_LOST');
      if (!outcome.payload) return;
      if (outcome.validationErrors.length) existing.push([outcome.payload.question, outcome.payload.options[outcome.payload.answer]]);
      const similar = findBankSimilar({ id: '', content: outcome.payload.question, correctOption: outcome.payload.options[outcome.payload.answer] }, { limit: 3, minScore: similarityMinScore(env.SIMILARITY_MIN_SCORE) }).map(hit => ({ questionId: hit.id, score: hit.score, level: similarityLevel(hit.score) }));
      // Chỉ xáo câu hợp lệ: lỗi tự kiểm ghi chữ cái theo thứ tự gốc.
      const balanced = outcome.validationErrors.length ? { payload: outcome.payload, shuffled: false } : shuffleOptions(outcome.payload, `${id}:${slot}`);
      const created = await writeCandidateIfOwner(id, token, [{
          jobId: id,
          slot,
          payload: balanced.payload as unknown as Prisma.InputJsonValue,
          validationErrors: outcome.validationErrors.length ? outcome.validationErrors : undefined,
          generationMeta: {
            similar,
            warnings: similar.some(hit => hit.level === 'NEAR_DUPLICATE') ? ['near_duplicate_in_bank'] : [],
            modelCalls: outcome.modelCalls,
            provider: provider.name,
            model: provider.model,
            attempts: outcome.attempts,
            failures: outcome.failures,
            promptTokens: outcome.promptTokens,
            completionTokens: outcome.completionTokens,
            latencyMs: outcome.latencyMs,
            selfCheck: outcome.selfCheck ?? null,
            optionsShuffled: balanced.shuffled,
            jobAttempt: token,
            quality: fast ? 'FAST' : 'THOROUGH',
          },
        }]);
      if (created === null) throw new ProviderError('LEASE_LOST');
      if (!created.count) log({ event: 'ai_candidate_slot_exists', jobId: id, slot });
    });
    if (signal.aborted) throw new ProviderError(shutdownController.signal.aborted ? 'WORKER_SHUTDOWN' : 'LEASE_LOST');

    const candidates = await prisma.aiGeneratedCandidate.findMany({ where: { jobId: id }, select: { validationErrors: true } });
    const valid = candidates.filter((c) => c.validationErrors === null).length;
    const finalStats = { ...stats, stored: candidates.length, valid, withErrors: candidates.length - valid, missing: job.requestedCount - candidates.length, durationMs: Date.now() - started };
    let status: 'SUCCEEDED' | 'FAILED' = 'SUCCEEDED';
    let errorCode: string | null = null;
    if (valid === job.requestedCount) errorCode = null;
    else if (valid > 0) errorCode = 'PARTIAL_RESULT';
    else if (candidates.length > 0) { status = 'FAILED'; errorCode = 'NO_VALID_CANDIDATES'; }
    else { status = 'FAILED'; errorCode = 'PROVIDER_INVALID_OUTPUT'; }
    await finish(id, token, { status, errorCode, stats: finalStats as Prisma.InputJsonValue });
    log({ event: 'ai_job_finished', jobId: id, status, errorCode, valid, stored: candidates.length, requested: job.requestedCount, calls: stats.calls });
  }

  async function processAiJob(id: string, token: number) {
    const job = await prisma.aiGenerationJob.findUnique({
      where: { id },
      include: { documents: { include: { document: { include: { chunks: { orderBy: [{ page: 'asc' }, { ordinal: 'asc' }], take: 8 } } } } } },
    });
    if (!job) return;
    // Cấu hình máy chủ được ưu tiên cả với job mock còn trong hàng đợi trước khi tắt AI.
    if ((env.AI_PROVIDER ?? '').trim().toLowerCase() === 'disabled' || job.provider === 'disabled') {
      await finish(id, token, { status: 'FAILED', errorCode: 'AI_DISABLED' });
      return;
    }
    const leaseLost = new AbortController();
    const signal = AbortSignal.any([shutdownController.signal, leaseLost.signal]);
    // Gia hạn lease định kỳ; mất lease (job bị worker khác nhận) thì dừng.
    const heartbeat = setInterval(() => {
      void prisma.aiGenerationJob
        .updateMany({ where: { id, attemptCount: token, status: 'RUNNING' }, data: { leaseUntil: new Date(Date.now() + leaseSeconds * 1000) } })
        .then((result) => { if (!result.count) leaseLost.abort(); })
        .catch((error) => log({ event: 'ai_job_heartbeat_failed', jobId: id, error: String(error).slice(0, 200) }));
    }, Math.max(5_000, (leaseSeconds * 1000) / 3));
    try {
      if (job.provider === 'mock') await processMockJob(id, token, job);
      else await processRealJob(id, token, signal);
    } catch (error) {
      const code = leaseLost.signal.aborted && !shutdownController.signal.aborted ? 'LEASE_LOST' : error instanceof ProviderError ? error.code : error instanceof Error ? error.message.slice(0, 100) : 'UNKNOWN_PROVIDER_ERROR';
      if (code === 'WORKER_SHUTDOWN') {
        // Trả job về hàng đợi ngay để worker sau nhận lại; các câu đã lưu được giữ theo slot.
        await prisma.aiGenerationJob.updateMany({ where: { id, attemptCount: token, status: 'RUNNING' }, data: { status: 'PENDING', leaseUntil: null } });
        log({ event: 'ai_job_released_on_shutdown', jobId: id });
      } else if (code !== 'LEASE_LOST') {
        await finish(id, token, { status: 'FAILED', errorCode: code });
        log({ event: 'ai_job_failed', jobId: id, errorCode: code });
      }
    } finally {
      clearInterval(heartbeat);
    }
  }

  /** Vòng chấm bài quá hạn: độc lập với AI, không bao giờ bị job AI chặn. */
  async function gradeTick() {
    if (grading || shutdownController.signal.aborted) return;
    grading = true;
    try {
      const finalized = await finalizeOverdue();
      const abandoned = await failAbandonedJobs();
      if (finalized) log({ event: 'overdue_attempts_finalized', count: finalized });
      if (abandoned) log({ event: 'ai_jobs_abandoned', count: abandoned });
    } finally {
      grading = false;
    }
  }

  /** Vòng AI: mỗi worker xử lý tối đa một job tại một thời điểm (một GPU cục bộ). */
  function aiTick(onlyJobId?: string): Promise<void> {
    if (generating || shutdownController.signal.aborted) return generating ?? Promise.resolve();
    generating = (async () => {
      try {
        const claimed = await claimAiJob(onlyJobId);
        if (claimed) await processAiJob(claimed.id, claimed.token);
      } finally {
        generating = undefined;
      }
    })();
    return generating;
  }

  async function shutdown(graceMs = 10_000) {
    shutdownController.abort();
    if (generating) await Promise.race([generating.catch(() => undefined), new Promise((r) => setTimeout(r, graceMs))]);
  }

  return { gradeTick, aiTick, shutdown, claimAiJob, finalizeOverdue, writeCandidateIfOwner };
}
