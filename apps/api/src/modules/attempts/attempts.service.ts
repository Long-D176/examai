import { isFrozen, isExpired } from '@examai/contracts/exam-freeze';
import { shuffleKeepingFixed } from './option-order';
import {
  HttpException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AttemptStatus, Prisma } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { SaveAnswerDto } from './dto';
import { attemptDeadlineAt, latestStartAt } from '../exams/exam-schedule';
import { notifyAttemptRecorded } from '../notifications/notices';
import { retryOnTransactionConflict } from '../../shared/transaction-conflict';
import { AttemptSignals } from '../proctoring/attempt-signals';
import type { RequestMeta } from '../proctoring/net';
import { assertAttemptTab, otherDevice, requireDeviceCookie } from './attempt-device';
import { drawAttemptQuestions } from './attempt-question-pool';

const NO_META: RequestMeta = { ip: null, userAgent: null };

type LockedAttempt = {
  id: string;
  status: AttemptStatus;
  deadlineAt: Date;
  studentId: string;
  examId: string;
  frozenAt?: Date | null;
  clientInstanceId?: string | null;
};

// Mọi thao tác ghi trên một bài làm (lưu đáp án, ghi thời gian, nộp/chấm, đóng hoặc xóa kỳ thi) đều khóa dòng Attempt
// bằng SELECT ... FOR UPDATE trước, còn đề thi sau công bố là bản chụp bất biến. Khóa dòng đã tuần tự hóa từng bài làm,
// nên Read Committed là đủ. Serializable từng gây xung đột giả (SSI) giữa các sinh viên khác nhau: đo tải 100 sinh viên
// cho thấy khoảng 40% lượt nộp bài cùng lúc bị 409 dù đã thử lại 3 lần.
const ATTEMPT_ISOLATION = Prisma.TransactionIsolationLevel.ReadCommitted;

@Injectable()
export class AttemptsService {
  private readonly signals: AttemptSignals;
  // signals là tùy chọn để các nơi tạo service trực tiếp (test, đóng kỳ thi) không phải dựng thêm.
  constructor(private readonly prisma: PrismaService, @Optional() signals?: AttemptSignals) {
    this.signals = signals ?? new AttemptSignals(prisma);
  }

