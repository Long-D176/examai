import { test, expect } from '@playwright/test';
import { adminStory } from './admin-story';
import { authenticate, login, prefix, userPassword } from './helpers';

function localDateTime(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

test('E06 admin tạo kỳ thi CENTRALIZED, giao GV ra đề; GV soạn đề, công bố và danh sách thí sinh khử trùng', async ({ page, request }) => {
  test.setTimeout(120_000);
  const s = await adminStory(request, 'e06');
  expect((await request.put(`${prefix}/users/${s.lecturer.id}/subjects`, { headers: s.headers, data: { subjectIds: [s.subject.id] } })).status()).toBe(200);
  expect((await request.patch(`${prefix}/users/${s.lecturer.id}`, { headers: s.headers, data: { canReviewQuestions: true } })).status()).toBe(200);
  const base = { subjectId: s.subject.id, semesterId: s.semester.id, lecturerId: s.lecturer.id };
  const first = await s.post('course-sections', { ...base, code: `${s.stamp}-TT1`, name: 'Lớp tập trung một' });
  const second = await s.post('course-sections', { ...base, code: `${s.stamp}-TT2`, name: 'Lớp tập trung hai' });
  const enroll = async (sectionId: string, studentId: string) => expect((await request.put(`${prefix}/course-sections/${sectionId}/enrollments`, { headers: s.headers, data: { studentId, status: 'ENROLLED', confirmConflicts: true } })).status()).toBe(200);
  for (const n of [0, 1, 2]) await enroll(first.id, s.students[n].id);
  for (const n of [2, 3]) await enroll(second.id, s.students[n].id);

  const lecturerLogin = await request.post(`${prefix}/auth/login`, { data: { email: s.lecturer.email, password: userPassword } });
  const lecturer = { 'x-csrf-token': (await lecturerLogin.json()).csrfToken as string };
  for (const [i, stem] of ['Giao thức nào dùng để phân giải tên miền thành địa chỉ IP?', 'Cổng mặc định của giao thức HTTPS là cổng nào?'].entries()) {
    const created = await request.post(`${prefix}/questions`, { headers: lecturer, data: { subjectId: s.subject.id, content: `${s.stamp} ${stem}`, difficulty: 'EASY', source: 'qa100-synthetic',
      options: [['DNS', 'FTP', 'SMTP', 'ARP'], ['443', '80', '21', '25']][i].map((text, j) => ({ content: text, isCorrect: j === 0 })) } });
    expect(created.status()).toBe(201);
    const q = await created.json();
    expect((await request.post(`${prefix}/questions/${q.id}/submit-review`, { headers: lecturer })).status()).toBe(201);
    expect((await request.post(`${prefix}/questions/${q.id}/approve`, { headers: lecturer, data: { version: q.version } })).status()).toBe(201);
  }

  const title = `QA100 E06 tập trung ${s.stamp}`;
  await login(page, 'admin@examai.local');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/admin/exams?create=1&subjectId=${s.subject.id}&semesterId=${s.semester.id}`);
  await expect(page.getByRole('heading', { name: 'Tạo kỳ thi tập trung' })).toBeVisible();
  await page.getByLabel('Tên kỳ thi', { exact: true }).fill(title);
  await page.getByLabel('Mở lúc').fill(localDateTime(new Date(Date.now() + 2 * 3_600_000)));
  await page.getByRole('button', { name: 'Lưu nháp và tiếp tục' }).click();
  await expect(page).toHaveURL(/\/admin\/exams\/[0-9a-f-]+\?step=2$/);
  const examId = new URL(page.url()).pathname.split('/').pop()!;
  await expect(page.getByText('Phạm vi tập trung tự động')).toBeVisible();
  await page.getByRole('button', { name: 'Xác nhận phạm vi tự động' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Phạm vi đã lưu' })).toContainText('2 lớp học phần · 4 sinh viên phân biệt');
  await page.getByRole('button', { name: 'Tiếp tục: giao ra đề' }).click();
  await expect(page).toHaveURL(/\?step=3$/);
  // Admin không soạn đề: bước 3 chỉ giao một giảng viên dạy lớp học phần của môn.
  await expect(page.getByRole('button', { name: 'Lưu và chọn tự động' })).toHaveCount(0);
  await page.getByRole('radiogroup', { name: 'Giảng viên ra đề' }).getByRole('radio').first().check();
  await page.getByRole('button', { name: 'Giao ra đề', exact: true }).click();
  await expect(page.getByText('Đã giao giảng viên ra đề.')).toBeVisible();

  // Leave the wizard, then reopen the draft from the admin exam list: saved scope and author are kept.
  await page.goto('/admin/exams');
  await page.getByPlaceholder('Tên kỳ thi hoặc người phụ trách').fill(s.stamp);
  const row = page.getByRole('row').filter({ hasText: title });
  await expect(row).toContainText('Bản nháp');
  await expect(row).toContainText(`Ra đề: ${s.lecturer.displayName}`);
  await row.getByRole('link', { name: title }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/exams/${examId}`));
  const draft = await (await page.request.get(`${prefix}/exams/${examId}`)).json();
  expect(draft).toMatchObject({ status: 'DRAFT', type: 'CENTRALIZED', title, authorId: s.lecturer.id });
  expect(draft.scopes).toHaveLength(2);
  await page.goto(`/admin/exams/${examId}?step=4`);
  await expect(page.getByText('Giảng viên ra đề sẽ công bố')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Công bố kỳ thi' })).toHaveCount(0);

  // Giảng viên được giao soạn đề và công bố.
  await login(page, s.lecturer.email, userPassword);
  await page.goto(`/lecturer/exams/${examId}?step=3`);
  await expect(page.getByRole('heading', { name: 'Ra đề kỳ thi tập trung' })).toBeVisible();
  await page.getByRole('spinbutton', { name: 'Số câu', exact: true }).fill('2');
  await page.getByRole('button', { name: 'Lưu và chọn tự động' }).click();
  await expect(page.getByRole('heading', { name: /Đề thi hiện tại\s*2 câu/ })).toBeVisible();
  await page.goto(`/lecturer/exams/${examId}?step=4`);
  await expect(page.getByRole('heading', { name: 'Trạng thái kiểm tra' })).toBeVisible();
  await expect(page.getByText('Tập trung', { exact: true }).first()).toBeVisible();
  await page.screenshot({ path: 'test-results/qa100/screenshots/e06-review.png', fullPage: true });
  await page.getByRole('button', { name: 'Công bố kỳ thi' }).click();
  await page.getByRole('button', { name: 'Xác nhận công bố' }).click();
  await expect(page.getByRole('button', { name: /Đề thi đã chốt.*2 câu/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Danh sách thí sinh dự thi.*4 thí sinh/ })).toBeVisible();

  const admin = await authenticate(request);
  const candidates = await (await request.get(`${prefix}/exams/${examId}/candidates`, { headers: admin.headers })).json();
  const ids = (candidates.items ?? candidates).map((c: { studentId?: string; student?: { id: string } }) => c.studentId ?? c.student?.id).sort();
  expect(ids).toEqual(s.students.map((x: { id: string }) => x.id).sort());
  // A lecturer cannot create a CENTRALIZED exam (admin-only type).
  const relog = await request.post(`${prefix}/auth/login`, { data: { email: s.lecturer.email, password: userPassword } });
  const denied = await request.post(`${prefix}/exams`, { headers: { 'x-csrf-token': (await relog.json()).csrfToken }, data: { title: `${title} GV`, type: 'CENTRALIZED', mode: 'SYNCHRONOUS', subjectId: s.subject.id, semesterId: s.semester.id,
    opensAt: new Date(Date.now() + 3_600_000).toISOString(), durationSeconds: 900, maxAttempts: 1 } });
  expect([400, 403]).toContain(denied.status());
});
