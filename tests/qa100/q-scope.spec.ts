import { test, expect } from '@playwright/test';
import { adminStory } from './admin-story';
import { authenticate, login, prefix, userPassword } from './helpers';

test('Q07 giảng viên chỉ thấy và sửa câu của môn được phân công, cờ chất lượng và câu tương tự hiển thị', async ({ page, request }) => {
  test.setTimeout(90_000);
  const s = await adminStory(request, 'q07');
  expect((await request.put(`${prefix}/users/${s.lecturer.id}/subjects`, { headers: s.headers, data: { subjectIds: [s.subject.id] } })).status()).toBe(200);
  const login1 = await request.post(`${prefix}/auth/login`, { data: { email: s.lecturer.email, password: userPassword } });
  const owner = { 'x-csrf-token': (await login1.json()).csrfToken as string };
  const make = async (content: string, difficulty = 'EASY') => {
    const response = await request.post(`${prefix}/questions`, { headers: owner, data: { subjectId: s.subject.id, content, difficulty, source: 'qa100-synthetic',
      options: ['Bộ nhớ đệm', 'Thanh ghi', 'Ổ đĩa cứng', 'Bộ nhớ chính'].map((text, j) => ({ content: text, isCorrect: j === 0 })) } });
    expect(response.status(), content).toBe(201);
    return response.json();
  };
  const tag = s.stamp;
  const base = await make(`${tag} Bộ phận nào lưu trữ tạm dữ liệu gần CPU để tăng tốc truy cập?`);
  const twin = await make(`${tag} Bộ phận nào lưu tạm dữ liệu gần CPU nhằm tăng tốc độ truy cập?`);
  const flagged = await make(`${tag} Quan sát hình sau và cho biết bộ phận được đánh dấu là gì?`, 'UNKNOWN');
  // The new lecturer cannot write into a subject they are not assigned to.
  const seedSubject = (await (await request.get(`${prefix}/subjects`)).json()).items.find((x: { code: string }) => x.code !== s.subject.code);
  if (seedSubject) expect((await request.post(`${prefix}/questions`, { headers: owner, data: { subjectId: seedSubject.id, content: `${tag} câu ngoài phạm vi phân công`, difficulty: 'EASY', options: ['A1', 'B1', 'C1', 'D1'].map((t, j) => ({ content: t, isCorrect: j === 0 })) } })).status()).toBe(404);

  const listed = await (await request.get(`${prefix}/questions?search=${encodeURIComponent(tag)}&quality=issues`)).json();
  const issue = listed.items.find((q: { id: string }) => q.id === flagged.id);
  expect(issue.qualityIssues.map((x: { code: string }) => x.code)).toEqual(expect.arrayContaining(['UNKNOWN_DIFFICULTY', 'MISSING_IMAGE']));
  expect(listed.items.some((q: { id: string }) => q.id === base.id)).toBe(false);
  const similar = await (await request.get(`${prefix}/questions/${base.id}/similar`)).json();
  expect(similar.items[0].questionId).toBe(twin.id);

  // Seed lecturer is not assigned to the new subject: no list entry, no read, no edit, no similarity lookup.
  const other = await authenticate(request, 'lecturer');
  const seen = await (await request.get(`${prefix}/questions?search=${encodeURIComponent(tag)}`)).json();
  expect(seen.items).toHaveLength(0);
  expect((await request.get(`${prefix}/questions/${base.id}`)).status()).toBe(404);
  expect((await request.get(`${prefix}/questions/${base.id}/similar`)).status()).toBe(404);
  expect((await request.patch(`${prefix}/questions/${base.id}`, { headers: other.headers, data: { version: base.version, subjectId: s.subject.id, content: `${tag} sửa trái phép câu hỏi`, difficulty: 'EASY', options: ['A1', 'B1', 'C1', 'D1'].map((t, j) => ({ content: t, isCorrect: j === 0 })) } })).status()).toBe(404);
  expect((await request.post(`${prefix}/questions/${base.id}/submit-review`, { headers: other.headers })).status()).toBe(404);

  // UI: the owner sees the quality warning and the similar-question suggestion.
  await login(page, s.lecturer.email, userPassword);
  await page.goto('/lecturer/questions');
  await page.getByLabel('Tìm câu hỏi theo nội dung').fill(tag);
  await page.locator('.question-summary').filter({ hasText: 'Quan sát hình sau' }).click();
  const warning = page.getByRole('region', { name: 'Cảnh báo chất lượng câu hỏi' });
  await expect(warning).toContainText('Chưa phân loại độ khó');
  await expect(warning).toContainText('hình');
  await page.locator('.question-summary').filter({ hasText: 'lưu trữ tạm dữ liệu' }).click();
  await page.getByRole('button', { name: 'Xem câu tương tự' }).click();
  await expect(page.locator('.question-similar-results')).toContainText('nhằm tăng tốc độ truy cập');
  await page.screenshot({ path: 'test-results/qa100/screenshots/q07-similar.png' });
});
