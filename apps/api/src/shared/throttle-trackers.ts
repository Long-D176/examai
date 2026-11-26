import { cookieNames } from './cookies';
import { createHash } from 'node:crypto';

type TrackedRequest = { cookies?: Record<string, unknown>; ip?: string; path?: string; originalUrl?: string; body?: unknown };

/** IP của client (Express đã xử lý trust proxy nếu được cấu hình). */
export function ipTracker(request: TrackedRequest) {
  return `ip:${request.ip ?? 'unknown'}`;
}

/**
 * Giới hạn "default" đếm theo phiên đăng nhập: cả phòng thi thường chung một IP (NAT của trường), đếm theo IP
 * thì 40 sinh viên tự lưu mỗi 10 giây đã vượt 120 request/phút và bị 429 giữa giờ thi.
 * Đăng nhập đếm theo IP + email (bỏ qua cookie, nên cookie giả không lách được); request chưa có phiên đếm theo IP.
 * Cookie giả trên các route khác chỉ nhận 401; giới hạn "network" theo IP chặn việc làm ngập bằng cách này.
 */
export function sessionOrIpTracker(request: TrackedRequest) {
  const session = request.cookies?.[cookieNames().session];
  const path = request.originalUrl ?? request.path ?? '';
  if (/\/auth\/login(?:\?|$)/.test(path)) {
    const email = (request.body as { email?: unknown } | undefined)?.email;
    return `${ipTracker(request)}:login:${typeof email === 'string' ? email.trim().toLowerCase() : ''}`;
  }
  if (typeof session !== 'string' || !session) return ipTracker(request);
  return `session:${createHash('sha256').update(session).digest('hex')}`;
}
