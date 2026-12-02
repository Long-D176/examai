import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { login } from '../e2e/helpers';

const missingId = randomUUID();

for (const [role, path] of [['admin', '/admin/exams'], ['lecturer', '/lecturer/exams']]) {
  test(`${role}: kỳ thi không tồn tại có đường dẫn về danh sách`, async ({ page }) => {
    await login(page, `${role}@examai.local`);
    const response = page.waitForResponse((result) => result.url().endsWith(`/api/v1/exams/${missingId}`));
    await page.goto(`${path}/${missingId}`);
    expect((await response).status()).toBe(404);
    await expect(page.getByText('Không tìm thấy kỳ thi hoặc bạn không có quyền xem', { exact: true })).toHaveCount(1);
    await expect(page.getByText('Kiểm tra kết nối', { exact: false })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Tải lại', exact: true })).toHaveCount(0);
    await page.getByRole('link', { name: 'Quay về danh sách kỳ thi' }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  });
}

test('lỗi kỳ thi 500 cho phép tải lại và chuyển sang trạng thái 403', async ({ page }) => {
  await login(page, 'lecturer@examai.local');
  let status = 500;
  await page.route(`**/api/v1/exams/${missingId}`, (route) =>
    route.fulfill({ status, json: { message: 'Thông báo từ máy chủ' } }));
  await page.goto(`/lecturer/exams/${missingId}`);
  await expect(page.getByText('Kiểm tra kết nối', { exact: false })).toBeVisible();
  status = 403;
  await page.getByRole('button', { name: 'Tải lại', exact: true }).click();
  await expect(page.getByText('Không tìm thấy kỳ thi hoặc bạn không có quyền xem', { exact: true })).toBeVisible();
  await expect(page.getByText('Thông báo từ máy chủ', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Tải lại', exact: true })).toHaveCount(0);
});

for (const [role, path, message] of [
  ['admin', `/admin/course-sections/${missingId}`, 'Không tìm thấy lớp học phần hoặc bạn không có quyền xem'],
  ['lecturer', `/lecturer/questions/${missingId}/edit`, 'Không tìm thấy câu hỏi hoặc bạn không có quyền xem'],
  ['student', `/student/exams/${missingId}`, 'Không tìm thấy kỳ thi hoặc bạn không có quyền xem'],
]) {
  test(`${role}: xử lý trang chi tiết ngoài phạm vi`, async ({ page }) => {
    await login(page, `${role}@examai.local`);
    await page.goto(path);
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /Quay (về|lại)/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Thử lại', exact: true })).toHaveCount(0);
  });
}
