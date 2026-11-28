import { test, expect } from '@playwright/test';
import { adminStory } from './admin-story';
import { authenticate, login, prefix, userPassword } from './helpers';
import { createStoryExam } from './story';

test('S01 thí sinh chỉ thấy kỳ thi đủ điều kiện và trạng thái chưa mở, có thể bắt đầu, đã nộp, đã đóng đúng', async ({ page, request }) => {
  test.setTimeout(120_000);
  const tag = `S01-${Date.now()}`;
  const hour = 3_600_000;
  const open = await createStoryExam(request, `${tag} đang mở`);
  const upcoming = await createStoryExam(request, `${tag} sắp mở`, 1, [1, 2, 3], { opensAt: new Date(Date.now() + hour).toISOString(), closesAt: new Date(Date.now() + 2 * hour).toISOString() });
  const submitted = await createStoryExam(request, `${tag} đã nộp`);
  const closed = await createStoryExam(request, `${tag} đã đóng`);
  const lecturer = await authenticate(request, 'lecturer');
  const draft = await request.post(`${prefix}/exams`, { headers: lecturer.headers, data: { ...{ title: `${tag} bản nháp`, type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', durationSeconds: 900, maxAttempts: 1 },
    subjectId: open.subjectId, semesterId: open.semesterId, opensAt: new Date(Date.now() - 60_000).toISOString(), closesAt: new Date(Date.now() + hour).toISOString() } });
  expect(draft.status()).toBe(201);
  const draftExam = await draft.json();

  const student = await authenticate(request, 'student');
  const started = await request.post(`${prefix}/exams/${submitted.id}/attempts`, { headers: student.headers });
  expect(started.status()).toBe(201);
  const attempt = await started.json();
  expect((await request.post(`${prefix}/attempts/${attempt.attempt_id}/submit`, { headers: student.headers })).status()).toBe(201);
  const admin = await authenticate(request);
  expect((await request.post(`${prefix}/exams/${closed.id}/lifecycle`, { headers: admin.headers, data: { action: 'FORCE', reason: 'QA100 S01 đóng sớm để kiểm tra nhóm đã đóng' } })).status()).toBe(201);

  await authenticate(request, 'student');
  const list = await (await request.get(`${prefix}/my/exams`)).json();
  const mine = list.items.filter((exam: { title: string }) => exam.title.startsWith(tag)).map((exam: { id: string }) => exam.id).sort();
  expect(mine).toEqual([open.id, upcoming.id, submitted.id, closed.id].sort());
  expect((await request.get(`${prefix}/my/exams/${draftExam.id}`)).status()).toBe(404);

  await login(page, 'student@examai.local');
  await page.goto('/student/exams');
  await page.getByLabel('Tìm kỳ thi').fill(tag);
  const card = (title: string) => page.locator('.student-exam-card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
  await expect(page.locator('.student-exam-card')).toHaveCount(4);
  await expect(card(`${tag} đang mở`).locator('.student-exam-action strong')).toHaveText('Có thể bắt đầu');
  await expect(card(`${tag} sắp mở`).locator('.student-exam-action strong')).toHaveText('Chưa mở');
  await expect(card(`${tag} đã nộp`).locator('.student-exam-action strong')).toHaveText('Đã nộp · Chờ kết quả');
  await expect(card(`${tag} đã đóng`).locator('.student-exam-action strong')).toHaveText('Đã đóng · Chưa làm');
  for (const [state, title] of [['SCHEDULED', 'sắp mở'], ['AVAILABLE', 'đang mở'], ['SUBMITTED', 'đã nộp'], ['CLOSED_UNTAKEN', 'đã đóng']]) {
    await page.getByLabel('Trạng thái').selectOption(state);
    await expect(page.locator('.student-exam-card')).toHaveCount(1);
    await expect(card(`${tag} ${title}`)).toBeVisible();
  }
  await page.screenshot({ path: 'test-results/qa100/screenshots/s01-student-exams.png' });

  // A student outside the course section sees none of them, and direct access is refused.
  const outsider = (await adminStory(request, 's01')).students[0];
  await login(page, outsider.email, userPassword);
  const other = await (await page.request.get(`${prefix}/my/exams`)).json();
  expect(other.items.filter((exam: { title: string }) => exam.title.startsWith(tag))).toHaveLength(0);
  expect((await page.request.get(`${prefix}/my/exams/${open.id}`)).status()).toBe(404);
  const csrf = (await page.context().cookies()).find(cookie => cookie.name === 'examai_csrf')!.value;
  expect((await page.request.post(`${prefix}/exams/${open.id}/attempts`, { headers: { 'x-csrf-token': csrf } })).status()).toBe(403);
});
