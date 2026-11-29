import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { login } from './helpers';

const prisma = new PrismaClient();
let id = '';
let subjectId = '';

test.beforeAll(async () => {
  const lecturer = await prisma.user.findUniqueOrThrow({ where: { email: 'lecturer@examai.local' }, select: { id: true } });
  const assignment = await prisma.lecturerSubject.findFirstOrThrow({ where: { lecturerId: lecturer.id } });
  subjectId = assignment.subjectId;
  const question = await prisma.question.create({
    data: {
      subjectId, ownerId: lecturer.id, content: `Câu thử phím tắt ${Date.now()}?`, difficulty: 'EASY', status: 'DRAFT', source: 'e2e-shortcut',
      options: { create: ['Một', 'Hai', 'Ba', 'Bốn'].map((content, position) => ({ content, position, isCorrect: position === 0 })) },
    },
  });
  id = question.id;
});
test.afterAll(async () => {
  await prisma.question.deleteMany({ where: { id } });
  await prisma.$disconnect();
});

// Chân trang ghi "Ctrl + Enter để lưu": phải đúng dù con trỏ đang ở đâu trên màn soạn.
for (const where of ['ô soạn', 'nút độ khó', 'ngoài mọi ô'] as const)
  test(`Ctrl+Enter lưu câu hỏi khi đang ở ${where}`, async ({ page }) => {
    await login(page, 'lecturer@examai.local');
    await page.goto(`/lecturer/questions/${id}/edit`);
    await expect(page.getByRole('button', { name: 'Lưu thay đổi' })).toBeVisible();
    if (where === 'ô soạn') await page.getByRole('textbox', { name: 'Lời giải' }).click();
    else if (where === 'nút độ khó') await page.getByRole('radio', { name: 'Khó', exact: true }).click();
    else await page.getByRole('heading', { name: 'Chỉnh sửa câu hỏi' }).click();
    let saves = 0;
    page.on('request', (r) => { if (r.method() === 'PATCH' && r.url().endsWith(`/questions/${id}`)) saves++; });
    await page.keyboard.press('Control+Enter');
    await expect(page).toHaveURL(/\/lecturer\/questions\?subjectId=/, { timeout: 8000 });
    expect(saves).toBe(1);
  });
