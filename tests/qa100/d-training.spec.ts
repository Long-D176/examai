import { test, expect } from '@playwright/test';
import { adminStory } from './admin-story';
import { authenticate, login, password, prefix } from './helpers';

test('D01 admin tạo GV và bốn SV thuộc hai lớp, sửa hồ sơ và khóa mở tài khoản', async ({ page, request }) => {
  const s = await adminStory(request, 'D01');
  await login(page, 'admin@examai.local');
  await page.goto('/admin/users');
  await page.getByRole('button', { name: 'Thêm tài khoản', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Họ tên', { exact: true }).fill('Giảng viên tạo bằng giao diện');
  await dialog.getByLabel('Email', { exact: true }).fill(`${s.stamp}-ui@test.local`);
  await dialog.getByLabel('Mật khẩu khởi tạo').fill(password);
  await dialog.getByRole('combobox', { name: 'Vai trò', exact: true }).selectOption('LECTURER');
  const created = page.waitForResponse(r => r.url().endsWith('/users') && r.request().method() === 'POST');
  await dialog.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  expect((await created).status()).toBe(201);
  await expect(dialog).toHaveCount(0);
  for (const user of [s.lecturer, ...s.students]) {
    for (const status of ['LOCKED', 'ACTIVE']) {
      const result = await request.patch(`${prefix}/users/${user.id}`, { headers: s.headers, data: { status, displayName: `${user.displayName} sửa` } });
      expect(result.status()).toBe(200);
      expect(await result.json()).toMatchObject({ status, displayName: `${user.displayName} sửa` });
    }
  }
  const profile = await request.put(`${prefix}/admin/students/${s.students[0].id}/profile`, { headers: s.headers, data: { studentCode: `${s.stamp}-UPDATED`, administrativeClassId: s.groups[1].id } });
  expect(profile.status()).toBe(200);
  const members = await (await request.get(`${prefix}/admin/administrative-classes/${s.groups[1].id}/students`)).json();
  expect(members.items).toHaveLength(3);
  expect(members.items.find((u: { id: string }) => u.id === s.students[0].id).studentCode).toBe(`${s.stamp}-UPDATED`);
  await page.getByLabel('Tìm theo họ tên hoặc email').fill(`${s.stamp}-ui`);
  await page.getByLabel('Tìm theo họ tên hoặc email').press('Enter');
  await expect(page.locator('.account-list')).toContainText('Giảng viên tạo bằng giao diện');
  await page.screenshot({ path: 'test-results/qa100/screenshots/d01-users.png' });
});

test('D02 môn và chủ đề tạo sửa xóa có kiểm tra dữ liệu phụ thuộc', async ({ page, request }) => {
  const s = await adminStory(request, 'D02');
  const topic = await s.post(`subjects/${s.subject.id}/topics`, { name: 'Chủ đề ban đầu' });
  expect((await request.patch(`${prefix}/subjects/${s.subject.id}`, { headers: s.headers, data: { code: s.subject.code, name: 'Môn đã sửa QA' } })).status()).toBe(200);
  expect((await request.patch(`${prefix}/subjects/${s.subject.id}/topics/${topic.id}`, { headers: s.headers, data: { name: 'Chủ đề đã sửa QA' } })).status()).toBe(200);
  await login(page, 'admin@examai.local');
  await page.goto('/admin/subjects');
  await expect(page.getByRole('button').filter({ hasText: s.subject.code })).toContainText('Môn đã sửa QA');
  const deletion = { headers: s.headers, data: { confirmation: s.subject.code, reason: 'Kiểm tra ràng buộc danh mục' } };
  expect((await request.delete(`${prefix}/subjects/${s.subject.id}`, deletion)).status()).toBe(409);
  const subjects = await (await request.get(`${prefix}/subjects`)).json();
  expect(subjects.items.find((x: { id: string }) => x.id === s.subject.id).topics).toEqual([expect.objectContaining({ id: topic.id, name: 'Chủ đề đã sửa QA' })]);
  expect((await request.delete(`${prefix}/subjects/${s.subject.id}/topics/${topic.id}`, { headers: s.headers })).status()).toBe(200);
  expect((await request.delete(`${prefix}/subjects/${s.subject.id}`, deletion)).status()).toBe(200);
  expect((await (await request.get(`${prefix}/subjects`)).json()).items.some((x: { id: string }) => x.id === s.subject.id)).toBe(false);
});

test('D03 lớp hành chính sửa tên và danh sách phân trang chỉ chứa sinh viên thuộc lớp', async ({ page, request }) => {
  const s = await adminStory(request, 'D03');
  expect((await request.patch(`${prefix}/admin/administrative-classes/${s.groups[0].id}`, { headers: s.headers, data: { code: s.groups[0].code, name: 'Lớp hành chính đã sửa QA' } })).status()).toBe(200);
  const first = await (await request.get(`${prefix}/admin/administrative-classes/${s.groups[0].id}/students?pageSize=1&page=1`)).json();
  const second = await (await request.get(`${prefix}/admin/administrative-classes/${s.groups[0].id}/students?pageSize=1&page=2`)).json();
  expect(first.pagination.total).toBe(2);
  expect([first.items[0].id, second.items[0].id].sort()).toEqual([s.students[0].id, s.students[2].id].sort());
  await login(page, 'admin@examai.local');
  await page.goto('/admin/administrative-classes');
  await expect(page.getByRole('button').filter({ hasText: s.groups[0].code })).toContainText('Lớp hành chính đã sửa QA');
});

test('D05 phân công môn lớp học phần và đăng ký bốn SV, trùng môn yêu cầu xác nhận', async ({ page, request }) => {
  const s = await adminStory(request, 'D05');
  const payload = { subjectId: s.subject.id, semesterId: s.semester.id, lecturerId: s.lecturer.id, code: `${s.stamp}-HP1`, name: 'Lớp học phần QA một' };
  expect((await request.post(`${prefix}/course-sections`, { headers: s.headers, data: payload })).status()).toBe(400);
  expect((await request.put(`${prefix}/users/${s.lecturer.id}/subjects`, { headers: s.headers, data: { subjectIds: [s.subject.id] } })).status()).toBe(200);
  const first = await s.post('course-sections', payload);
  const second = await s.post('course-sections', { ...payload, code: `${s.stamp}-HP2`, name: 'Lớp học phần QA hai' });
  for (const student of s.students) expect((await request.put(`${prefix}/course-sections/${first.id}/enrollments`, { headers: s.headers, data: { studentId: student.id, status: 'ENROLLED' } })).status()).toBe(200);
  const data = { studentId: s.students[0].id, status: 'ENROLLED' };
  const conflict = await request.put(`${prefix}/course-sections/${second.id}/enrollments`, { headers: s.headers, data });
  expect(conflict.status()).toBe(409);
  expect(JSON.stringify(await conflict.json())).toContain('SUBJECT_ENROLLMENT_CONFLICT');
  const rejected = await (await request.get(`${prefix}/course-sections/${second.id}/enrollments`)).json();
  expect(rejected.items).toHaveLength(0);
  expect((await request.put(`${prefix}/course-sections/${second.id}/enrollments`, { headers: s.headers, data: { ...data, confirmConflicts: true } })).status()).toBe(200);
  expect((await (await request.get(`${prefix}/course-sections/${first.id}/enrollments`)).json()).items).toHaveLength(4);
  expect((await (await request.get(`${prefix}/course-sections/${second.id}/enrollments`)).json()).items).toHaveLength(1);
  await login(page, 'admin@examai.local');
  await page.goto(`/admin/course-sections?subjectId=${s.subject.id}`);
  await expect(page.getByRole('row').filter({ hasText: first.code })).toContainText('Lớp học phần QA một');
  await page.screenshot({ path: 'test-results/qa100/screenshots/d05-sections.png' });
});

test('D06 tìm kiếm lọc phân trang server và giữ bộ lọc URL sau tải lại', async ({ page, request }) => {
  const s = await adminStory(request, 'D06');
  const path = `${prefix}/users?search=${s.stamp}&role=STUDENT&status=ACTIVE&pageSize=2`;
  const first = await (await request.get(`${path}&page=1`)).json();
  const second = await (await request.get(`${path}&page=2`)).json();
  expect(first.pagination).toMatchObject({ total: 4, totalPages: 2 });
  expect(first.items).toHaveLength(2); expect(second.items).toHaveLength(2);
  expect(new Set([...first.items, ...second.items].map((u: { id: string }) => u.id)).size).toBe(4);
  await login(page, 'admin@examai.local');
  await page.goto('/admin/users');
  await page.getByLabel('Tìm theo họ tên hoặc email').fill(s.stamp);
  await page.getByLabel('Tìm theo họ tên hoặc email').press('Enter');
  await expect(page).toHaveURL(new RegExp(`search=${s.stamp}`));
  await page.getByLabel('Lọc theo vai trò').selectOption('STUDENT');
  await page.getByLabel('Lọc theo trạng thái').selectOption('ACTIVE');
  await expect(page.locator('.account-list-item')).toHaveCount(4);
  await expect(page).toHaveURL(new RegExp(`search=${s.stamp}`));
  await page.reload();
  await expect(page.getByLabel('Tìm theo họ tên hoặc email')).toHaveValue(s.stamp);
  await expect(page.getByLabel('Lọc theo vai trò')).toHaveValue('STUDENT');
  await expect(page.getByLabel('Lọc theo trạng thái')).toHaveValue('ACTIVE');
  await expect(page.locator('.account-list-item')).toHaveCount(4);
  await authenticate(request);
});

test('D07 hộp xóa yêu cầu mã và lý do, chặn lớp còn sinh viên và xóa được lớp rỗng', async ({ page, request }) => {
  const s = await adminStory(request, 'D07');
  await login(page, 'admin@examai.local');
  await page.goto('/admin/administrative-classes');
  await page.getByRole('button', { name: 'Xóa lớp hành chính', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Chọn lớp hành chính').selectOption(s.groups[0].id);
  await expect(dialog.getByRole('button', { name: 'Xác nhận xóa' })).toBeDisabled();
  await dialog.getByLabel('Nhập mã để xác nhận:', { exact: false }).fill(s.groups[0].code);
  await dialog.getByLabel('Lý do xóa').fill('Kiểm thử ràng buộc lớp có sinh viên');
  await dialog.getByRole('button', { name: 'Xác nhận xóa' }).click();
  await expect(dialog.getByRole('alert')).toContainText('hồ sơ sinh viên');
  await expect(dialog.getByRole('alert')).toContainText('Dữ liệu liên quan được giữ nguyên');
  await dialog.getByRole('button', { name: 'Hủy', exact: true }).click();
  const empty = await s.post('admin/administrative-classes', { code: `${s.stamp}-EMPTY`, name: 'Lớp rỗng để xóa' });
  expect((await request.delete(`${prefix}/admin/administrative-classes/${empty.id}`, { headers: s.headers, data: { confirmation: 'sai', reason: 'Kiểm thử xác nhận' } })).status()).toBe(400);
  await page.reload();
  await page.getByRole('button', { name: 'Xóa lớp hành chính', exact: true }).click();
  await dialog.getByLabel('Chọn lớp hành chính').selectOption(empty.id);
  await dialog.getByLabel('Nhập mã để xác nhận:', { exact: false }).fill(empty.code);
  await dialog.getByLabel('Lý do xóa').fill('Xóa lớp thử rỗng');
  await dialog.getByRole('button', { name: 'Xác nhận xóa' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await request.get(`${prefix}/admin/administrative-classes/${empty.id}/students`)).status()).toBe(404);
  expect((await (await request.get(`${prefix}/admin/administrative-classes/${s.groups[0].id}/students`)).json()).pagination.total).toBe(2);
});

test('D08 audit ghi thao tác đào tạo, lọc ngày và xem chi tiết bằng bàn phím', async ({ page, request }) => {
  const s = await adminStory(request, 'D08');
  const topic = await s.post(`subjects/${s.subject.id}/topics`, { name: 'Chủ đề audit' });
  const changes = [
    [`users/${s.lecturer.id}`, { displayName: 'Giảng viên audit đã sửa' }],
    [`subjects/${s.subject.id}`, { code: s.subject.code, name: 'Môn audit đã sửa' }],
    [`subjects/${s.subject.id}/topics/${topic.id}`, { name: 'Chủ đề audit đã sửa' }],
    [`admin/administrative-classes/${s.groups[0].id}`, { code: s.groups[0].code, name: 'Lớp audit đã sửa' }],
    [`semesters/${s.semester.id}`, { code: s.semester.code, name: s.semester.name, academicYear: s.semester.academicYear, startsAt: s.semester.startsAt, endsAt: s.semester.endsAt }],
  ] as const;
  for (const [path, data] of changes) expect((await request.patch(`${prefix}/${path}`, { headers: s.headers, data })).status()).toBe(200);
  expect((await request.put(`${prefix}/admin/students/${s.students[0].id}/profile`, { headers: s.headers, data: { studentCode: `${s.stamp}-EDIT`, administrativeClassId: s.groups[1].id } })).status()).toBe(200);
  expect((await request.put(`${prefix}/users/${s.lecturer.id}/subjects`, { headers: s.headers, data: { subjectIds: [s.subject.id] } })).status()).toBe(200);
  const section = await s.post('course-sections', { code: `${s.stamp}-SEC`, name: 'Lớp audit', subjectId: s.subject.id, semesterId: s.semester.id, lecturerId: s.lecturer.id });
  expect((await request.put(`${prefix}/course-sections/${section.id}/enrollments`, { headers: s.headers, data: { studentId: s.students[0].id, status: 'ENROLLED' } })).status()).toBe(200);
  const empty = await s.post('subjects', { code: `${s.stamp}-EMPTY`, name: 'Môn audit rỗng' });
  expect((await request.delete(`${prefix}/subjects/${empty.id}`, { headers: s.headers, data: { confirmation: empty.code, reason: 'Audit xóa danh mục rỗng' } })).status()).toBe(200);
  for (const status of ['LOCKED', 'ACTIVE']) expect((await request.patch(`${prefix}/users/${s.lecturer.id}`, { headers: s.headers, data: { status } })).status()).toBe(200);
  expect((await request.delete(`${prefix}/subjects/${s.subject.id}/topics/${topic.id}`, { headers: s.headers })).status()).toBe(200);
  const date = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const logs = await (await request.get(`${prefix}/audit?from=${date}&to=${date}&pageSize=200`)).json();
  for (const [id, action] of [[s.lecturer.id, 'Tạo tài khoản'], [s.lecturer.id, 'Khóa tài khoản'], [s.lecturer.id, 'Mở khóa tài khoản'], [s.subject.id, 'Tạo môn học'], [topic.id, 'Tạo chủ đề'], [topic.id, 'Xóa chủ đề'], ...s.groups.map(g => [g.id, 'Tạo lớp hành chính']), ...s.students.map(u => [u.id, 'Tạo tài khoản'])]) {
    expect(logs.items.some((l: { entityId: string; action: string }) => l.entityId === id && l.action === action), action).toBe(true);
  }
  for (const [id, action] of [[s.lecturer.id, 'Cập nhật tài khoản'], [s.lecturer.id, 'Phân công môn học'], [s.subject.id, 'Cập nhật môn học'], [topic.id, 'Cập nhật chủ đề'], [s.groups[0].id, 'Cập nhật lớp hành chính'], [s.students[0].id, 'Cập nhật hồ sơ sinh viên'], [s.semester.id, 'Xác nhận và cập nhật học kỳ'], [section.id, 'Tạo lớp học phần'], [`${section.id}:${s.students[0].id}`, 'Cập nhật đăng ký học'], [empty.id, 'Xóa danh mục chưa sử dụng']]) {
    expect(logs.items.some((l: { entityId: string; action: string }) => l.entityId === id && l.action === action), action).toBe(true);
  }
  expect(logs.items.find((l: { entityId: string; action: string }) => l.entityId === topic.id && l.action === 'Xóa chủ đề').diff).toEqual({ name: 'Chủ đề audit đã sửa' });
  const past = await (await request.get(`${prefix}/audit?from=2001-01-01&to=2001-01-01`)).json();
  expect(past.items).toHaveLength(0);
  await login(page, 'admin@examai.local');
  await page.goto(`/admin/audit-logs?search=${topic.id}&from=${date}&to=${date}`);
  const row = page.getByRole('row').filter({ hasText: 'Xóa chủ đề' });
  await row.getByText('Chi tiết kỹ thuật').focus();
  await page.keyboard.press('Enter');
  await expect(row.locator('.audit-diff')).toContainText('Chủ đề audit đã sửa');
  await page.screenshot({ path: 'test-results/qa100/screenshots/d08-audit.png' });
});
