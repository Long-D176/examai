import { test, expect } from '@playwright/test';

test('student pages render from the running API without starting an attempt', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/');
  await page.getByLabel('Email', { exact: true }).fill('student@examai.local');
  await page.locator('input[name="password"]').fill('Demo123!');
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Kỳ thi của tôi', level: 2 })).toBeVisible();
  await page.screenshot({ path: 'test-results/screenshots/student-exams-runtime.png', fullPage: true });
  await page.getByRole('button', { name: 'Chuyển sang giao diện tối' }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: 'test-results/screenshots/student-exams-dark-runtime.png', fullPage: true });
  await page.getByRole('button', { name: 'Chuyển sang giao diện sáng' }).click();
  // Chỉ kỳ thi đang mở mới có trang hướng dẫn; DB có thể còn kỳ thi khác của lượt chạy trước nên không lấy kỳ thi đầu tiên.
  const info = page.locator('.student-exam-card').filter({ hasText: 'Có thể bắt đầu' }).getByRole('button', { name: 'Xem thông tin', exact: true }).first();
  if (await info.count()) {
    await info.click();
    await expect(page.getByText('Xem trang này chưa bắt đầu tính giờ.')).toBeVisible();
    await page.screenshot({ path: 'test-results/screenshots/student-preflight-runtime.png', fullPage: true });
  }
  await page.goto('/student/history');
  await expect(page.getByRole('heading', { name: 'Lịch sử làm bài', level: 2 })).toBeVisible();
  await page.screenshot({ path: 'test-results/screenshots/student-history-runtime.png', fullPage: true });
  const review = page.getByRole('button', { name: 'Xem lại' }).first();
  if (await review.count()) {
    await review.click();
    await expect(page.locator('.attempt-result-block')).toBeVisible();
    await page.screenshot({ path: 'test-results/screenshots/student-result-runtime.png', fullPage: true });
  }
  await page.goto('/student/profile');
  await expect(page.getByRole('heading', { name: 'Hồ sơ của tôi', level: 2 })).toBeVisible();
  await page.screenshot({ path: 'test-results/screenshots/student-profile-runtime.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/student/exams');
  await expect(page.getByRole('heading', { name: 'Kỳ thi của tôi', level: 2 })).toBeVisible();
  await page.screenshot({ path: 'test-results/screenshots/student-exams-mobile-runtime.png', fullPage: true });
});
