import { test, expect } from '@playwright/test';
import { expandTrainingNav, login } from './helpers';


test('admin navigation and dashboard follow the ExamAI reference structure', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'admin@examai.local');

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByRole('heading', { name: 'Tổng quan', exact: true })).toBeVisible();
  await expect(page.locator('.admin-metric-grid')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Kỳ thi đang diễn ra hoặc sắp bắt đầu' })).toBeVisible();
  await expect(page.locator('.role-donut')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/screenshots/admin-dashboard-reference.png', fullPage: true });

  await expandTrainingNav(page);
  for (const [label, heading] of [
    ['Học kỳ', 'Học kỳ'],
    ['Môn học', 'Môn học'],
    ['Lớp học phần', 'Lớp học phần'],
  ]) {
    await page.getByRole('link', { name: label, exact: true }).click();
    await expect(page.locator('.admin-page-heading h2')).toHaveText(heading);
  }

  // Giám sát thi đã gộp vào Kỳ thi → "Đang diễn ra".
  await expect(page.getByRole('link', { name: 'Giám sát thi' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Kỳ thi', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Báo cáo kết quả' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Nhật ký hệ thống' })).toBeVisible();

  await page.getByRole('link', { name: 'Tài khoản', exact: true }).click();
  await expect(page.locator('.admin-account-layout')).toBeVisible();
  await expect(page.locator('.account-list-item').first()).toBeVisible();
  await page.locator('.account-list-item').nth(1).click();
  await page.getByRole('tab', { name: 'Đào tạo' }).click();
  await expect(page.locator('.account-training')).toBeVisible();
  await page.screenshot({ path: 'test-results/screenshots/admin-accounts-reference.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.admin-mobile-header')).toBeVisible();
  await page.getByRole('button', { name: 'Mở menu' }).click();
  await expect(page.locator('.sidebar')).toHaveClass(/open/);
  await page.getByRole('link', { name: 'Học kỳ', exact: true }).click();
  await expect(page.locator('.admin-page-heading h2')).toHaveText('Học kỳ');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('link', { name: 'Tổng quan', exact: true }).click();
  await page.getByRole('link', { name: 'Tạo kỳ thi tập trung' }).click();
  await expect(page.getByRole('heading', { name: 'Tạo kỳ thi tập trung' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Các bước tạo kỳ thi' }).locator('[aria-current="step"]')).toContainText('Thông tin');
  await page.getByRole('button', { name: 'Môn học', exact: true }).click();
  await expect(page.getByRole('listbox').getByRole('option')).not.toHaveCount(0);
  await page.getByRole('combobox', { name: 'Tìm môn học' }).press('Escape');
});
