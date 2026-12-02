import { test, expect } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';

test('tài khoản mới bắt buộc đổi mật khẩu trước khi vào ứng dụng', async ({ page }) => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Chỉ dùng DB _test');
  const db = new PrismaClient();
  const email = `first-password-${Date.now()}@test.local`;
  const user = await db.user.create({ data: { email, displayName: 'Admin mới', role: 'TECHNICIAN', passwordHash: await hash('Initial123!'), mustChangePassword: true } });
  try {
    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.locator('input[name="password"]').fill('Initial123!');
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Bạn cần đổi mật khẩu');
    await expect(page.locator('.app-shell')).toHaveCount(0);
    await page.getByRole('button', { name: 'Đổi mật khẩu', exact: true }).click();
    await expect(page.getByText('Hãy nhập mật khẩu hiện tại, mật khẩu mới và xác nhận mật khẩu mới.')).toBeVisible();
    // Giữ mọi /auth/me (kể cả lời gọi kiểm tra phiên khi cửa sổ được focus) cho đến khi thấy màn chờ.
    let releaseSession!: () => void;
    const sessionGate = new Promise<void>((resolve) => { releaseSession = resolve; });
    await page.route('**/api/v1/auth/me', async (route) => {
      await sessionGate;
      await route.continue();
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Đang kiểm tra phiên đăng nhập…')).toBeVisible();
    releaseSession(); // Các lời gọi sau đi thẳng vì cổng đã mở.
    await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
    await expect(page.locator('input[name="password"]')).toBeVisible();
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.locator('input[name="password"]').fill('Initial123!');
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await page.locator('input[name="currentPassword"]').fill('Initial123!');
    await page.locator('input[name="newPassword"]').fill('Changed123!');
    await page.locator('input[name="confirmPassword"]').fill('Changed123!');
    await page.getByRole('button', { name: 'Đổi mật khẩu', exact: true }).click();
    await expect(page.locator('input[name="password"]')).toBeVisible();
    expect((await db.user.findUniqueOrThrow({ where: { id: user.id } })).mustChangePassword).toBe(false);
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.locator('input[name="password"]').fill('Changed123!');
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page.locator('.app-shell')).toBeVisible();
  } finally {
    await db.session.deleteMany({ where: { userId: user.id } });
    await db.user.delete({ where: { id: user.id } });
    await db.$disconnect();
  }
});
