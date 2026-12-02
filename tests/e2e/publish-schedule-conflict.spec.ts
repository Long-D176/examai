import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { login } from './helpers';

test('cảnh báo hai kỳ thi linh hoạt trùng giờ, cho huỷ rồi vẫn công bố', async ({ page }) => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Cần cơ sở dữ liệu kiểm thử');
  const prisma = new PrismaClient();
  const ids: string[] = [];
  try {
    const section = await prisma.courseSection.findUniqueOrThrow({ where: { code: 'DEMO-CS-01' } });
    const student = await prisma.user.findUniqueOrThrow({ where: { email: 'student@examai.local' } });
    const question = await prisma.question.findFirstOrThrow({ where: { subjectId: section.subjectId, status: 'APPROVED', difficulty: { not: 'UNKNOWN' } } });
    const shared = {
      type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', creatorId: section.lecturerId, subjectId: section.subjectId,
      semesterId: section.semesterId, closesAt: new Date(Date.now() + 2 * 3_600_000), durationSeconds: 1800,
    } as const;
    const active = await prisma.exam.create({ data: {
      ...shared, title: `Thi linh hoạt đang mở ${Date.now()}`, opensAt: new Date(Date.now() - 60_000),
      status: 'PUBLISHED', publishedAt: new Date(), candidates: { create: { studentId: student.id } },
    } });
    ids.push(active.id);
    const draft = await prisma.exam.create({ data: {
      ...shared, title: `Thi linh hoạt chờ công bố ${Date.now()}`, opensAt: new Date(Date.now() + 60_000),
      scopes: { create: { sectionId: section.id } }, selections: { create: { questionId: question.id, weight: 1, baseOrder: 0 } },
    } });
    ids.push(draft.id);
    await login(page, 'lecturer@examai.local');
    await page.goto(`/lecturer/exams/${draft.id}?step=4`);
    const notice = page.getByRole('dialog', { name: 'Trùng lịch thi' });
    async function publish() {
      await page.getByRole('button', { name: 'Công bố kỳ thi', exact: true }).click();
      await page.getByRole('button', { name: 'Xác nhận công bố', exact: true }).click();
      await expect(notice.getByText(active.title, { exact: false }).first()).toBeVisible();
    }
    await publish();
    await notice.getByRole('button', { name: 'Huỷ', exact: true }).click();
    await expect(page.getByText('Chưa công bố vì trùng lịch thi')).toBeVisible();
    expect((await prisma.exam.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe('DRAFT');
    await publish();
    await notice.getByRole('button', { name: 'Vẫn công bố' }).click();
    await expect.poll(async () => (await prisma.exam.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe('PUBLISHED');
  } finally {
    const examId = { in: ids };
    await prisma.candidateEnrollmentSource.deleteMany({ where: { candidate: { examId } } });
    await prisma.examCandidate.deleteMany({ where: { examId } });
    await prisma.examQuestionOption.deleteMany({ where: { examQuestion: { examId } } });
    await prisma.examQuestion.deleteMany({ where: { examId } });
    await prisma.exam.deleteMany({ where: { id: examId } });
    await prisma.$disconnect();
  }
});
