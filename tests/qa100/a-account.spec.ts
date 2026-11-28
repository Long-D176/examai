import { test, expect, request as playwrightRequest } from '@playwright/test';
import { spawn, execSync } from 'node:child_process';
import { adminStory } from './admin-story';
import { authenticate, login, password, prefix, userPassword } from './helpers';
import { database } from './safety';

test('A03 API với giới hạn đăng nhập mặc định trả 429 sau 10 lần sai và không chặn email khác', async () => {
  test.setTimeout(150_000);
  // A second API on 3008 without the suite's THROTTLE_LOGIN_LIMIT override, so the shipped default is what is tested.
  const child = spawn(process.execPath, ['tests/qa100/server.mjs', 'api'], {
    env: { ...process.env, DATABASE_URL: database, QA100_API_PORT: '3008', QA100_DEFAULT_THROTTLE: '1' }, stdio: 'ignore', windowsHide: true,
  });
  const api = await playwrightRequest.newContext({ baseURL: 'http://127.0.0.1:3008' });
  try {
    await expect.poll(async () => (await api.get(`${prefix}/health/live`).catch(() => null))?.status() ?? 0, { timeout: 90_000, intervals: [1000] }).toBe(200);
    const target = `a03-${Date.now()}@test.local`;
    const statuses: number[] = [];
    for (let n = 0; n < 11; n++) statuses.push((await api.post(`${prefix}/auth/login`, { data: { email: target, password: 'wrong-password' } })).status());
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses[10]).toBe(429);
    const limited = await api.post(`${prefix}/auth/login`, { data: { email: target, password: 'wrong-password' } });
    expect(limited.status()).toBe(429);
    const body = JSON.stringify(await limited.json());
    expect(body).not.toMatch(/stack|ThrottlerException/);
    // A different account from the same IP keeps its own bucket.
    expect((await api.post(`${prefix}/auth/login`, { data: { email: 'student@examai.local', password } })).status()).toBe(201);
  } finally {
    await api.dispose();
    if (child.pid) try { execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' }); } catch { child.kill(); }
  }
});

test('A07 hồ sơ ba vai trò hiển thị đúng và đồng bộ khi admin cập nhật', async ({ page, request }) => {
  const story = await adminStory(request, 'a07');
  const student = story.students[0];
  // Lecturer and student see their own facts on the profile page.
  await login(page, 'lecturer@examai.local');
  await page.goto('/lecturer/profile?tab=info');
  await expect(page.locator('.profile-facts')).toContainText('lecturer@examai.local');
  await login(page, student.email, userPassword);
  await page.goto('/student/profile?tab=info');
  const facts = page.locator('.profile-facts');
  await expect(facts).toContainText(student.email);
  await expect(facts).toContainText(`${story.stamp}-SV0`.toUpperCase());
  await expect(facts).toContainText(story.groups[0].code);
  // Admin has no self-service page by design; their identity is shown in the shell and /auth/me.
  const admin = await authenticate(request);
  const me = await (await request.get(`${prefix}/auth/me`)).json();
  expect(me.user.email).toBe('admin@examai.local');
  // Admin edits name, student code and administrative class; the student's views follow.
  const renamed = `Sinh viên đổi tên ${story.stamp}`;
  expect((await request.patch(`${prefix}/users/${student.id}`, { headers: admin.headers, data: { displayName: renamed } })).status()).toBe(200);
  expect((await request.put(`${prefix}/admin/students/${student.id}/profile`, { headers: admin.headers, data: { studentCode: `${story.stamp}-moi`, administrativeClassId: story.groups[1].id } })).status()).toBe(200);
  await page.reload();
  await expect(page.locator('.profile-detail h2')).toHaveText(renamed);
  await expect(facts).toContainText(`${story.stamp}-MOI`.toUpperCase());
  await expect(facts).toContainText(story.groups[1].code);
  await expect(page.locator('.sidebar-identity strong')).toHaveText(renamed);
  const studentMe = await (await page.request.get(`${prefix}/auth/me`)).json();
  expect(studentMe.user.displayName).toBe(renamed);
  await login(page, 'admin@examai.local');
  await expect(page.locator('.sidebar-identity strong')).not.toBeEmpty();
  await page.screenshot({ path: 'test-results/qa100/screenshots/a07-admin-shell.png' });
});
