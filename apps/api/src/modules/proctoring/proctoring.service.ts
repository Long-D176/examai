import { isFrozen } from '@examai/contracts/exam-freeze';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthUser } from '../../shared/auth.types';
import { AttemptsService } from '../attempts/attempts.service';
import { AttemptSignals } from './attempt-signals';
import { LEAVE_TYPES, signal } from './catalog';
import type { HeartbeatDto, ProctorEventDto, ProctoringPolicyDto, ReviewDto } from './dto';
import { analyzeAttempt, analyzeCollusion, classContext, clockOffset, scoreFlags, type AttemptInput } from './integrity';
import { parseCidrs, type RequestMeta } from './net';
import { nextUpdatedAt } from '../../shared/edit-version';
import { examChanged } from '../exams/exams.service';

const EVENT_METADATA_MAX_BYTES = 2048;
/** Heartbeat mới hơn khoảng này nghĩa là tab/thiết bị đó vẫn đang mở. */
const LIVE_MS = 30_000;
const GAP_MS = 60_000;
const CLOCK_SKEW_MS = 120_000;

const eventCap = () => Number(process.env.EVENT_CAP_PER_ATTEMPT ?? 2000);

@Injectable()
export class ProctoringService {
  constructor(private readonly prisma: PrismaService, private readonly attempts: AttemptsService, private readonly signals: AttemptSignals) {}

  // ---------- Thí sinh ----------

