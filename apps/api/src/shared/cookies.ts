/** Tên cookie thống nhất cho mọi thao tác với phiên. */
export function cookieNames() {
  const prefix = process.env.COOKIE_SECURE === 'true' ? '__Host-' : '';
  return { session: prefix + 'examai_session', csrf: prefix + 'examai_csrf' };
}
export function cookieOptions() {
  return { secure: process.env.COOKIE_SECURE === 'true', sameSite: 'lax' as const, path: '/' };
}
