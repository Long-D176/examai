import { expect, type APIRequestContext } from '@playwright/test';

/** Fixture tài khoản do admin tạo phải đi qua API đổi mật khẩu và đăng nhập lại. */
export async function activateCreatedUser(request: APIRequestContext, email: string, initialPassword: string, password: string) {
  const login = await request.post('/api/v1/auth/login', { data: { email, password: initialPassword } });
  expect(login.status()).toBe(201);
  const session = await login.json();
  expect(session.user.mustChangePassword).toBe(true);
  const changed = await request.post('/api/v1/auth/change-password', {
    headers: { 'x-csrf-token': session.csrfToken },
    data: { currentPassword: initialPassword, newPassword: password, confirmPassword: password },
  });
  expect(changed.ok()).toBe(true);
  const relogin = await request.post('/api/v1/auth/login', { data: { email, password } });
  expect(relogin.status()).toBe(201);
  const body = await relogin.json();
  expect(body.user.mustChangePassword).toBe(false);
  return { headers: { 'x-csrf-token': body.csrfToken as string }, user: body.user };
}