  private async withExamLock<T>(id: string, studentId: string, run: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.prisma.$transaction(async tx => {
      const attempt = await tx.attempt.findFirst({ where: { id, studentId }, select: { examId: true } });
      if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${attempt.examId}))`;
      return run(tx);
    });
  }
  async ingest(attemptId: string, studentId: string, events: ProctorEventDto[], meta: RequestMeta) {
    return this.withExamLock(attemptId, studentId, tx => this.ingestLocked(tx, attemptId, studentId, events, meta));
  }
  async heartbeat(attemptId: string, studentId: string, dto: HeartbeatDto, meta: RequestMeta) {
    return this.withExamLock(attemptId, studentId, tx => this.heartbeatLocked(tx, attemptId, studentId, dto, meta));
  }
  private async ingestLocked(tx: Prisma.TransactionClient, attemptId: string, studentId: string, events: ProctorEventDto[], meta: RequestMeta) {
    const attempt = await tx.attempt.findFirst({ where: { id: attemptId, studentId }, include: { exam: { select: { frozenAt: true, proctoringLevel: true, maxTabSwitches: true, autoSubmitOnLimit: true } } } });
    // Cùng mã với các endpoint bài làm khác: không cho biết bài làm của người khác có tồn tại hay không.
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');
    for (const event of events) if (event.metadata && Buffer.byteLength(JSON.stringify(event.metadata)) > EVENT_METADATA_MAX_BYTES) throw new BadRequestException(`metadata tối đa ${EVENT_METADATA_MAX_BYTES} byte`);
    // Bài đã nộp hoặc kỳ thi tắt giám sát: nhận nhưng bỏ qua để client không thử gửi lại mãi.
    if (isFrozen(attempt.exam) || attempt.status !== 'IN_PROGRESS' || attempt.exam.proctoringLevel === 'OFF') return { accepted: 0, ignored: events.length, leave_count: attempt.leaveCount, max_tab_switches: attempt.exam.maxTabSwitches, auto_submitted: false };
    const now = new Date();
    const result = await (async () => {
      // Khóa theo bài làm (không đụng khóa dòng Attempt mà lưu đáp án dùng) để đếm và ghi không bị vượt giới hạn khi gửi đồng thời.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`events:${attemptId}`}))`;
      const existing = new Set((await tx.proctoringEvent.findMany({ where: { attemptId, clientEventId: { in: events.map((e) => e.clientEventId) } }, select: { clientEventId: true } })).map((e) => e.clientEventId));
      const unique = events.filter((event, index) => !existing.has(event.clientEventId) && events.findIndex((other) => other.clientEventId === event.clientEventId) === index);
      if (!unique.length) return { accepted: 0, leaves: 0 };
      const room = eventCap() - await tx.proctoringEvent.count({ where: { attemptId, source: 'client' } });
      if (room <= 0) throw new BadRequestException('Đã đạt giới hạn sự kiện');
      const fresh = unique.slice(0, room);
      await tx.proctoringEvent.createMany({
        data: fresh.map((event) => ({ attemptId, clientEventId: event.clientEventId, type: event.type, clientTime: new Date(event.clientTime), receivedAt: now, severity: signal(event.type).severity, source: 'client', ip: meta.ip, userAgent: meta.userAgent, metadata: event.metadata as Prisma.InputJsonValue | undefined })),
      });
      if (fresh.some((event) => Math.abs(now.getTime() - Date.parse(event.clientTime)) > CLOCK_SKEW_MS))
        await this.signals.record(tx, attemptId, 'CLOCK_SKEW', 'clock-skew', meta, { skewMs: now.getTime() - Date.parse(fresh[0].clientTime) });
      const leaves = fresh.filter((event) => LEAVE_TYPES.has(event.type)).length;
      return { accepted: fresh.length, leaves };
    })();
    let leaveCount = attempt.leaveCount;
    let autoSubmitted = false;
    if (result.leaves) {
      leaveCount = (await tx.attempt.update({ where: { id: attemptId }, data: { leaveCount: { increment: result.leaves } }, select: { leaveCount: true } })).leaveCount;
      const max = attempt.exam.maxTabSwitches;
      // Giới hạn do server thực thi: sửa JavaScript ở client không né được việc thu bài.
      if (max !== null && leaveCount > max) {
        await this.signals.record(tx, attemptId, 'LEAVE_LIMIT_EXCEEDED', 'leave-limit', meta, { leaveCount, max });
        if (attempt.exam.autoSubmitOnLimit) {
          await tx.$queryRaw`SELECT "id" FROM "Attempt" WHERE "id" = ${attemptId}::uuid FOR UPDATE`;
          const current = await tx.attempt.findUniqueOrThrow({ where: { id: attemptId } });
          const submitted = current.status === 'IN_PROGRESS' ? await this.attempts.finalizeLocked(tx, current, 'AUTO_SUBMITTED', now) : current;
          autoSubmitted = submitted.status === 'AUTO_SUBMITTED';
          if (autoSubmitted) await this.signals.record(tx, attemptId, 'AUTO_SUBMIT_LIMIT', 'auto-submit', meta, { leaveCount, max });
        }
      }
    }
    return { accepted: result.accepted, ignored: events.length - result.accepted, leave_count: leaveCount, max_tab_switches: attempt.exam.maxTabSwitches, auto_submitted: autoSubmitted };
  }

  private async heartbeatLocked(tx: Prisma.TransactionClient, attemptId: string, studentId: string, dto: HeartbeatDto, meta: RequestMeta) {
    const attempt = await tx.attempt.findFirst({ where: { id: attemptId, studentId }, include: { exam: { select: { frozenAt: true, singleDevice: true, proctoringLevel: true, allowedCidrs: true, maxTabSwitches: true } } } });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');
    if (isFrozen(attempt.exam)) return { status: attempt.status, frozen: true, frozen_at: attempt.exam.frozenAt, superseded: false, leave_count: attempt.leaveCount, server_time: new Date().toISOString() };
    if (attempt.status !== 'IN_PROGRESS') return { status: attempt.status, superseded: false, leave_count: attempt.leaveCount, server_time: new Date().toISOString() };
    const now = new Date();
    const superseded = await (async () => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`events:${attemptId}`}))`;
      const current = await tx.attempt.findUniqueOrThrow({ where: { id: attemptId }, select: { clientInstanceId: true, lastHeartbeatAt: true } });
      const owner = current.clientInstanceId;
      const ownerLive = Boolean(current.lastHeartbeatAt && now.getTime() - current.lastHeartbeatAt.getTime() < LIVE_MS);
      const tracking = attempt.exam.proctoringLevel !== 'OFF';
      if (owner && owner !== dto.clientInstanceId) {
        if (tracking) {
          if (ownerLive) await this.signals.record(tx, attemptId, 'CONCURRENT_CLIENT', `concurrent:${dto.clientInstanceId}`, meta, { previous: owner, current: dto.clientInstanceId });
          else if (dto.claim) await this.signals.record(tx, attemptId, 'RESUMED_SESSION', `resume:${dto.clientInstanceId}`, meta, { previous: owner });
        }
        // Tab mới mở (claim) giành quyền; tab cũ còn gửi heartbeat thì bị khóa nếu kỳ thi chỉ cho một thiết bị.
        if (!dto.claim) return attempt.exam.singleDevice;
      }
      if (tracking && owner === dto.clientInstanceId && current.lastHeartbeatAt && now.getTime() - current.lastHeartbeatAt.getTime() > GAP_MS)
        await this.signals.record(tx, attemptId, 'HEARTBEAT_GAP', `gap:${current.lastHeartbeatAt.getTime()}`, meta, { gapMs: now.getTime() - current.lastHeartbeatAt.getTime() });
      await tx.attempt.update({ where: { id: attemptId }, data: { clientInstanceId: dto.clientInstanceId, lastHeartbeatAt: now } });
      return false;
    })();
    await this.signals.compareSession(tx, attemptId, meta);
    return { status: attempt.status, frozen: false, frozen_at: null, superseded, leave_count: attempt.leaveCount, max_tab_switches: attempt.exam.maxTabSwitches, server_time: now.toISOString() };
  }

  // ---------- Giảng viên / Admin ----------

  private async exam(id: string, user: AuthUser, client: Prisma.TransactionClient = this.prisma) {
    const exam = await client.exam.findFirst({ where: { id, ...(user.role === 'TECHNICIAN' ? {} : { OR: [{ creatorId: user.id }, { authorId: user.id }] }) } });
    if (!exam) throw new NotFoundException('Không tìm thấy kỳ thi');
    return exam;
  }

  policyView(exam: Awaited<ReturnType<ProctoringService['exam']>>) {
    return {
      level: exam.proctoringLevel, requireFullscreen: exam.requireFullscreen, blockCopyPaste: exam.blockCopyPaste, maxTabSwitches: exam.maxTabSwitches,
      autoSubmitOnLimit: exam.autoSubmitOnLimit, awayThresholdSec: exam.awayThresholdSec, idleThresholdSec: exam.idleThresholdSec, idleNudge: exam.idleNudge,
      singleDevice: exam.singleDevice, allowedCidrs: exam.allowedCidrs, editable: exam.status !== 'CLOSED', updatedAt: exam.updatedAt,
    };
  }

  async policy(id: string, user: AuthUser) {
    return this.policyView(await this.exam(id, user));
  }

  async updatePolicy(id: string, user: AuthUser, dto: ProctoringPolicyDto) {
    const exam = await this.exam(id, user);
    if (exam.status === 'CLOSED') throw new ConflictException('Kỳ thi đã đóng, không đổi được cấu hình giám sát');
    let allowedCidrs: string[] | undefined;
    if (dto.allowedCidrs) {
      const parsed = parseCidrs(dto.allowedCidrs);
      if (parsed.error) throw new BadRequestException(parsed.error);
      allowedCidrs = parsed.cidrs;
    }
    const data: Prisma.ExamUpdateInput = {
      proctoringLevel: dto.level, requireFullscreen: dto.requireFullscreen, blockCopyPaste: dto.blockCopyPaste,
      maxTabSwitches: dto.maxTabSwitches === undefined ? undefined : dto.maxTabSwitches === 0 ? null : dto.maxTabSwitches,
      autoSubmitOnLimit: dto.autoSubmitOnLimit, awayThresholdSec: dto.awayThresholdSec, idleThresholdSec: dto.idleThresholdSec,
      idleNudge: dto.idleNudge, singleDevice: dto.singleDevice, allowedCidrs,
    };
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${id}))`;
      const current = await this.exam(id, user, tx);
      if (current.status === 'CLOSED') throw new ConflictException('Kỳ thi đã đóng, không đổi được cấu hình giám sát');
      const { expectedUpdatedAt, ...policy } = dto;
      if (current.status === 'DRAFT' && !expectedUpdatedAt) throw new BadRequestException('Cần thời điểm cập nhật kỳ thi để lưu cấu hình giám sát');
      if (expectedUpdatedAt && Date.parse(expectedUpdatedAt) !== current.updatedAt.getTime()) throw examChanged();
      const saved = await tx.exam.update({ where: { id }, data: { ...data, updatedAt: nextUpdatedAt(current.updatedAt) } });
      await tx.auditLog.create({ data: { actorId: user.id, action: 'Cập nhật cấu hình giám sát', entityType: 'Kỳ thi', entityId: id, diff: JSON.parse(JSON.stringify(policy)) as Prisma.InputJsonValue } });
      return saved;
    });
    return this.policyView(updated);
  }

  private async loadAttempts(examId: string) {
    const exam = await this.prisma.exam.findUniqueOrThrow({ where: { id: examId }, select: { shuffleQuestions: true } });
    const rows = await this.prisma.attempt.findMany({
      where: { examId },
      include: {
        student: { select: { id: true, email: true, displayName: true, studentProfile: { select: { studentCode: true } } } },
        questions: { include: { answer: { select: { selectedExamOptionId: true } }, examQuestion: { select: { id: true, content: true, baseOrder: true, difficultySnapshot: true, options: { select: { id: true, isCorrect: true } } } } } },
        answerLogs: { select: { attemptQuestionId: true, selectedExamOptionId: true, savedAt: true }, orderBy: { savedAt: 'asc' } },
        events: { select: { type: true, clientTime: true, receivedAt: true, metadata: true }, orderBy: { receivedAt: 'asc' } },
      },
      orderBy: { startedAt: 'asc' },
    });
    const studentIds = [...new Set(rows.map((row) => row.studentId))];
    const [sessions, prior] = await Promise.all([
      this.prisma.session.findMany({ where: { userId: { in: studentIds } }, select: { userId: true, createdAt: true, expiresAt: true, revokedAt: true } }),
      this.prisma.attempt.findMany({ where: { studentId: { in: studentIds }, examId: { not: examId }, score: { not: null } }, select: { studentId: true, score: true } }),
    ]);
    const inputs: AttemptInput[] = rows.map((row) => {
      const end = row.submittedAt ?? row.deadlineAt;
      return {
        id: row.id, studentId: row.studentId, startedAt: row.startedAt, frozenSecondsTotal: row.frozenSecondsTotal, deadlineAt: row.deadlineAt, submittedAt: row.submittedAt,
        score: row.score === null ? null : Number(row.score), startIp: row.startIp, shuffleQuestions: exam.shuffleQuestions,
        questions: row.questions.map((q) => ({
          attemptQuestionId: q.id, examQuestionId: q.examQuestionId, displayOrder: q.displayOrder, baseOrder: q.examQuestion.baseOrder,
          wordCount: q.examQuestion.content.trim().split(/\s+/).length, difficulty: q.examQuestion.difficultySnapshot,
          correctOptionId: q.examQuestion.options.find((o) => o.isCorrect)?.id ?? null, selectedOptionId: q.answer?.selectedExamOptionId ?? null, timeSpentSeconds: q.timeSpentSeconds,
        })),
        answerLogs: row.answerLogs.map((log) => ({ attemptQuestionId: log.attemptQuestionId, selectedOptionId: log.selectedExamOptionId, savedAt: log.savedAt })),
        events: row.events.map((event) => ({ type: event.type, clientTime: event.clientTime, receivedAt: event.receivedAt, metadata: (event.metadata ?? null) as Record<string, unknown> | null })),
        overlappingSessions: sessions.filter((s) => s.userId === row.studentId && s.createdAt <= end && s.expiresAt >= row.startedAt && (!s.revokedAt || s.revokedAt >= row.startedAt)).length,
        priorScores: prior.filter((p) => p.studentId === row.studentId).map((p) => Number(p.score)),
      };
    });
    return { rows, inputs };
  }

  async integrity(examId: string, user: AuthUser) {
    await this.exam(examId, user);
    const { rows, inputs } = await this.loadAttempts(examId);
    const context = classContext(inputs);
    const pairs = analyzeCollusion(inputs.filter((input) => input.submittedAt));
    const byId = new Map(rows.map((row) => [row.id, row]));
    const now = Date.now();
    const items = inputs.map((input) => {
      const row = byId.get(input.id)!;
      const analysis = analyzeAttempt(input, context);
      const related = pairs.filter((pair) => pair.attemptAId === input.id || pair.attemptBId === input.id);
      const topPair = related[0]?.score ?? 0;
      const risk = scoreFlags(analysis.flags, topPair);
      return {
        attemptId: row.id, status: row.status, startedAt: row.startedAt, submittedAt: row.submittedAt, score: row.score,
        student: { id: row.student.id, name: row.student.displayName, email: row.student.email, code: row.student.studentProfile?.studentCode ?? null },
        live: row.status === 'IN_PROGRESS' ? { lastHeartbeatAt: row.lastHeartbeatAt, online: Boolean(row.lastHeartbeatAt && now - row.lastHeartbeatAt.getTime() < LIVE_MS) } : null,
        startIp: row.startIp, leaveCount: row.leaveCount, eventCount: input.events.length,
        riskScore: risk.riskScore, riskLevel: risk.riskLevel, flags: analysis.flags,
        collusion: related.map((pair) => ({ otherAttemptId: pair.attemptAId === input.id ? pair.attemptBId : pair.attemptAId, score: pair.score })),
        review: { status: row.reviewStatus, note: row.reviewNote, reviewedAt: row.reviewedAt },
      };
    }).sort((a, b) => b.riskScore - a.riskScore || a.student.name.localeCompare(b.student.name, 'vi'));
    const name = (id: string) => { const row = byId.get(id); return row ? { attemptId: id, name: row.student.displayName, code: row.student.studentProfile?.studentCode ?? null } : { attemptId: id, name: '?', code: null }; };
    return {
      summary: {
        attempts: items.length, inProgress: items.filter((i) => i.status === 'IN_PROGRESS').length, online: items.filter((i) => i.live?.online).length,
        high: items.filter((i) => i.riskLevel === 'HIGH').length, medium: items.filter((i) => i.riskLevel === 'MEDIUM').length,
        pairs: pairs.length, confirmed: items.filter((i) => i.review.status === 'CONFIRMED').length,
      },
      items,
      pairs: pairs.map((pair) => ({ ...pair, a: name(pair.attemptAId), b: name(pair.attemptBId) })),
      generatedAt: new Date().toISOString(),
    };
  }

  async timeline(examId: string, attemptId: string, user: AuthUser) {
    await this.exam(examId, user);
    const attempt = await this.prisma.attempt.findFirst({
      where: { id: attemptId, examId },
      include: {
        student: { select: { displayName: true, email: true, studentProfile: { select: { studentCode: true } } } },
        events: { orderBy: { receivedAt: 'asc' } },
        answerLogs: { orderBy: { savedAt: 'asc' } },
        questions: { include: { examQuestion: { select: { options: { select: { id: true, isCorrect: true } } } }, optionOrders: { select: { examOptionId: true, displayOrder: true } } } },
      },
    });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');
    const offset = clockOffset(attempt.events.filter((e) => e.source === 'client').map((e) => ({ type: e.type, clientTime: e.clientTime, receivedAt: e.receivedAt })));
    const questions = new Map(attempt.questions.map((q) => [q.id, q]));
    const entries = [
      ...attempt.events.map((event) => {
        const entry = signal(event.type);
        return { kind: 'event' as const, at: new Date(event.source === 'client' ? event.clientTime.getTime() + offset : event.receivedAt.getTime()).toISOString(), type: event.type, label: entry.label, severity: event.severity, source: event.source, metadata: event.metadata, ip: event.ip };
      }),
      ...attempt.answerLogs.map((log) => {
        const q = questions.get(log.attemptQuestionId);
        const order = q?.optionOrders.find((o) => o.examOptionId === log.selectedExamOptionId);
        return { kind: 'answer' as const, at: log.savedAt.toISOString(), question: q ? q.displayOrder + 1 : null, option: order ? String.fromCharCode(65 + order.displayOrder) : null, correct: log.selectedExamOptionId ? Boolean(q?.examQuestion.options.find((o) => o.id === log.selectedExamOptionId)?.isCorrect) : null, revision: log.revision, ip: log.ip };
      }),
    ].sort((a, b) => a.at.localeCompare(b.at));
    return {
      attemptId: attempt.id, status: attempt.status, startedAt: attempt.startedAt, submittedAt: attempt.submittedAt, deadlineAt: attempt.deadlineAt,
      student: { name: attempt.student.displayName, email: attempt.student.email, code: attempt.student.studentProfile?.studentCode ?? null },
      startIp: attempt.startIp, startUserAgent: attempt.startUserAgent, leaveCount: attempt.leaveCount, clockOffsetMs: Math.round(offset),
      review: { status: attempt.reviewStatus, note: attempt.reviewNote, reviewedAt: attempt.reviewedAt },
      entries,
    };
  }

  /** So sánh hai bài theo câu gốc (thứ tự đề gốc), dùng cho bảng cặp nghi thông đồng. */
  async comparePair(examId: string, a: string, b: string, user: AuthUser) {
    await this.exam(examId, user);
    const load = (id: string) => this.prisma.attempt.findFirst({ where: { id, examId }, include: { student: { select: { displayName: true } }, questions: { include: { answer: true, examQuestion: { select: { id: true, baseOrder: true, options: { select: { id: true, position: true, isCorrect: true } } } } } }, answerLogs: true } });
    const [x, y] = await Promise.all([load(a), load(b)]);
    if (!x || !y) throw new NotFoundException('Không tìm thấy bài làm');
    const pick = (attempt: NonNullable<typeof x>, examQuestionId: string) => {
      const q = attempt.questions.find((item) => item.examQuestionId === examQuestionId);
      const selected = q?.answer?.selectedExamOptionId ?? null;
      const option = q?.examQuestion.options.find((o) => o.id === selected);
      const savedAt = attempt.answerLogs.filter((log) => log.attemptQuestionId === q?.id && log.selectedExamOptionId === selected).at(-1)?.savedAt ?? null;
      // Chữ cái theo vị trí gốc của phương án (không phải vị trí đã xáo của từng bài) để hai bài so được với nhau.
      return { option: option ? String.fromCharCode(65 + option.position) : null, correct: option ? option.isCorrect : null, savedAt };
    };
    const base = [...x.questions].sort((p, q) => p.examQuestion.baseOrder - q.examQuestion.baseOrder);
    return {
      a: { attemptId: x.id, name: x.student.displayName, score: x.score },
      b: { attemptId: y.id, name: y.student.displayName, score: y.score },
      rows: base.map((q, index) => ({ question: index + 1, a: pick(x, q.examQuestionId), b: pick(y, q.examQuestionId) })),
    };
  }

  async review(examId: string, attemptId: string, user: AuthUser, dto: ReviewDto) {
    await this.exam(examId, user);
    const attempt = await this.prisma.attempt.findFirst({ where: { id: attemptId, examId }, select: { id: true } });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');
    return this.prisma.$transaction(async (tx) => {
      const saved = await tx.attempt.update({ where: { id: attemptId }, data: { reviewStatus: dto.status, reviewNote: dto.note?.trim() || null, reviewedById: user.id, reviewedAt: new Date() }, select: { reviewStatus: true, reviewNote: true, reviewedAt: true } });
      await tx.auditLog.create({ data: { actorId: user.id, action: dto.status === 'CONFIRMED' ? 'Xác nhận vi phạm quy chế thi' : dto.status === 'CLEARED' ? 'Bỏ cờ nghi vấn gian lận' : 'Đặt lại xét duyệt gian lận', entityType: 'Bài làm', entityId: attemptId, diff: { status: dto.status, note: dto.note ?? null } } });
      return { status: saved.reviewStatus, note: saved.reviewNote, reviewedAt: saved.reviewedAt };
    });
  }

  async rawEvents(examId: string, user: AuthUser) {
    await this.exam(examId, user);
    return { items: await this.prisma.proctoringEvent.findMany({ where: { attempt: { examId } }, orderBy: { receivedAt: 'desc' }, take: 1000 }) };
  }
}
