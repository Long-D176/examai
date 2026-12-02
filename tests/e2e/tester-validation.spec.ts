import { expect, test } from '@playwright/test';
import { login } from './helpers';

test('hiển thị lỗi tiếng Việt khi tạo kỳ thi, kiểm tra tệp câu hỏi và cấu hình AI', async ({ page }) => {
  await login(page, 'lecturer@examai.local');
  await page.goto('/lecturer/exams?create=1');
  await expect(page.getByLabel('Tên kỳ thi', { exact: true })).toHaveAttribute('maxlength', '200');
  await page.getByLabel('Tên kỳ thi', { exact: true }).fill('a'.repeat(161));
  await expect(page.getByText('161/200 ký tự')).toBeVisible();
  await page.getByLabel('Tên kỳ thi', { exact: true }).clear();
  await page.getByRole('button', { name: 'Lưu nháp và tiếp tục' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /Hãy điền các mục còn thiếu.*tên kỳ thi/ })).toBeVisible();
  await page.goto('/lecturer/questions');
  await page.getByRole('button', { name: 'Tải tệp câu hỏi' }).click();
  const file = page.getByLabel('Tệp câu hỏi');
  await file.setInputFiles({ name: 'anh.png', mimeType: 'image/png', buffer: Buffer.from('sai') });
  await expect(page.getByText(/Định dạng không hỗ trợ, chỉ nhận/)).toBeVisible();
  await file.setInputFiles({
    name: 'loi.csv', mimeType: 'text/csv',
    buffer: Buffer.from('a,b,c,d,e,f,g,h\n1,2,3,4,5,6,7,8\n1,2,3,4,5,6,7,8\n1,2'),
  });
  await page.getByRole('button', { name: 'Xem trước khi nhập' }).click();
  await expect(page.getByText('Dòng 4 có 2 cột, cần 8 cột')).toBeVisible();
  await expect(page.getByText(/Tệp lỗi, hãy chọn lại/)).toBeVisible();
  await expect(page.getByText(/sẵn sàng kiểm tra/)).toHaveCount(0);
  await page.goto('/lecturer/ai-questions');
  const material = page.locator('input[type=file]');
  await material.setInputFiles({ name: 'rong.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) });
  await expect(page.getByText(/rong.txt · 0 B · Tệp tài liệu rỗng/)).toBeVisible();
  const count = page.getByLabel('Số câu', { exact: true });
  await count.fill('0500');
  await count.blur();
  await expect(count).toHaveValue('500');
  for (const invalid of ['0', '999']) {
    await count.fill(invalid);
    await page.getByRole('button', { name: 'Tạo câu hỏi bằng AI' }).click();
    await expect(page.getByText('Số câu từ 1 đến 20.')).toBeVisible();
  }
});

test('từ chối bộ lọc nhật ký có ngày bắt đầu lớn hơn ngày kết thúc trên UI và API', async ({ page }) => {
  await login(page, 'admin@examai.local');
  await page.goto('/admin/audit-logs?from=2026-12-02&to=2026-12-01');
  await expect(page.getByText('Từ ngày phải trước hoặc bằng Đến ngày')).toBeVisible();
  const error = await page.request.get('/api/v1/audit?from=2026-12-02&to=2026-12-01');
  expect(error.status()).toBe(400);
  expect(await error.json()).toMatchObject({ message: 'Từ ngày phải trước hoặc bằng Đến ngày' });
});
