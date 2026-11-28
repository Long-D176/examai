import { test, expect } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { authenticate, login, password, prefix, userPassword } from './helpers';
import { assertTestDatabase } from './safety';

test('A06 thiếu hoặc sai CSRF bị chặn ở mọi module có endpoint ghi', async ({ request }) => {
  const id = '00000000-0000-4000-8000-000000000001';
  const groups = [
    { role: 'admin', paths: ['/auth/logout', '/users', '/subjects'] },
    { role: 'lecturer', paths: ['/questions', '/imports/preview', '/knowledge/documents', '/ai/jobs', '/exams', `/exams/${id}/publish-results`] },
    { role: 'student', paths: [`/exams/${id}/attempts`, `/attempts/${id}/events`] },
  ];
  for (const group of groups) {
    await authenticate(request, group.role);
    for (const path of group.paths) for (const headers of [{}, { 'x-csrf-token': 'invalid-csrf' }]) {
      const response = await request.post(`${prefix}${path}`, { headers, data: {} });
      expect(response.status(), `${group.role} POST ${path}`).toBe(403);
      expect((await response.json()).message).toMatch(/CSRF/i);
    }
  }
});

test('A01 đăng nhập UI ba vai trò và lỗi không tiết lộ tài khoản', async ({ page, request }) => {
  for (const role of ['admin', 'lecturer', 'student']) {
    await login(page, `${role}@examai.local`);
    const me = await page.request.get(`${prefix}/auth/me`);
    expect((await me.json()).user.role).toBe(role === 'admin' ? 'TECHNICIAN' : role.toUpperCase());
    await page.screenshot({ path: `test-results/qa100/screenshots/a01-${role}.png` });
    const wrong = await request.post(`${prefix}/auth/login`, { data: { email: `${role}@examai.local`, password: 'incorrect-password' } });
    const absent = await request.post(`${prefix}/auth/login`, { data: { email: `absent-${role}@examai.local`, password: 'incorrect-password' } });
    expect(wrong.status()).toBe(401); expect(absent.status()).toBe(401);
    expect((await wrong.json()).message).toEqual((await absent.json()).message);
  }
});

test('A02 cookie bảo vệ phiên, đăng xuất và hết hạn trả 401', async ({ page, request }) => {
  await login(page, 'student@examai.local');
  const session = (await page.context().cookies()).find(cookie => cookie.name === 'examai_session');
  expect(session?.httpOnly).toBe(true); expect(session?.sameSite).toBe('Lax');
  const csrf = (await page.context().cookies()).find(cookie => cookie.name === 'examai_csrf')!;
  expect((await page.request.post(`${prefix}/auth/logout`, { headers: { 'x-csrf-token': csrf.value } })).status()).toBe(201);
  expect((await page.request.get(`${prefix}/auth/me`)).status()).toBe(401);
  const actor = await authenticate(request, 'student');
  assertTestDatabase(); const db = new PrismaClient();
  try { await db.session.updateMany({ where: { userId: actor.user.id }, data: { expiresAt: new Date(Date.now() - 1000) } }); }
  finally { await db.$disconnect(); }
  expect((await request.get(`${prefix}/auth/me`)).status()).toBe(401);
});

test('A05 đổi mật khẩu thu hồi phiên, mật khẩu cũ và mật khẩu yếu bị từ chối', async ({ request }) => {
  // Dùng tài khoản riêng: chính sách chặn 'Demo123!' khi đổi mật khẩu nên không thể trả tài khoản seed về mật khẩu cũ.
  const admin = await authenticate(request);
  const email = `a05-${Date.now()}@test.local`;
  const initial = `${password}Initial`;
  expect((await request.post(`${prefix}/users`, { headers: admin.headers, data: { email, displayName: 'Sinh viên A05', role: 'STUDENT', password: initial, studentCode: `A05-${Date.now()}` } })).status()).toBe(201);
  const first = await request.post(`${prefix}/auth/login`, { data: { email, password: initial } });
  expect(first.status()).toBe(201);
  const headers = { 'x-csrf-token': (await first.json()).csrfToken as string };
  const change = (newPassword: string, currentPassword = initial) => request.post(`${prefix}/auth/change-password`, { headers, data: { currentPassword, newPassword, confirmPassword: newPassword } });
  expect((await change('short')).status()).toBe(400);
  // Mật khẩu phổ biến, chỉ chữ số, chứa tên email đều bị chặn.
  for (const weak of [password, '1234567890', `x${email.split('@')[0]}!`]) expect((await change(weak)).status(), weak.length.toString()).toBe(400);
  expect((await change(userPassword)).status()).toBe(201);
  expect((await request.get(`${prefix}/auth/me`)).status()).toBe(401);
  expect((await request.post(`${prefix}/auth/login`, { data: { email, password: initial } })).status()).toBe(401);
  expect((await request.post(`${prefix}/auth/login`, { data: { email, password: userPassword } })).status()).toBe(201);
});

test('A04 khóa thu hồi phiên đang mở, chặn đăng nhập, mở khóa dùng lại', async ({ page, request }) => {
  await login(page, 'student@examai.local');
  const student = (await (await page.request.get(`${prefix}/auth/me`)).json()).user;
  const admin = await authenticate(request);
  expect((await request.patch(`${prefix}/users/${student.id}`, { headers: admin.headers, data: { status: 'LOCKED' } })).status()).toBe(200);
  expect((await page.request.get(`${prefix}/auth/me`)).status()).toBe(401);
  expect((await page.request.post(`${prefix}/auth/login`, { data: { email: student.email, password } })).status()).toBe(401);
  expect((await request.patch(`${prefix}/users/${student.id}`, { headers: admin.headers, data: { status: 'ACTIVE' } })).status()).toBe(200);
  // The old session must remain revoked even after unlocking.
  expect((await page.request.get(`${prefix}/auth/me`)).status()).toBe(401);
  await login(page, student.email);
  expect((await page.request.get(`${prefix}/auth/me`)).status()).toBe(200);
});
