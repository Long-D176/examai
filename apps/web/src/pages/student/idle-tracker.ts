/**
 * Đo thời gian không thao tác (nhóm A2 trong docs/ANTI_CHEAT_PLAN.md) — thuần, không đụng DOM để kiểm thử được.
 * Chỉ tính khi trang đang hiển thị VÀ có focus: rời tab đã được ghi bằng TAB_HIDDEN/WINDOW_BLUR.
 */
export type IdleEvent =
  | { type: 'INPUT_IDLE'; idleMs: number; questionId?: string }
  | { type: 'MOUSE_STILL'; idleMs: number; questionId?: string }
  | { type: 'IDLE_THEN_ANSWER'; idleMs: number; questionId?: string }
  | { type: 'IDLE_NUDGE_SHOWN'; idleMs: number; questionId?: string };

export type IdleOptions = {
  /** ngưỡng tối thiểu (giây) */
  thresholdSec: number;
  /** hiện nhắc sau khoảng này (giây); null = tắt */
  nudgeAfterSec: number | null;
  /** máy cảm ứng: nâng ngưỡng */
  coarsePointer?: boolean;
};

/** Không tính 10 giây đầu sau khi chuyển câu: thí sinh đang đọc đề. */
export const READING_GRACE_MS = 10_000;
/** Trả lời trong khoảng này sau khi hết đứng yên thì ghi IDLE_THEN_ANSWER. */
export const ANSWER_AFTER_IDLE_MS = 5_000;

export class IdleTracker {
  private lastInput: number;
  private lastMouse: number;
  private questionSince: number;
  private questionId?: string;
  private wordCount = 0;
  private idleStart: number | null = null;
  private mouseStillStart: number | null = null;
  private lastIdleEnd: { at: number; idleMs: number } | null = null;
  private nudged = false;
  private paused = false;

  constructor(private readonly options: IdleOptions, now: number) {
    this.lastInput = now; this.lastMouse = now; this.questionSince = now;
  }

  /** Ngưỡng theo độ dài câu: max(ngưỡng cấu hình, số từ / 3 từ mỗi giây); ×1.5 với máy cảm ứng. */
  thresholdMs() {
    const base = Math.max(this.options.thresholdSec, this.wordCount / 3) * 1000;
    return this.options.coarsePointer ? base * 1.5 : base;
  }

  setQuestion(questionId: string | undefined, wordCount: number, now: number) {
    this.questionId = questionId; this.wordCount = wordCount; this.questionSince = now;
  }

  /** Tạm dừng khi tab ẩn / mất focus / mở hộp thoại nộp bài; tiếp tục thì đặt lại mốc để không cộng dồn thời gian rời đi. */
  setPaused(paused: boolean, now: number) {
    if (paused === this.paused) return;
    this.paused = paused;
    this.idleStart = null; this.mouseStillStart = null; this.nudged = false;
    if (!paused) { this.lastInput = now; this.lastMouse = now; }
  }

  /** Có thao tác: trả về sự kiện kết thúc đứng yên (nếu có). */
  input(kind: 'mouse' | 'other', now: number): IdleEvent[] {
    const events: IdleEvent[] = [];
    if (this.idleStart !== null) {
      const idleMs = now - this.idleStart;
      events.push({ type: 'INPUT_IDLE', idleMs, questionId: this.questionId });
      this.lastIdleEnd = { at: now, idleMs };
    } else if (kind === 'mouse' && this.mouseStillStart !== null) {
      events.push({ type: 'MOUSE_STILL', idleMs: now - this.mouseStillStart, questionId: this.questionId });
    }
    this.idleStart = null; this.nudged = false;
    this.lastInput = now;
    if (kind === 'mouse') { this.lastMouse = now; this.mouseStillStart = null; }
    return events;
  }

  /** Gọi mỗi giây. */
  tick(now: number): IdleEvent[] {
    if (this.paused) return [];
    const events: IdleEvent[] = [];
    const threshold = this.thresholdMs();
    const from = Math.max(this.lastInput, this.questionSince + READING_GRACE_MS);
    if (this.idleStart === null && now - from >= threshold) this.idleStart = from;
    const mouseFrom = Math.max(this.lastMouse, this.questionSince + READING_GRACE_MS);
    if (this.idleStart === null && this.mouseStillStart === null && now - mouseFrom >= threshold) this.mouseStillStart = mouseFrom;
    if (this.idleStart !== null && !this.nudged && this.options.nudgeAfterSec !== null && now - this.idleStart >= this.options.nudgeAfterSec * 1000) {
      this.nudged = true;
      events.push({ type: 'IDLE_NUDGE_SHOWN', idleMs: now - this.idleStart, questionId: this.questionId });
    }
    return events;
  }

  /** Đang đứng yên đủ lâu để hiện nhắc. */
  get nudging() { return this.nudged; }

  answered(questionId: string, now: number): IdleEvent[] {
    const end = this.lastIdleEnd;
    if (!end || now - end.at > ANSWER_AFTER_IDLE_MS) return [];
    this.lastIdleEnd = null;
    return [{ type: 'IDLE_THEN_ANSWER', idleMs: end.idleMs, questionId }];
  }
}
