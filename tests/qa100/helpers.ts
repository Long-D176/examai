import { expect, type APIRequestContext } from '@playwright/test';
export { login } from '../e2e/helpers';
export const prefix = '/api/v1';
export const password = 'Demo123!';
/** Mật khẩu sau khi kích hoạt cho tài khoản do test tạo; 'Demo123!' của seed bị chính sách mật khẩu phổ biến chặn khi đổi mật khẩu. */
export const userPassword = 'Qa100-User-Pass!';
export async function authenticate(request: APIRequestContext, role = 'admin') {
  const response = await request.post(`${prefix}/auth/login`, { data: { email: `${role}@examai.local`, password } });
  expect(response.status()).toBe(201);
  const body = await response.json();
  return { headers: { 'x-csrf-token': body.csrfToken as string }, user: body.user };
}
