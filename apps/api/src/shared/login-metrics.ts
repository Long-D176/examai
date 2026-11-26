// Chỉ số tổng hợp trong bộ nhớ một API; không lưu email/IP/mật khẩu.
const failures = new Map<number, number>();
export function recordLoginFailure(now = Date.now()) {
  const minute = Math.floor(now / 60_000);
  failures.set(minute, (failures.get(minute) ?? 0) + 1);
  for (const key of failures.keys()) if (key < minute - 4) failures.delete(key);
}
export function loginFailuresLastFiveMinutes(now = Date.now()) {
  const minute = Math.floor(now / 60_000);
  return [...failures].reduce((count, [key, value]) => count + (key > minute - 5 && key <= minute ? value : 0), 0);
}
