import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { login } from './helpers';

// Tự tạo một câu hỏi nháp có dấu hiệu lỗi (thiếu hình) thay vì phụ thuộc dữ liệu thật có sẵn câu lỗi.
test('reviewer sees concrete quality warnings in the question bank', async ({ page }) => {
  const prisma = new PrismaClient();
  let questionId = '';
  try {
    const lecturer = await prisma.user.findUniqueOrThrow({ where: { email: 'lecturer@examai.local' }, include: { subjectAssignments: true } });
    const subjectId = lecturer.subjectAssignments[0]?.subjectId;
    expect(subjectId, 'giảng viên demo cần được phân ít nhất một môn').toBeTruthy();
    const content = `Quan sát hình sau và chọn đáp án đúng. (kiểm thử ${Date.now()})`;
    const question = await prisma.question.create({ data: {
      ownerId: lecturer.id, subjectId: subjectId!, content, source: 'e2e-quality-test', status: 'DRAFT', difficulty: 'EASY',
      options: { create: [{ position: 0, content: 'Một', isCorrect: true }, { position: 1, content: 'Hai', isCorrect: false }, { position: 2, content: 'Ba', isCorrect: false }, { position: 3, content: 'Bốn', isCorrect: false }] },
    } });
    questionId = question.id;

    await login(page, 'lecturer@examai.local');
    await page.goto('/lecturer/questions');
    await expect(page.getByRole('heading', { name: 'Ngân hàng câu hỏi' })).toBeVisible();
    // Bộ lọc "thiếu hình" chỉ giữ câu có cảnh báo đó, kèm số đếm theo mã.
    await page.getByRole('button', { name: /^Bộ lọc/ }).click();
    await page.getByLabel('Lọc theo chất lượng').selectOption('MISSING_IMAGE');
    await expect(page.locator('.question-summary').filter({ hasText: content })).toBeVisible();
    await expect(page.getByLabel('Lọc theo chất lượng').locator('option[value="MISSING_IMAGE"]')).toHaveText(/\(\d+\)$/);
    await page.getByRole('button', { name: 'Xong', exact: true }).click();
    const listed = await page.locator('.question-row').count();
    expect(listed).toBeGreaterThan(0);
    await page.locator('.question-summary').filter({ hasText: content }).click();
    const warning = page.getByRole('region', { name: 'Cảnh báo chất lượng câu hỏi' });
    await expect(warning).toBeVisible();
    await expect(warning.getByRole('listitem')).not.toHaveCount(0);
    await page.screenshot({ path: 'test-results/question-quality-review.png', fullPage: true });
  } finally {
    if (questionId) {
      await prisma.questionOption.deleteMany({ where: { questionId } });
      await prisma.question.delete({ where: { id: questionId } });
    }
    await prisma.$disconnect();
  }
});
