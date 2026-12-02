import { test, expect } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';
import { randomUUID } from 'node:crypto';

for (const surface of ['desktop', 'mobile'] as const) {
  test(`kỹ thuật viên tự đổi mật khẩu từ ${surface === 'desktop' ? 'thanh bên' : 'đầu trang di động'}`, async ({ page }) => {
    if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test'))
      throw new Error('Chỉ dùng cơ sở dữ liệu _test');
    const db = new PrismaClient();
    const email = `technician-password-${randomUUID()}@test.local`;
    const initial = 'Initial123!';
    const updated = 'Changed123!';
    const user = await db.user.create({
      data: { email, displayName: 'Kỹ thuật viên kiểm thử', role: 'TECHNICIAN', passwordHash: await hash(initial), mustChangePassword: false },
    });
    const signIn = async (password: string) => {
      await page.getByLabel('Email', { exact: true }).fill(email);
      await page.locator('input[name="password"]').fill(password);
      await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    };
    try {
      await page.setViewportSize(surface === 'desktop' ? { width: 1440, height: 900 } : { width: 390, height: 844 });
      await page.goto('/');
      await signIn(initial);
      await expect(page).toHaveURL(/\/admin\/dashboard$/);
      const navigation = page.locator(surface === 'desktop' ? '.sidebar' : '.admin-mobile-header');
      await navigation.getByRole('link', { name: 'Đổi mật khẩu', exact: true }).click();
      await expect(page).toHaveURL(/\/account\/password$/);
      await page.getByLabel('Mật khẩu hiện tại', { exact: true }).fill(initial);
      await page.getByLabel('Mật khẩu mới', { exact: true }).fill(updated);
      await page.getByLabel('Xác nhận mật khẩu mới', { exact: true }).fill(updated);
      await page.getByRole('button', { name: 'Đổi mật khẩu', exact: true }).click();

      await expect(page.getByText('Đổi mật khẩu thành công. Vui lòng đăng nhập lại.', { exact: true })).toBeVisible();
      await expect(page.locator('.app-shell')).toHaveCount(0);
      await signIn(initial);
      await expect(page.getByRole('alert')).toContainText('Email hoặc mật khẩu không chính xác.');
      await signIn(updated);
      await expect(page).toHaveURL(/\/admin\/dashboard$/);
    } finally {
      await db.session.deleteMany({ where: { userId: user.id } });
      await db.user.delete({ where: { id: user.id } });
      await db.$disconnect();
    }
  });
}
