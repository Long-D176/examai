import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';

test('publish confirmation lists malformed question and stays disabled', async ({ page }) => {
  const prisma = new PrismaClient();
  const stamp = Date.now().toString();
  const password = 'Fixture123!';
  try {
    const lecturer = await prisma.user.create({ data: { email: `quality-${stamp}@test.local`, displayName: 'Giảng viên kiểm thử', role: 'LECTURER', passwordHash: await hash(password) } });
    const student = await prisma.user.create({ data: { email: `quality-student-${stamp}@test.local`, displayName: 'Sinh viên kiểm thử', role: 'STUDENT', passwordHash: await hash(password) } });
    const subject = await prisma.subject.create({ data: { code: `Q-${stamp}`, name: 'Môn kiểm thử chất lượng' } });
    await prisma.lecturerSubject.create({ data: { lecturerId: lecturer.id, subjectId: subject.id } });
    const semester = await prisma.semester.create({ data: { code: `Q-${stamp}`, name: 'Học kỳ kiểm thử', academicYear: '2026-2027', startsAt: new Date('2026-08-01'), endsAt: new Date('2026-12-31') } });
    const section = await prisma.courseSection.create({ data: { code: `Q-${stamp}`, name: 'Lớp kiểm thử', legacyTerm: semester.name, subjectId: subject.id, semesterId: semester.id, lecturerId: lecturer.id } });
    await prisma.enrollment.create({ data: { sectionId: section.id, studentId: student.id, status: 'ENROLLED' } });
    const question = await prisma.question.create({ data: { ownerId: lecturer.id, subjectId: subject.id, content: 'Câu kiểm thử thiếu phương án?', difficulty: 'EASY', status: 'APPROVED', source: `ui-fixture-${stamp}`, options: { create: [{ content: 'Đúng', position: 0, isCorrect: true }, { content: 'Sai 1', position: 1 }, { content: 'Sai 2', position: 2 }] } } });
    const exam = await prisma.exam.create({ data: { creatorId: lecturer.id, subjectId: subject.id, semesterId: semester.id, type: 'CLASS_BASED', title: `Đề lỗi ${stamp}`, mode: 'SYNCHRONOUS', opensAt: new Date(Date.now() + 3_600_000), closesAt: new Date(Date.now() + 7_200_000), durationSeconds: 3600, selections: { create: { questionId: question.id, baseOrder: 0, weight: 1 } }, scopes: { create: { sectionId: section.id } } } });
    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(lecturer.email);
    await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page.locator('.app-shell')).toBeVisible();
    await page.goto(`/lecturer/exams/${exam.id}?step=4`);
    await expect(page.getByText('Câu hỏi cần xử lý trước khi công bố')).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Câu kiểm thử thiếu phương án?' })).toContainText('Cần đúng 4 phương án');
    await expect(page.getByRole('listitem').filter({ hasText: question.id })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Công bố kỳ thi/ })).toBeDisabled();
    await page.screenshot({ path: 'test-results/question-quality-publish.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    if (await page.locator('.sidebar-close').isVisible()) await page.locator('.sidebar-close').evaluate((element) => (element as HTMLElement).click());
    await expect(page.getByRole('listitem').filter({ hasText: 'Câu kiểm thử thiếu phương án?' })).toBeVisible();
    await page.screenshot({ path: 'test-results/question-quality-publish-mobile.png', fullPage: true });
  } finally { await prisma.$disconnect(); }
});
