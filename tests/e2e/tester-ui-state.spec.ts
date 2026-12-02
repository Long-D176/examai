import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { login } from './helpers';

test('câu đã gửi duyệt cập nhật ngay và ngân hàng lấy môn theo phạm vi của API câu hỏi', async ({ page }) => {
  const db = new PrismaClient();
  const section = await db.courseSection.findUniqueOrThrow({ where: { code: 'DEMO-CS-01' }, include: { subject: true } });
  const question = await db.question.create({ data: {
    ownerId: section.lecturerId, subjectId: section.subjectId, content: `Câu kiểm thử gửi duyệt ${Date.now()}?`,
    difficulty: 'EASY', source: 'manual', options: { create: ['Một', 'Hai', 'Ba', 'Bốn'].map((content, position) => ({ content, position, isCorrect: position === 0 })) },
  } });
  try {
    await login(page, 'lecturer@examai.local');
    await page.route('**/api/v1/subjects', (route) => route.fulfill({ json: { items: [] } }));
    await page.goto('/lecturer/questions?status=DRAFT');
    await page.getByRole('button', { name: new RegExp(question.content.slice(0, -1)) }).click();
    const detail = page.locator('.question-detail-panel');
    await expect(detail.getByText('Bản nháp')).toBeVisible();
    await page.getByRole('button', { name: /^Bộ lọc/ }).click();
    await page.getByLabel('Lọc theo môn').click();
    await expect(page.getByRole('option', { name: section.subject.name, exact: true })).toHaveCount(1);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Xong', exact: true }).click();
    await expect(page.getByText('Bạn chưa được phân công môn học.', { exact: false })).toHaveCount(0);
    await detail.getByRole('button', { name: 'Gửi duyệt' }).click();
    await expect(detail.getByText('Chờ duyệt', { exact: true })).toBeVisible();
    await expect(detail.getByRole('button', { name: 'Gửi duyệt' })).toHaveCount(0);
  } finally {
    await db.question.delete({ where: { id: question.id } });
    await db.$disconnect();
  }
});

test('lưu ma trận hợp lệ xoá thông báo lỗi trước và cập nhật trạng thái đã lưu', async ({ page }) => {
  const db = new PrismaClient();
  const section = await db.courseSection.findUniqueOrThrow({ where: { code: 'DEMO-CS-01' } });
  const opensAt = new Date(Date.now() + 3_600_000);
  const exam = await db.exam.create({ data: {
    creatorId: section.lecturerId, subjectId: section.subjectId, semesterId: section.semesterId, type: 'CLASS_BASED',
    title: 'Kiểm thử sửa ma trận', opensAt, closesAt: new Date(+opensAt + 3_600_000), durationSeconds: 3600,
  } });
  try {
    await login(page, 'lecturer@examai.local');
    await page.goto(`/lecturer/exams/${exam.id}?step=3`);
    const first = page.locator('.rule-row').first();
    await first.getByLabel('Độ khó').selectOption('EASY');
    await first.getByLabel('Trọng số').fill('0');
    await page.getByRole('button', { name: 'Lưu nháp', exact: true }).click();
    await expect(page.getByText(/Trọng số.*0\.0001/)).toBeVisible();
    await first.getByLabel('Trọng số').fill('1');
    await page.getByRole('button', { name: 'Lưu nháp', exact: true }).click();
    await expect(page.getByText('Đã lưu ma trận đề.')).toBeVisible();
    await expect(page.getByText(/Trọng số.*0\.0001|Ma trận gợi ý chưa lưu|Dòng gợi ý chưa được lưu/)).toHaveCount(0);
  } finally {
    await db.exam.delete({ where: { id: exam.id } });
    await db.$disconnect();
  }
});

test('tổng quan bỏ vai trò site riêng và báo khi truy cập nhầm trang', async ({ page }) => {
  const db = new PrismaClient();
  const owner = await db.user.create({ data: { role: 'OWNER', email: `owner-${Date.now()}@test.local`, passwordHash: 'test', displayName: 'Admin kiểm thử' } });
  try {
    await login(page, 'admin@examai.local');
    const result = await page.request.get('/api/v1/admin/dashboard');
    expect(result.status()).toBe(200);
    const dashboard = await result.json() as { totals: { activeUsers: number }; roles: { role: string; count: number }[] };
    expect(dashboard.roles.every(({ role }) => role !== 'OWNER')).toBe(true);
    expect(dashboard.totals.activeUsers).toBe(dashboard.roles.reduce((sum, { count }) => sum + count, 0));
    for (const path of ['/student/exams', '/lecturer/exams']) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/admin\/dashboard$/u);
      await expect(page.getByText('Bạn không có quyền truy cập trang này.')).toBeVisible();
    }
  } finally {
    await db.user.delete({ where: { id: owner.id } });
    await db.$disconnect();
  }
});
