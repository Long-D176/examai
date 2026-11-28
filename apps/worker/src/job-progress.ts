/** Hạn tính theo lượt nhận job; slot đang chạy được chờ hoàn tất và lưu an toàn. */
export function jobBudget(value?: string) {
  const n = Number(value ?? 600_000);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 600_000;
}

export class JobProgress {
  private readonly completed: Set<number>;
  private readonly failed = new Set<number>();
  budgetExceeded = false;
  constructor(readonly total: number, done: Iterable<number>, private readonly deadline: number) {
    this.completed = new Set(done);
  }
  canStart(now = Date.now()) {
    if (now >= this.deadline) this.budgetExceeded = true;
    return !this.budgetExceeded;
  }
  record(slot: number, success: boolean) {
    this.completed.add(slot);
    if (success) this.failed.delete(slot);
    else this.failed.add(slot);
  }
  snapshot() { return { done: this.completed.size, failed: this.failed.size, total: this.total }; }
}
