import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { AuthGuard } from './auth.guard';

describe('Buộc đổi mật khẩu phía server', () => {
  const session = { audience: 'APP', user: { id: 'u', role: 'STUDENT', status: 'ACTIVE', mustChangePassword: true } };
  const prisma = { session: { findFirst: async () => session } };
  function context(controller: string, handler: string) {
    return { switchToHttp: () => ({ getRequest: () => ({ cookies: { examai_session: 'token' } }) }), getClass: () => ({ name: controller }), getHandler: () => ({ name: handler }) } as never;
  }
  it.each(['me', 'logout', 'changePassword'])('cho phép auth/%s', async (handler) => {
    await expect(new AuthGuard(prisma as never).canActivate(context('AuthController', handler))).resolves.toBe(true);
  });
  it.each([['UsersController', 'me'], ['AiController', 'create'], ['AuthController', 'other']])('chặn %s/%s', async (controller, handler) => {
    await expect(new AuthGuard(prisma as never).canActivate(context(controller, handler))).rejects.toMatchObject({ response: { code: 'PASSWORD_CHANGE_REQUIRED' } });
  });
});
