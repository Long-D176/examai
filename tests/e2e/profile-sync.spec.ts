import { expect, test } from '@playwright/test';

for (const [role, email] of [['student', 'student@examai.local'], ['lecturer', 'lecturer@examai.local']] as const) {
  test(`${role} profile layout and role data`, async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 900 });
    await page.addInitScript(() => localStorage.setItem('examai-theme', 'dark'));
    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.locator('input[name="password"]').fill('Demo123!');
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page.getByRole('link', { name: 'Xem hồ sơ của tôi' })).toBeVisible();
    await page.getByRole('link', { name: 'Xem hồ sơ của tôi' }).click();
    await expect(page).toHaveURL(new RegExp(`/${role}/profile\\?tab=info`));
    await expect(page.getByRole('heading', { name: 'Hồ sơ của tôi' })).toBeVisible();
    if (role === 'lecturer') {
      await expect(page.getByText('Mã sinh viên')).toHaveCount(0);
      await expect(page.getByText('Lớp hành chính')).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Đổi mật khẩu' })).toHaveCount(0);
    }
    await page.screenshot({ path: `test-results/screenshots/${role}-profile-sync-info-dark-900.png`, fullPage: true });
    await page.getByRole('tab', { name: 'Bảo mật' }).click();
    await expect(page).toHaveURL(new RegExp(`/${role}/profile\\?tab=security`));
    await expect(page.locator('input[name="currentPassword"]')).toHaveValue('');
    await page.screenshot({ path: `test-results/screenshots/${role}-profile-sync-security-dark-900.png`, fullPage: true });
    await page.getByRole('button', { name: 'Hủy' }).click();
    await expect(page).toHaveURL(new RegExp(`/${role}/profile\\?tab=info`));
    await page.goto('/account/password');
    await expect(page).toHaveURL(new RegExp(`/${role}/profile\\?tab=security`));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await page.screenshot({ path: `test-results/screenshots/${role}-profile-sync-security-dark-mobile.png`, fullPage: true });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole('tab', { name: 'Thông tin cá nhân' }).click();
    await page.getByRole('button', { name: 'Chuyển sang giao diện sáng' }).click();
    await page.screenshot({ path: `test-results/screenshots/${role}-profile-sync-info-light-mobile.png`, fullPage: true });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.setViewportSize({ width: 780, height: 900 });
    await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}
