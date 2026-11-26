import { ForbiddenException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { signal, type SignalCode } from './catalog';
import { deviceFamily, ipAllowed, type RequestMeta } from './net';

type Db = Prisma.TransactionClient | PrismaService;

/** Không có heartbeat trong khoảng này mà vẫn lưu đáp án thì coi như client đã tắt giám sát. */
export const TELEMETRY_STALE_MS = 90_000;

/**
 * Tín hiệu phía server: không tin client, ghi từ chính request lưu đáp án / bắt đầu bài / heartbeat.
 * clientEventId của sự kiện server là khóa tất định ("srv:<khóa>") nên unique(attemptId, clientEventId) tự chống ghi trùng.
 */
@Injectable()
export class AttemptSignals {
  constructor(private readonly prisma: PrismaService) {}

  async record(db: Db, attemptId: string, type: SignalCode, key: string, meta: RequestMeta, metadata?: Record<string, unknown>) {
    const now = new Date();
    await db.proctoringEvent.createMany({
      data: [{ attemptId, clientEventId: `srv:${key}`.slice(0, 200), type, clientTime: now, receivedAt: now, severity: signal(type).severity, source: 'server', ip: meta.ip, userAgent: meta.userAgent, metadata: metadata as Prisma.InputJsonValue | undefined }],
      skipDuplicates: true,
    });
  }

  /** Chặn bắt đầu/tiếp tục bài khi kỳ thi giới hạn dải IP và request nằm ngoài. */
  assertAdmission(exam: { allowedCidrs?: string[] | null }, meta: RequestMeta) {
    if (!ipAllowed(meta.ip, exam.allowedCidrs ?? [])) throw new ForbiddenException('Bạn đang truy cập từ mạng không được phép cho kỳ thi này. Hãy dùng mạng của phòng thi.');
  }

  /** Tiếp tục bài đang làm (mở lại trang, đổi máy): so với IP/thiết bị lúc bắt đầu. */
  async onResume(attemptId: string, meta: RequestMeta) {
    await this.compareSession(this.prisma, attemptId, meta);
  }

  /** So IP/thiết bị của request với lúc bắt đầu; mỗi IP / họ thiết bị mới chỉ ghi một lần. */
  async compareSession(db: Db, attemptId: string, meta: RequestMeta, known?: { startIp: string | null; startUserAgent: string | null; exam: { allowedCidrs: string[]; proctoringLevel: string } }) {
    const attempt = known ?? await db.attempt.findUnique({ where: { id: attemptId }, select: { startIp: true, startUserAgent: true, exam: { select: { allowedCidrs: true, proctoringLevel: true } } } });
    if (!attempt) return;
    if (attempt.exam.allowedCidrs.length && !ipAllowed(meta.ip, attempt.exam.allowedCidrs)) await this.record(db, attemptId, 'IP_OUTSIDE_ALLOWLIST', `cidr:${meta.ip}`, meta, { ip: meta.ip });
    if (attempt.exam.proctoringLevel === 'OFF') return;
    if (attempt.startIp && meta.ip && meta.ip !== attempt.startIp) await this.record(db, attemptId, 'IP_CHANGE', `ip:${meta.ip}`, meta, { from: attempt.startIp, to: meta.ip });
    const before = deviceFamily(attempt.startUserAgent); const now = deviceFamily(meta.userAgent);
    if (attempt.startUserAgent && meta.userAgent && before !== now) await this.record(db, attemptId, 'UA_CHANGE', `ua:${now}`, meta, { from: before, to: now });
  }

  /** Gọi trong giao dịch lưu đáp án (đã khóa dòng Attempt). */
  async onAnswerSaved(tx: Prisma.TransactionClient, attemptId: string, attemptQuestionId: string, selectedExamOptionId: string | null, revision: number, meta: RequestMeta, now: Date) {
    await tx.attemptAnswerLog.create({ data: { attemptId, attemptQuestionId, selectedExamOptionId, revision, savedAt: now, ip: meta.ip } });
    const attempt = await tx.attempt.findUnique({ where: { id: attemptId }, select: { startIp: true, startUserAgent: true, startedAt: true, lastHeartbeatAt: true, exam: { select: { allowedCidrs: true, proctoringLevel: true } } } });
    if (!attempt) return;
    await this.compareSession(tx, attemptId, meta, attempt);
    if (attempt.exam.proctoringLevel === 'OFF') return;
    const lastSignal = (attempt.lastHeartbeatAt ?? attempt.startedAt).getTime();
    if (now.getTime() - lastSignal > TELEMETRY_STALE_MS) await this.record(tx, attemptId, 'NO_TELEMETRY', 'no-telemetry', meta, { lastHeartbeatAt: attempt.lastHeartbeatAt?.toISOString() ?? null });
  }
}