  async start(examId: string, studentId: string, meta: RequestMeta = NO_META) {
    const activeStudent = await this.prisma.user.findFirst({ where: { id: studentId, role: 'STUDENT', status: 'ACTIVE' }, select: { id: true } });
    if (!activeStudent) throw new ForbiddenException('Tài khoản sinh viên không hoạt động');
    const resumed = await this.inProgressView(examId, studentId, meta);
    if (resumed) return resumed;
    const exam = await this.prisma.exam.findFirst({
      where: {
        id: examId,
        status: 'PUBLISHED',

        candidates: { some: { studentId, status: 'ELIGIBLE' } },
      },
      include: { questions: { include: { options: true }, orderBy: { baseOrder: 'asc' } } },
    });
    if (!exam)
      throw new ForbiddenException('Kỳ thi không khả dụng, bạn không có tên trong danh sách hoặc tài khoản đã bị khóa');
    this.assertNotFrozen(exam);
    if (exam.admissionPaused) throw new ForbiddenException('Kỳ thi đang tạm dừng cho vào thi');
    const now = new Date();
    if (now < exam.opensAt) throw new ForbiddenException('Kỳ thi chưa mở');
    this.signals.assertAdmission(exam, meta);
    if (isExpired(latestStartAt(exam), exam, now)) {
      throw new ForbiddenException(
        exam.mode === 'ASYNCHRONOUS'
          ? 'Đã qua hạn bắt đầu để bảo đảm đủ thời lượng làm bài'
          : 'Kỳ thi đã đóng',
      );
    }
    if (meta.deviceHash === null) throw requireDeviceCookie();
    try {
      const attempt = await this.prisma.$transaction(async (tx) => {
        // Khóa chia sẻ: các lượt bắt đầu chạy song song với nhau (trùng lượt đã có unique examId+studentId+attemptNumber),
        // nhưng vẫn loại trừ với đóng/tạm dừng/công bố kỳ thi vốn lấy khóa độc quyền cùng khóa này.
        // Khóa độc quyền cũ xếp hàng mọi lượt bắt đầu: 300 sinh viên mở đề cùng lúc mất p95 khoảng 9 giây.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${examId}))`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${examId}), hashtext(${studentId}))`;
        const previous = await tx.attempt.findMany({
          where: { examId, studentId }, select: { id: true, status: true, attemptNumber: true },
          orderBy: { attemptNumber: 'desc' },
        });
        const active = previous.find((item) => item.status === 'IN_PROGRESS');
        if (active) return active;
        const current = await tx.exam.findFirst({ where: { id: examId, status: 'PUBLISHED' } });
        if (current) this.assertNotFrozen(current);
        const startNow = await this.dbNow(tx);
        if (!current || current.admissionPaused || isExpired(latestStartAt(current), current, startNow)) throw new ForbiddenException('Kỳ thi đã đóng hoặc đang tạm dừng cho vào thi');
        if (previous.length >= current.maxAttempts) throw new ForbiddenException('Bạn đã sử dụng hết số lượt làm bài');
        if (current.questionsPerAttempt != null && current.questionsPerAttempt > exam.questions.length)
          throw new ConflictException('Số câu mỗi đề vượt số câu đã chốt. Hãy báo cho người tổ chức.');
        const drawn = drawAttemptQuestions(exam.questions, current.questionsPerAttempt);
        const questions = current.shuffleQuestions ? this.shuffle([...drawn]) : drawn;
        return tx.attempt.create({
        data: {
          examId,
          studentId,
          attemptNumber: (previous[0]?.attemptNumber ?? 0) + 1,
          deviceHash: meta.deviceHash,
          startedAt: startNow,
          deadlineAt: attemptDeadlineAt(current, startNow),
          startIp: meta.ip,
          startUserAgent: meta.userAgent,
          questions: {
            create: questions.map((question, displayOrder) => ({
              examQuestionId: question.id,
              displayOrder,
              optionOrders: {
                create: (question.shuffleOptions
                  ? shuffleKeepingFixed(question.options, (items) => this.shuffle(items))
                  : [...question.options].sort((a, b) => a.position - b.position)
                ).map((option, optionOrder) => ({
                  examOptionId: option.id,
                  displayOrder: optionOrder,
                })),
              },
              answer: { create: { revision: 0, flagged: false } },
            })),
          },
        },
        });
      });
      return this.view(attempt.id, studentId, meta);
    } catch (error) {
      if (String(error).includes('Unique constraint')) {
        const raced = await this.prisma.attempt.findFirst({
          where: { examId, studentId, status: 'IN_PROGRESS' },
          orderBy: { attemptNumber: 'desc' },
        });
        if (raced) return this.view(raced.id, studentId, meta);
      }
      throw error;
    }
  }

  /**
   * Lượt đang làm của sinh viên trong kỳ thi (sau khi chốt nếu quá hạn), hoặc null.
   */
  private async inProgressView(examId: string, studentId: string, meta: RequestMeta) {
    const existing = await this.prisma.attempt.findFirst({
      where: { examId, studentId, status: 'IN_PROGRESS' },
      orderBy: { attemptNumber: 'desc' },
    });
    if (!existing) return null;
    await this.finalizeIfExpired(existing.id, studentId);
    const active = await this.prisma.attempt.findUnique({ where: { id: existing.id }, include: { exam: { select: { allowedCidrs: true, frozenAt: true } } } });
    if (active?.status !== 'IN_PROGRESS') return null;
    await this.checkDevice(existing.id, studentId, meta, 'read');
    this.assertNotFrozen(active.exam);
    this.signals.assertAdmission(active.exam, meta);
    await this.signals.onResume(existing.id, meta);
    return this.view(existing.id, studentId, meta);
  }

