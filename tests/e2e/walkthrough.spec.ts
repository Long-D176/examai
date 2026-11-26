import { expect, test } from '@playwright/test';
import { login, logout, openStudentExam, resetStudentAttempts } from './helpers';

test('ba vai trò truy cập đúng dashboard', async ({ page }) => {
  await login(page, 'admin@examai.local');
  await expect(page.getByRole('heading', { name: 'Tổng quan', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Tài khoản', exact: true })).toBeVisible();
  await logout(page);
  await login(page, 'lecturer@examai.local');
  await expect(page.getByRole('heading', { name: 'Tổng quan giảng dạy' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Ngân hàng câu hỏi' })).toBeVisible();
  await logout(page);
  await login(page, 'student@examai.local');
  await expect(page.getByRole('heading', { name: 'Kỳ thi của tôi', level: 2 })).toBeVisible();
});

test('thí sinh bắt đầu, lưu và nộp bài demo', async ({ page }) => {
  await resetStudentAttempts('Bài kiểm tra Demo');
  await login(page, 'student@examai.local');
  await openStudentExam(page, 'Bài kiểm tra Demo');
  await page.locator('.answer-option').first().click();
  await expect(page.getByText(/Đã lưu lúc/)).toBeVisible();
  await page.locator('.navigator').getByRole('button', { name: 'Nộp bài' }).click();
  await page.getByRole('button', { name: 'Xác nhận nộp bài' }).click();
  await expect(page.getByText('Bài làm đã được ghi nhận.')).toBeVisible();
});
