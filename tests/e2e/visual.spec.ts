import { test } from '@playwright/test';
import { login, logout, openStudentExam, resetStudentAttempts } from './helpers';


test('chụp ba màn hình chính', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'lecturer@examai.local');
  await page.getByRole('heading', { name: 'Tổng quan giảng dạy' }).waitFor();
  await page.screenshot({ path: 'test-results/visual/lecturer-dashboard.png', fullPage: true });
  await page.getByRole('link', { name: 'Sinh câu hỏi bằng AI' }).click();
  await page.screenshot({ path: 'test-results/visual/ai-questions.png', fullPage: true });
  await logout(page);
  await resetStudentAttempts('Bài kiểm tra Demo');
  await login(page, 'student@examai.local');
  await openStudentExam(page, 'Bài kiểm tra Demo');
  await page.screenshot({ path: 'test-results/visual/student-attempt.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  // Tải lại trang làm mất toàn màn hình; đề chỉ được tải lại sau khi bật lại.
  const fullscreen = page.getByRole('button', { name: 'Bật toàn màn hình' });
  await fullscreen.or(page.locator('.question-stage')).first().waitFor();
  if (await fullscreen.isVisible()) await fullscreen.click();
  await page.locator('.question-stage').waitFor();
  await page.screenshot({ path: 'test-results/visual/student-attempt-mobile.png', fullPage: true });
});
