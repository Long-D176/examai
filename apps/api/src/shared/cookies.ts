/** Tên cookie thống nhất cho mọi thao tác với phiên. */
export function cookieNames(audience: 'APP' | 'OWNER' = 'APP') {
  const prefix = process.env.COOKIE_SECURE === 'true' ? '__Host-' : '';
  const name = audience === 'OWNER' ? 'examai_owner' : 'examai';
  return { session: prefix + name + '_session', csrf: prefix + name + '_csrf' };
}
export function cookieOptions(audience: 'APP' | 'OWNER' = 'APP') {
  return { secure: process.env.COOKIE_SECURE === 'true', sameSite: audience === 'OWNER' ? 'strict' as const : 'lax' as const, path: '/' };
}