  /** Kiểm tra ngoài giao dịch ghi bài để tín hiệu bị chặn vẫn được lưu khi trả 409. */
  async checkDevice(id: string, studentId: string, meta: RequestMeta, mode: 'read' | 'open' | 'write') {
    // Lời gọi nội bộ không có HTTP request. Controller luôn truyền hash hoặc null.
    if (meta.deviceHash === undefined) return;
    const select = { id: true, status: true, deviceHash: true, startedAt: true, startUserAgent: true } as const;
    const where = { id, studentId };
    let attempt = await this.prisma.attempt.findFirst({ where, select });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');
    if (mode !== 'write' && attempt.status !== 'IN_PROGRESS') return;
    if (mode === 'open' && !attempt.deviceHash) {
      if (!meta.deviceHash) throw requireDeviceCookie();
      await this.prisma.attempt.updateMany({
        where: { ...where, status: 'IN_PROGRESS', deviceHash: null },
        data: { deviceHash: meta.deviceHash, clientInstanceId: null },
      });
      attempt = await this.prisma.attempt.findFirstOrThrow({ where, select });
      if (attempt.status !== 'IN_PROGRESS') return;
    }
    if (attempt.deviceHash && attempt.deviceHash === meta.deviceHash) return;
    if (!attempt.deviceHash) {
      if (mode === 'read') return;
      throw requireDeviceCookie();
    }
    if (attempt.status === 'IN_PROGRESS') await this.signals.record(this.prisma, id, 'CONCURRENT_CLIENT', 'other-device', meta, { reason: 'OTHER_DEVICE' });
    throw otherDevice(attempt);
  }

