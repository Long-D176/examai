import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';
import { login } from '../e2e/helpers';

const missingId = randomUUID();
// CI chỉ migrate, không seed demo: spec tự tạo tài khoản riêng trên DB _test.
const suffix = randomUUID().slice(0, 8);
const password = 'DetailUnavailable123!';
const accounts = { admin: `detail-ktv-${suffix}@test.local`, lecturer: `detail-gv-${suffix}@test.local`, student: `detail-sv-${suffix}@test.local` } as const;
type Role = keyof typeof accounts;

test.beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('detail-unavailable cần database _test');
  const prisma = new PrismaClient();
  try {
    const passwordHash = await hash(password);
    for (const [key, role] of [['admin', 'TECHNICIAN'], ['lecturer', 'LECTURER'], ['student', 'STUDENT']] as const)
      await prisma.user.create({ data: { email: accounts[key], displayName: `Chi tiết ${key}`, role, passwordHash } });
  } finally { await prisma.$disconnect(); }
});

for (const [role, path] of [['admin', '/admin/exams'], ['lecturer', '/lecturer/exams']] as [Role, string][]) {
  test(`${role}: kỳ thi không tồn tại có đường dẫn về danh sách`, async ({ page }) => {
    await login(page, accounts[role], password);
    const response = page.waitForResponse((result) => result.url().endsWith(`/api/v1/exams/${missingId}`));
    await page.goto(`${path}/${missingId}`);
    expect((await response).status()).toBe(404);
    await expect(page.getByText('Không tìm thấy kỳ thi hoặc bạn không có quyền xem', { exact: true })).toHaveCount(1);
    await expect(page.getByText('Kiểm tra kết nối', { exact: false })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Tải lại', exact: true })).toHaveCount(0);
    await page.getByRole('link', { name: 'Quay về danh sách kỳ thi' }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  });
}

test('lỗi kỳ thi 500 cho phép tải lại và chuyển sang trạng thái 403', async ({ page }) => {
  await login(page, accounts.lecturer, password);
  let status = 500;
  await page.route(`**/api/v1/exams/${missingId}`, (route) =>
    route.fulfill({ status, json: { message: 'Thông báo từ máy chủ' } }));
  await page.goto(`/lecturer/exams/${missingId}`);
  await expect(page.getByText('Kiểm tra kết nối', { exact: false })).toBeVisible();
  status = 403;
  await page.getByRole('button', { name: 'Tải lại', exact: true }).click();
  await expect(page.getByText('Không tìm thấy kỳ thi hoặc bạn không có quyền xem', { exact: true })).toBeVisible();
  await expect(page.getByText('Thông báo từ máy chủ', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Tải lại', exact: true })).toHaveCount(0);
});

for (const [role, path, message] of [
  ['admin', `/admin/course-sections/${missingId}`, 'Không tìm thấy lớp học phần hoặc bạn không có quyền xem'],
  ['lecturer', `/lecturer/questions/${missingId}/edit`, 'Không tìm thấy câu hỏi hoặc bạn không có quyền xem'],
  ['student', `/student/exams/${missingId}`, 'Không tìm thấy kỳ thi hoặc bạn không có quyền xem'],
] as [Role, string, string][]) {
  test(`${role}: xử lý trang chi tiết ngoài phạm vi`, async ({ page }) => {
    await login(page, accounts[role], password);
    await page.goto(path);
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: /Quay (về|lại)/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Thử lại', exact: true })).toHaveCount(0);
  });
}
