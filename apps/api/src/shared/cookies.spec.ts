import { afterEach, expect, it, vi } from 'vitest';
import { AuthController } from '../modules/auth/auth.controller';
import { cookieNames, cookieOptions } from './cookies';
import { CsrfGuard } from './csrf.guard';
import type { ExecutionContext } from '@nestjs/common';

afterEach(() => vi.unstubAllEnvs());
it.each(['false', 'true'])('cookie và xóa cookie dùng cùng chính sách Secure=%s', async (secure) => {
  vi.stubEnv('COOKIE_SECURE', secure);
  const names = cookieNames();
  expect(names.session).toBe((secure === 'true' ? '__Host-' : '') + 'examai_session');
  expect(cookieOptions()).toEqual({ secure: secure === 'true', path: '/', sameSite: 'lax' });
  const logout = vi.fn();
  const controller = new AuthController({ login: vi.fn().mockResolvedValue({ token: 'token', csrf: 'csrf', user: {}, expiresAt: new Date() }), logout } as never);
  const response = { cookie: vi.fn(), clearCookie: vi.fn() };
  await controller.login({ email: 'test@example.local', password: 'test' }, {} as never, response as never);
  expect(response.cookie).toHaveBeenCalledWith(names.session, 'token', expect.objectContaining({ ...cookieOptions(), httpOnly: true }));
  expect(response.cookie.mock.calls[0][2]).not.toHaveProperty('domain');
  await controller.logout({ cookies: { [names.session]: 'token' } } as never, response as never);
  expect(logout).toHaveBeenCalledWith('token');
  expect(response.clearCookie).toHaveBeenCalledWith(names.session, cookieOptions());
  expect(response.clearCookie).toHaveBeenCalledWith(names.csrf, cookieOptions());
});
it('production chỉ chấp nhận cookie CSRF có tiền tố Host', () => {
  vi.stubEnv('COOKIE_SECURE', 'true');
  const context = (cookies: object) => ({ switchToHttp: () => ({ getRequest: () => ({ method: 'POST', cookies, headers: { 'x-csrf-token': 'csrf' } }) }) }) as ExecutionContext;
  expect(() => new CsrfGuard().canActivate(context({ examai_csrf: 'csrf' }))).toThrow();
  expect(new CsrfGuard().canActivate(context({ '__Host-examai_csrf': 'csrf' }))).toBe(true);
});
