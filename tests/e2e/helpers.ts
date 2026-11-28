import { expect, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';

export const DEMO_PASSWORD = 'Demo123!';

/** Đăng nhập qua form hiện hành (nút "Tiếp tục", ô mật khẩu có nút Hiện/Ẩn đi kèm). */
export async function login(page: Page, email: string, password = DEMO_PASSWORD) {
  await page.context().clearCookies();
  await page.goto('/');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
  // Shell xuất hiện trước khi Navigate từ trang đăng nhập tới trang mặc định hoàn tất.
  await expect(page).toHaveURL(/\/(admin|lecturer)\/dashboard$|\/student\/exams$/);
  await expect(page.locator('.app-shell')).toBeVisible();
}

export async function logout(page: Page) {
  await page.getByRole('button', { name: 'Đăng xuất' }).click();
  await expect(page.locator('input[name="password"]')).toBeVisible();
}

/** Mở bài thi từ danh sách sinh viên: tiếp tục lượt đang làm hoặc qua trang preflight để bắt đầu. */
export async function openStudentExam(page: Page, title: string) {
  const card = page.locator('.student-exam-card').filter({ hasText: title });
  await expect(card).toBeVisible();
  const resume = card.getByRole('button', { name: /Tiếp tục/ });
  if (await resume.count()) { await resume.click(); }
  else {
    await card.getByRole('button', { name: 'Xem thông tin' }).click();
    await page.getByRole('checkbox', { name: /Tôi đã đọc hướng dẫn/ }).check();
    await page.getByRole('button', { name: 'Bắt đầu làm bài' }).click();
  }
  await expect(page.locator('.question-stage')).toBeVisible();
}

/** Xóa mọi lượt làm của thí sinh demo trên một kỳ thi để kịch bản chạy lặp lại được. Chỉ chạy trên DB *_test. */
export async function resetStudentAttempts(examTitle: string, studentEmail = 'student@examai.local') {
  const url = process.env.DATABASE_URL ?? '';
  if (!new URL(url).pathname.endsWith('_test')) throw new Error('resetStudentAttempts chỉ dùng cho database *_test');
  const prisma = new PrismaClient();
  try {
    const where = { exam: { title: examTitle }, student: { email: studentEmail } };
    await prisma.attemptAnswer.deleteMany({ where: { attemptQuestion: { attempt: where } } });
    await prisma.attemptOptionOrder.deleteMany({ where: { attemptQuestion: { attempt: where } } });
    await prisma.attemptQuestion.deleteMany({ where: { attempt: where } });
    await prisma.proctoringEvent.deleteMany({ where: { attempt: where } });
    await prisma.attempt.deleteMany({ where });
    // Seed mở kỳ thi demo 24 giờ kể từ lúc seed và không mở lại kỳ thi đã có: DB test seed từ hôm trước
    // thì kỳ thi đã đóng. Mở lại khung giờ để test không phụ thuộc ngày seed.
    await prisma.exam.updateMany({
      where: { title: examTitle, status: 'PUBLISHED', closesAt: { lt: new Date(Date.now() + 3_600_000) } },
      data: { opensAt: new Date(Date.now() - 3_600_000), closesAt: new Date(Date.now() + 86_400_000) },
    });
  } finally { await prisma.$disconnect(); }
}

/** Mở nhóm menu "Đào tạo" của Admin nếu đang thu gọn (mặc định đã mở sẵn). */
export async function expandTrainingNav(page: Page) {
  const group = page.getByRole('button', { name: 'Đào tạo' });
  if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
  await expect(group).toHaveAttribute('aria-expanded', 'true');
}

/** Admin: tìm và chọn một tài khoản trong trang Tài khoản (danh sách + chi tiết). */
export async function openAccount(page: Page, email: string) {
  await page.goto('/admin/users');
  const search = page.getByRole('textbox', { name: 'Tìm theo họ tên hoặc email' });
  await search.fill(email);
  await search.press('Enter');
  const item = page.locator('.account-list-item').filter({ hasText: email });
  await item.click();
  await expect(page.locator('.account-detail-identity')).toContainText(email);
  return item;
}
