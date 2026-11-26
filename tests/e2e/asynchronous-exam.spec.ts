import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { login } from './helpers';

// Quy tắc hiện hành: loại kỳ thi (CENTRALIZED do Admin, CLASS_BASED do giảng viên) độc lập với lịch
// SYNCHRONOUS/ASYNCHRONOUS. Cả hai vai trò đều chọn được hai kiểu lịch ở bước 1 của wizard.

function localDateTime(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function removeDraft(prisma: PrismaClient, examId: string) {
  if (!examId) return;
  await prisma.examScope.deleteMany({ where: { examId } });
  await prisma.examRule.deleteMany({ where: { examId } });
  await prisma.examSelection.deleteMany({ where: { examId } });
  await prisma.exam.deleteMany({ where: { id: examId } });
}

test('giảng viên tạo kỳ thi theo lớp học phần với lịch thi linh hoạt', async ({ page }) => {
  const prisma = new PrismaClient();
  const title = `Bài tập bất đồng bộ ${Date.now()}`;
  let examId = '';
  try {
    await login(page, 'lecturer@examai.local');
    await page.goto('/lecturer/exams?create=1');
    await expect(page.getByRole('heading', { name: 'Tạo kỳ thi theo lớp học phần' })).toBeVisible();

    const modePicker = page.getByRole('radiogroup', { name: 'Lịch thi' });
    await expect(modePicker.getByRole('radio')).toHaveCount(2);
    await modePicker.getByRole('radio', { name: 'Thi linh hoạt', exact: true }).check();
    await expect(page.getByLabel(/^Đóng lúc/)).toHaveCount(0);
    await expect(page.getByLabel(/^Thời lượng làm bài \(phút\)/)).toBeVisible();
    await expect(page.getByLabel(/^Số lượt làm bài tối đa/)).toHaveValue('1');

    await page.getByLabel(/^Số lượt làm bài tối đa/).fill('25');
    const opensAt = new Date(Date.now() + 60 * 60_000);
    const closesAt = new Date(opensAt.getTime() + 30 * 60 * 60_000);
    await page.getByLabel('Thời gian mở kỳ thi', { exact: true }).fill(localDateTime(opensAt));
    await page.getByLabel(/^Thời gian đóng kỳ thi/).fill(localDateTime(closesAt));
    await page.getByLabel('Tên kỳ thi', { exact: true }).fill(title);
    await page.getByRole('button', { name: 'Lưu nháp và tiếp tục' }).click();
    await expect(page).toHaveURL(/\/lecturer\/exams\/[0-9a-f-]+\?step=\d/);
    examId = new URL(page.url()).pathname.split('/').pop() ?? '';

    const exam = await prisma.exam.findUniqueOrThrow({ where: { id: examId } });
    expect(exam.type).toBe('CLASS_BASED');
    expect(exam.mode).toBe('ASYNCHRONOUS');
    expect(exam.maxAttempts).toBe(25);
    expect(exam.closesAt.getTime() - exam.opensAt.getTime()).toBe(30 * 60 * 60_000);
  } finally {
    await removeDraft(prisma, examId);
    await prisma.$disconnect();
  }
});

test('admin tạo kỳ thi tập trung với lịch thi đồng loạt', async ({ page }) => {
  const prisma = new PrismaClient();
  const title = `Kỳ thi tập trung ${Date.now()}`;
  let examId = '';
  try {
    await login(page, 'admin@examai.local');
    await page.goto('/admin/exams?create=1');
    await expect(page.getByRole('heading', { name: 'Tạo kỳ thi tập trung' })).toBeVisible();

    const modePicker = page.getByRole('radiogroup', { name: 'Lịch thi' });
    await expect(modePicker.getByRole('radio', { name: 'Thi linh hoạt', exact: true })).toBeVisible();
    await modePicker.getByRole('radio', { name: 'Thi đồng loạt', exact: true }).check();
    await page.getByLabel('Tên kỳ thi', { exact: true }).fill(title);
    await page.getByLabel('Mở lúc', { exact: true }).fill(localDateTime(new Date(Date.now() + 2 * 60 * 60_000)));
    await expect(page.getByLabel(/^Đóng lúc/)).not.toHaveValue('');
    await page.getByRole('button', { name: 'Lưu nháp và tiếp tục' }).click();
    await expect(page).toHaveURL(/\/admin\/exams\/[0-9a-f-]+\?step=\d/);
    examId = new URL(page.url()).pathname.split('/').pop() ?? '';

    const exam = await prisma.exam.findUniqueOrThrow({ where: { id: examId } });
    expect(exam.type).toBe('CENTRALIZED');
    expect(exam.mode).toBe('SYNCHRONOUS');
  } finally {
    await removeDraft(prisma, examId);
    await prisma.$disconnect();
  }
});
