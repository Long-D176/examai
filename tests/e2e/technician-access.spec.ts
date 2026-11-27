import { test, expect } from '@playwright/test';
import { login, openAccount } from './helpers';

test('kỹ thuật viên chỉ xem tài khoản kỹ thuật viên và tạo hai vai trò', async ({ page }) => {
  await login(page, 'admin@examai.local');
  await openAccount(page, 'admin@examai.local');
  await expect(page.locator('.account-detail-identity')).toContainText('Kỹ thuật viên');
  await expect(page.getByRole('button', { name: 'Sửa hồ sơ', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Bảo mật', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Đặt lại mật khẩu', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Khóa tài khoản', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Thêm tài khoản', exact: true }).click();
  await expect(page.locator('select[name="role"] option')).toHaveText(['Thí sinh', 'Giảng viên']);
});
