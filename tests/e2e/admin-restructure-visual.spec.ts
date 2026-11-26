import { test, expect } from '@playwright/test';
import { login } from './helpers';

// Chụp các trang Admin sau khi sắp xếp lại tab; mỗi trang không được tràn ngang ở desktop/mobile, sáng/tối.
const pages = [
  ['dashboard', '/admin/dashboard', 'Tổng quan'],
  ['users', '/admin/users', 'Quản lý tài khoản'],
  ['semesters', '/admin/semesters', 'Học kỳ'],
  ['subjects', '/admin/subjects', 'Môn học'],
  ['administrative-classes', '/admin/administrative-classes', 'Lớp hành chính'],
  ['exams', '/admin/exams', 'Quản lý tất cả kỳ thi'],
  ['exams-live', '/admin/exams?view=live', 'Quản lý tất cả kỳ thi'],
  ['audit', '/admin/audit-logs', 'Nhật ký hệ thống'],
] as const;

test('trang Admin sau sắp xếp lại hiển thị đúng ở desktop và mobile', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await login(page, 'admin@examai.local');
  for (const [width, height] of [[1440, 1000], [375, 812]] as const) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark'] as const) {
      for (const [name, path, heading] of pages) {
        await page.goto(path);
        await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
        await expect(page.getByRole('heading', { name: heading, exact: true }).first()).toBeVisible();
        await expect(page.locator('[aria-label="Đang tải"]')).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} ${width} ${theme}`).toBe(true);
        await page.screenshot({ path: `test-results/screenshots/admin-restructure-${name}-${width}-${theme}.png`, fullPage: true });
      }
    }
  }
  expect(errors).toEqual([]);
});