  private async openTab(id: string, studentId: string, meta: RequestMeta) {
    if (!meta.tabId) return;
    const tabId = meta.tabId;
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lock(tx, id, studentId);
      if (locked.status !== 'IN_PROGRESS' || locked.clientInstanceId === tabId) return;
      const current = await tx.attempt.findUniqueOrThrow({ where: { id }, select: { lastHeartbeatAt: true, exam: { select: { proctoringLevel: true } } } });
      if (locked.clientInstanceId && current.exam.proctoringLevel !== 'OFF') {
        const live = current.lastHeartbeatAt && Date.now() - current.lastHeartbeatAt.getTime() < 30_000;
        await this.signals.record(tx, id, live ? 'CONCURRENT_CLIENT' : 'RESUMED_SESSION', `tab:${tabId}`, meta);
      }
      await tx.attempt.update({ where: { id }, data: { clientInstanceId: tabId, lastHeartbeatAt: new Date() } });
    });
  }

  async view(id: string, studentId: string, meta: RequestMeta = NO_META) {
    await this.finalizeIfExpired(id, studentId);
    await this.checkDevice(id, studentId, meta, 'open');
    await this.openTab(id, studentId, meta);
    return this.loadView(id, studentId);
  }

  async questions(id: string, studentId: string, meta: RequestMeta) {
    await this.checkDevice(id, studentId, meta, 'write');
    await this.finalizeIfExpired(id, studentId);
    const access = await this.prisma.attempt.findFirst({
      where: { id, studentId }, select: { status: true, clientInstanceId: true, exam: { select: { frozenAt: true } } },
    });
    if (!access) throw new NotFoundException('Không tìm thấy bài làm');
    assertAttemptTab(access.clientInstanceId, meta.tabId);
    if (access.status !== 'IN_PROGRESS') throw new ConflictException('Bài thi đã kết thúc');
    this.assertNotFrozen(access.exam);
    const view = await this.loadView(id, studentId);
    if (view.status !== 'IN_PROGRESS') throw new ConflictException('Bài thi đã kết thúc');
    this.assertNotFrozen({ frozenAt: view.frozen_at });
    await this.signals.record(this.prisma, id, 'QUESTIONS_DELIVERED', `questions:${Math.floor(Date.now() / 5_000)}`, meta);
    return { questions: view.questions };
  }

  private async loadView(id: string, studentId: string) {
    const attempt = await this.prisma.attempt.findFirst({
      where: { id, studentId },
      include: {
        exam: { select: { frozenAt: true, title: true, proctoringLevel: true, requireFullscreen: true, blockCopyPaste: true, maxTabSwitches: true, autoSubmitOnLimit: true, awayThresholdSec: true, idleThresholdSec: true, idleNudge: true } },
        student: { select: { displayName: true } },
        questions: {
          orderBy: { displayOrder: 'asc' },
          include: {
            examQuestion: true,
            answer: true,
            optionOrders: {
              orderBy: { displayOrder: 'asc' },
              include: { examOption: { select: { id: true, content: true, contentHtml: true } } },
            },
          },
        },
      },
    });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');
    return {
      attempt_id: attempt.id,
      exam_title: attempt.exam.title,
      student_name: attempt.student.displayName,
      attempt_number: attempt.attemptNumber,
      status: attempt.status,
      server_time: (await this.dbNow(this.prisma)).toISOString(),
      deadline_at: attempt.deadlineAt,
      frozen: isFrozen(attempt.exam),
      frozen_at: attempt.exam.frozenAt,
      frozen_seconds_total: attempt.frozenSecondsTotal,
      // Chính sách giám sát (không chứa dữ liệu nhạy cảm); client dùng để bật bộ theo dõi và hiển thị quy chế.
      proctoring: {
        level: attempt.exam.proctoringLevel,
        require_fullscreen: attempt.exam.proctoringLevel !== 'OFF' && attempt.exam.requireFullscreen,
        block_copy_paste: attempt.exam.blockCopyPaste,
        max_tab_switches: attempt.exam.maxTabSwitches,
        auto_submit_on_limit: attempt.exam.autoSubmitOnLimit,
        away_threshold_sec: attempt.exam.awayThresholdSec,
        idle_threshold_sec: attempt.exam.idleThresholdSec,
        idle_nudge: attempt.exam.idleNudge,
        single_device: true,
        leave_count: attempt.leaveCount,
      },
      questions: attempt.questions.map((item) => ({
        attempt_question_id: item.id,
        content: item.examQuestion.content,
        content_html: item.examQuestion.contentHtml ?? null,
        display_order: item.displayOrder,
        options: item.optionOrders.map((order) => ({
          id: order.examOption.id,
          content: order.examOption.content,
          content_html: order.examOption.contentHtml ?? null,
          display_order: order.displayOrder,
        })),
        selected_option_id: item.answer?.selectedExamOptionId ?? null,
        revision: item.answer?.revision ?? 0,
        flagged: item.answer?.flagged ?? false,
        time_spent_seconds: item.timeSpentSeconds,
      })),
    };
  }

  async recordTime(
    attemptId: string,
    attemptQuestionId: string,
    studentId: string,
    seconds: number,
    meta: RequestMeta = NO_META,
  ) {
    await this.checkDevice(attemptId, studentId, meta, 'write');
    // Thường chạy song song với lưu đáp án/nộp bài trên cùng bài làm: thử lại khi giao dịch bị xung đột.
    return retryOnTransactionConflict(() => this.prisma.$transaction(
      async (tx) => {
        const attempt = await this.lock(tx, attemptId, studentId);
        if (meta.deviceHash !== undefined) assertAttemptTab(attempt.clientInstanceId ?? null, meta.tabId);
        this.assertNotFrozen(attempt);
        const now = await this.dbNow(tx);
        if (attempt.status !== 'IN_PROGRESS' || isExpired(attempt.deadlineAt, attempt, now)) {
          throw new ConflictException('Bài thi đã kết thúc');
        }
        const question = await tx.attemptQuestion.findFirst({
          where: { id: attemptQuestionId, attemptId },
          select: { id: true },
        });
        if (!question) throw new NotFoundException('Không tìm thấy câu trong bài làm');
        const updated = await tx.attemptQuestion.update({
          where: { id: attemptQuestionId },
          data: { timeSpentSeconds: { increment: seconds } },
          select: { timeSpentSeconds: true },
        });
        return { time_spent_seconds: updated.timeSpentSeconds };
      },
      { isolationLevel: ATTEMPT_ISOLATION },
    ));
  }

  async save(attemptId: string, attemptQuestionId: string, studentId: string, dto: SaveAnswerDto, meta: RequestMeta = NO_META, clientInstanceId?: string) {
    await this.checkDevice(attemptId, studentId, meta, 'write');
    // Lưu đáp án chạy liên tục và tranh chấp với ghi thời gian/nộp bài: thử lại khi giao dịch xung đột.
    const result = await retryOnTransactionConflict(() => this.prisma.$transaction(
      async (tx) => {
        const attempt = await this.lock(tx, attemptId, studentId);
        this.assertNotFrozen(attempt);
        const now = await this.dbNow(tx);
        if (attempt.status !== 'IN_PROGRESS') throw new ConflictException('Bài thi đã được nộp');
        assertAttemptTab(attempt.clientInstanceId ?? null, meta.tabId ?? clientInstanceId);
        if (isExpired(attempt.deadlineAt, attempt, now)) {
          // Trả về thay vì ném lỗi: ném lỗi trong callback sẽ rollback luôn việc chốt bài vừa làm.
          await this.finalizeLocked(tx, attempt, 'AUTO_SUBMITTED', now);
          return { expired: true as const };
        }
        const question = await tx.attemptQuestion.findFirst({
          where: { id: attemptQuestionId, attemptId },
          include: { answer: true },
        });
        if (!question?.answer) throw new BadRequestException('Câu hỏi không thuộc snapshot bài làm');
        if (dto.selected_option_id) {
          const valid = await tx.attemptOptionOrder.findUnique({
            where: {
              attemptQuestionId_examOptionId: {
                attemptQuestionId,
                examOptionId: dto.selected_option_id,
              },
            },
          });
          if (!valid) throw new BadRequestException('Phương án không thuộc câu hỏi này');
        }
        const answer = question.answer;
        if (dto.revision < answer.revision) throw new ConflictException('Revision đã cũ');
        if (dto.revision === answer.revision) {
          if (
            answer.selectedExamOptionId === dto.selected_option_id &&
            answer.flagged === dto.flagged
          )
            return { revision: answer.revision, saved_at: answer.savedAt };
          throw new ConflictException('Cùng revision nhưng nội dung khác');
        }
        if (dto.revision !== answer.revision + 1)
          throw new ConflictException('Revision phải tăng tuần tự');
        const saved = await tx.attemptAnswer.update({
          where: { attemptQuestionId },
          data: {
            selectedExamOptionId: dto.selected_option_id,
            flagged: dto.flagged,
            revision: dto.revision,
          },
        });
        await this.signals.onAnswerSaved(tx, attemptId, attemptQuestionId, dto.selected_option_id, dto.revision, meta, now);
        return { revision: saved.revision, saved_at: saved.savedAt };
      },
      { isolationLevel: ATTEMPT_ISOLATION },
    ));
    if ('expired' in result) throw new ConflictException('Đã hết thời gian làm bài');
    return result;
  }

  /** forced: thu bài do vi phạm giới hạn rời bài thi (luôn AUTO_SUBMITTED). */
  async submit(id: string, studentId: string, forced = false, meta: RequestMeta = NO_META) {
    if (!forced) await this.checkDevice(id, studentId, meta, 'write');
    // Nộp bài không được thất bại chỉ vì trùng thời điểm với lần ghi thời gian/lưu đáp án: thử lại khi xung đột.
    return retryOnTransactionConflict(() => this.prisma.$transaction(
      async (tx) => {
        const attempt = await this.lock(tx, id, studentId);
        if (!forced && meta.deviceHash !== undefined && attempt.status === 'IN_PROGRESS') assertAttemptTab(attempt.clientInstanceId ?? null, meta.tabId);
        this.assertNotFrozen(attempt);
        if (attempt.status !== 'IN_PROGRESS')
          return {
            status: attempt.status,
            submitted_at: (await tx.attempt.findUnique({ where: { id } }))?.submittedAt,
          };
        const now = await this.dbNow(tx);
        const status = forced || isExpired(attempt.deadlineAt, attempt, now) ? 'AUTO_SUBMITTED' : 'SUBMITTED';
        const result = await this.finalizeLocked(tx, attempt, status, now);
        return { status: result.status, submitted_at: result.submittedAt };
      },
      { isolationLevel: ATTEMPT_ISOLATION },
    ));
  }

  async finalizeIfExpired(id: string, studentId: string) {
    await this.prisma.$transaction(async tx => {
      const attempt = await this.lock(tx, id, studentId);
      const now = await this.dbNow(tx);
      if (attempt.status === 'IN_PROGRESS' && isExpired(attempt.deadlineAt, attempt, now))
        await this.finalizeLocked(tx, attempt, 'AUTO_SUBMITTED', now);
    });
  }

  async finalizeLocked(
    tx: Prisma.TransactionClient,
    attempt: LockedAttempt,
    status: 'SUBMITTED' | 'AUTO_SUBMITTED',
    now: Date,
    force = false,
  ) {
    if (!force) {
      const exam = await tx.exam.findUniqueOrThrow({ where: { id: attempt.examId }, select: { frozenAt: true } });
      this.assertNotFrozen(exam);
    }
    const questions = await tx.attemptQuestion.findMany({
      where: { attemptId: attempt.id },
      include: { examQuestion: true, answer: { include: { selectedExamOption: true } } },
    });
    let correctCount = 0;
    let earned = new Prisma.Decimal(0);
    let total = new Prisma.Decimal(0);
    for (const item of questions) {
      total = total.add(item.examQuestion.weight);
      const correct = Boolean(item.answer?.selectedExamOption?.isCorrect);
      const itemEarned = correct ? item.examQuestion.weight : new Prisma.Decimal(0);
      if (correct) {
        correctCount++;
        earned = earned.add(itemEarned);
      }
      await tx.attemptQuestion.update({
        where: { id: item.id },
        data: { earnedWeight: itemEarned },
      });
    }
    const score = total.isZero()
      ? new Prisma.Decimal(0)
      : earned.div(total).mul(10).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
    const updated = await tx.attempt.update({
      where: { id: attempt.id },
      data: {
        status,
        submittedAt: now,
        correctCount,
        rawEarnedWeight: earned,
        totalWeight: total,
        score,
      },
    });
    const exam = await tx.exam.findUniqueOrThrow({ where: { id: attempt.examId }, select: { title: true } });
    await notifyAttemptRecorded(tx, { id: attempt.id, examId: attempt.examId, studentId: attempt.studentId, status, submittedAt: now }, exam.title);
    return updated;
  }

  private assertNotFrozen(exam: { frozenAt?: Date | null }) {
    if (isFrozen(exam)) throw new HttpException({ code: 'EXAM_FROZEN', message: 'Kỳ thi đang tạm dừng. Hãy chờ kỳ thi tiếp tục.' }, 423);
  }

  async state(id: string, studentId: string, meta: RequestMeta = NO_META) {
    await this.finalizeIfExpired(id, studentId);
    await this.checkDevice(id, studentId, meta, 'read');
    const attempt = await this.prisma.attempt.findFirst({ where: { id, studentId }, include: { exam: { select: { frozenAt: true } } } });
    if (!attempt) throw new NotFoundException('Không tìm thấy bài làm');
    return { status: attempt.status, superseded: attempt.status === 'IN_PROGRESS' && !!attempt.clientInstanceId && !!meta.tabId && attempt.clientInstanceId !== meta.tabId, frozen: isFrozen(attempt.exam), frozen_at: attempt.exam.frozenAt, deadline_at: attempt.deadlineAt, frozen_seconds_total: attempt.frozenSecondsTotal, server_time: (await this.dbNow(this.prisma)).toISOString() };
  }

  private async lock(tx: Prisma.TransactionClient, id: string, studentId: string) {
    const rows = await tx.$queryRaw<
      LockedAttempt[]
    >`SELECT "id", "status", "deadlineAt", "studentId", "examId", "clientInstanceId" FROM "Attempt" WHERE "id" = ${id}::uuid AND "studentId" = ${studentId}::uuid FOR UPDATE`;
    if (!rows[0]) throw new NotFoundException('Không tìm thấy bài làm');
    const exam = await tx.exam.findUniqueOrThrow({ where: { id: rows[0].examId }, select: { frozenAt: true } });
    return { ...rows[0], frozenAt: exam.frozenAt };
  }
  /**
   * Giờ thật của database tại lúc gọi. Phải gọi SAU khi đã lấy khóa dòng: NOW() là thời điểm giao dịch bắt đầu,
   * nên một lần lưu chờ khóa qua hạn nộp vẫn sẽ thấy "chưa hết giờ".
   */
  private async dbNow(tx: Prisma.TransactionClient) {
    const [row] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    return row.now;
  }
  private shuffle<T>(items: T[]) {
    for (let index = items.length - 1; index > 0; index--) {
      const target = randomInt(index + 1);
      [items[index], items[target]] = [items[target], items[index]];
    }
    return items;
  }
}
