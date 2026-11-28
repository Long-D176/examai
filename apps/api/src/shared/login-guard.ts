import { HttpException, HttpStatus } from '@nestjs/common';
import { hash } from 'argon2';
import { randomBytes } from 'node:crypto';

function positive(value: string | undefined, fallback: number) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : fallback;
}

/**
 * Giới hạn số lần nhập sai theo tài khoản, bất kể IP: throttle theo IP+email không chặn được việc dò một tài khoản từ
 * nhiều IP (botnet, dải IPv6). Áp cho cả email không tồn tại để 429 không lộ email nào có tài khoản.
 * Ngưỡng cao (mặc định 20 lần/15 phút) để một bạn cùng lớp cố tình nhập sai khó làm thí sinh bị chặn; lưu trong bộ
 * nhớ một API như throttler, nên restart sẽ xóa bộ đếm.
 */
export class AccountLoginLimiter {
  private readonly entries = new Map<string, { count: number; first: number }>();
  constructor(
    private readonly limit = positive(process.env.LOGIN_ACCOUNT_FAILURE_LIMIT, 20),
    private readonly windowMs = positive(process.env.LOGIN_ACCOUNT_WINDOW_MS, 15 * 60_000),
    private readonly maxEntries = 50_000,
  ) {}

  private current(key: string, now: number) {
    const entry = this.entries.get(key);
    if (entry && now - entry.first >= this.windowMs) { this.entries.delete(key); return undefined; }
    return entry;
  }

  /** Gọi trước khi kiểm mật khẩu: tài khoản đã vượt ngưỡng thì từ chối, kể cả khi lần này nhập đúng. */
  assertAllowed(key: string, now = Date.now()) {
    if ((this.current(key, now)?.count ?? 0) >= this.limit)
      throw new HttpException('Tài khoản tạm thời bị chặn đăng nhập do nhập sai nhiều lần', HttpStatus.TOO_MANY_REQUESTS);
  }

  recordFailure(key: string, now = Date.now()) {
    const entry = this.current(key, now);
    if (entry) { entry.count++; return; }
    if (this.entries.size >= this.maxEntries) this.prune(now);
    this.entries.set(key, { count: 1, first: now });
  }

  reset(key: string) { this.entries.delete(key); }

  private prune(now: number) {
    for (const [key, entry] of this.entries) if (now - entry.first >= this.windowMs) this.entries.delete(key);
    // Vẫn đầy (đang bị dò ồ ạt): bỏ mục cũ nhất theo thứ tự chèn để bộ nhớ có giới hạn.
    for (const key of this.entries.keys()) {
      if (this.entries.size < this.maxEntries) break;
      this.entries.delete(key);
    }
  }
}

export const loginLimiter = new AccountLoginLimiter();

let dummy: Promise<string> | undefined;
/** Hash giả để email không tồn tại vẫn chạy argon2 đúng một lần: thời gian phản hồi không lộ email nào có tài khoản. */
export function dummyPasswordHash() {
  dummy ??= hash(randomBytes(16).toString('hex'));
  return dummy;
}
