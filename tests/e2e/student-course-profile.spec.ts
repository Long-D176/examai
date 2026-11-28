import { expect, test } from '@playwright/test';

test('student course, profile and security navigation', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Email', { exact: true }).fill('student@examai.local');
  await page.locator('input[name="password"]').fill('Demo123!');
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Lớp học phần của tôi' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Hồ sơ cá nhân' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Lớp học phần của tôi' }).click();
  await expect(page.getByRole('heading', { name: 'Lớp học phần của tôi' })).toBeVisible();
  const ownSections = await page.request.get('/api/v1/my/course-sections');
  expect(ownSections.ok()).toBeTruthy();
  const missingSection = await page.request.get('/api/v1/my/course-sections/00000000-0000-4000-8000-000000000000/exams');
  expect(missingSection.status()).toBe(404);
  await page.screenshot({ path: 'test-results/screenshots/student-courses-v2-desktop.png', fullPage: true });
  await page.getByRole('link', { name: 'Xem hồ sơ của tôi' }).click();
  await expect(page.getByRole('heading', { name: 'Hồ sơ của tôi' })).toBeVisible();
  await expect(page).toHaveURL(/student\/profile\?tab=info/);
  await page.screenshot({ path: 'test-results/screenshots/student-profile-v2-desktop.png', fullPage: true });
  await page.getByRole('tab', { name: 'Bảo mật' }).click();
  await expect(page).toHaveURL(/student\/profile\?tab=security/);
  await expect(page.locator('input[name="currentPassword"]')).toHaveValue('');
  await page.screenshot({ path: 'test-results/screenshots/student-security-v2-desktop.png', fullPage: true });
  await page.goto('/account/password');
  await expect(page).toHaveURL(/student\/profile\?tab=security/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/student/classes');
  await page.screenshot({ path: 'test-results/screenshots/student-courses-v2-mobile.png', fullPage: true });
  if (await page.locator('.my-section-item').count()) {
    await page.locator('.my-section-item').first().click();
    await expect(page.getByRole('button', { name: /Quay lại danh sách/ })).toBeVisible();
    await page.screenshot({ path: 'test-results/screenshots/student-course-detail-v2-mobile.png', fullPage: true });
    await page.getByRole('button', { name: /Quay lại danh sách/ }).click();
    await expect(page.locator('.my-section-item').first()).toBeVisible();
  }
  await page.goto('/student/profile?tab=security');
  await page.screenshot({ path: 'test-results/screenshots/student-security-v2-mobile.png', fullPage: true });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 780, height: 900 });
  await page.evaluate(() => { document.documentElement.style.zoom = '2'; });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('tab', { name: 'Thông tin cá nhân' }).focus();
  await expect(page.getByRole('tab', { name: 'Thông tin cá nhân' })).toBeFocused();
});
