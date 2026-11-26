import { test } from '@playwright/test';
import { expandTrainingNav, login } from './helpers';


test('chụp màn hình quản lý đào tạo và wizard kỳ thi tập trung', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await login(page, 'admin@examai.local');
  await expandTrainingNav(page);
  await page.getByRole('link', { name: 'Lớp học phần', exact: true }).click();
  await page.getByRole('heading', { name: 'Lớp học phần', exact: true }).waitFor();
  await page.screenshot({ path: 'test-results/screenshots/academic-management-reference.png', fullPage: true });
  await page.getByRole('link', { name: 'Kỳ thi', exact: true }).click();
  await page.getByRole('button', { name: 'Tạo kỳ thi' }).click();
  await page.locator('.exam-mode-field .field-label').waitFor();
  await page.screenshot({ path: 'test-results/screenshots/centralized-exam-wizard-reference.png', fullPage: true });
});
