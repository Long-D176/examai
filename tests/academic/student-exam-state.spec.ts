import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';

test('submitted and closed exams skip preflight across student pages', async ({ page }) => {
  const prisma = new PrismaClient();
  const stamp = Date.now().toString();
  const password = 'Fixture123!';
  try {
    const lecturer = await prisma.user.create({ data: { email: `state-owner-${stamp}@test.local`, displayName: 'Owner', role: 'LECTURER', passwordHash: await hash(password) } });
    const student = await prisma.user.create({ data: { email: `state-student-${stamp}@test.local`, displayName: 'Student', role: 'STUDENT', passwordHash: await hash(password) } });
    const subject = await prisma.subject.create({ data: { code: `S-${stamp}`, name: 'State subject' } });
    const semester = await prisma.semester.create({ data: { code: `S-${stamp}`, name: 'State semester', academicYear: '2026-2027', startsAt: new Date('2026-08-01'), endsAt: new Date('2026-12-31') } });
    const section = await prisma.courseSection.create({ data: { code: `S-${stamp}`, name: 'State section', legacyTerm: semester.name, subjectId: subject.id, semesterId: semester.id, lecturerId: lecturer.id } });
    await prisma.enrollment.create({ data: { sectionId: section.id, studentId: student.id, status: 'ENROLLED' } });
    const createExam = (title: string) => prisma.exam.create({ data: { creatorId: lecturer.id, subjectId: subject.id, semesterId: semester.id, type: 'CLASS_BASED', title, status: 'PUBLISHED', opensAt: new Date(Date.now() - 7200000), closesAt: new Date(Date.now() - 3600000), durationSeconds: 3600, scopes: { create: { sectionId: section.id } }, candidates: { create: { studentId: student.id } } } });
    const submitted = await createExam(`Đã nộp ${stamp}`);
    const closed = await createExam(`Đã đóng ${stamp}`);
    const repeatable = await prisma.exam.create({ data: { creatorId: lecturer.id, subjectId: subject.id, semesterId: semester.id, type: 'CLASS_BASED', title: `Nhiều lượt ${stamp}`, status: 'PUBLISHED', mode: 'ASYNCHRONOUS', maxAttempts: 2, opensAt: new Date(Date.now() - 3600000), closesAt: new Date(Date.now() + 86400000), durationSeconds: 3600, scopes: { create: { sectionId: section.id } }, candidates: { create: { studentId: student.id } } } });
    await prisma.attempt.create({ data: { examId: submitted.id, studentId: student.id, status: 'SUBMITTED', deadlineAt: new Date(), submittedAt: new Date(), score: 7 } });
    await prisma.attempt.create({ data: { examId: repeatable.id, studentId: student.id, status: 'SUBMITTED', deadlineAt: new Date(), submittedAt: new Date(), score: 7 } });
    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(student.email);
    await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page.locator('.app-shell')).toBeVisible();
    await page.goto(`/student/exams/${submitted.id}`);
    await expect(page.getByRole('heading', { name: 'Đã nộp', exact: true })).toBeVisible();
    await expect(page.getByText('Kết quả chưa được công bố.', { exact: false })).toBeVisible();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await page.goto(`/student/exams/${repeatable.id}`);
    await expect(page.getByRole('button', { name: 'Bắt đầu lượt tiếp theo' })).toBeVisible();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await page.goto(`/student/exams/${closed.id}`);
    await expect(page.getByRole('heading', { name: 'Kỳ thi đã đóng' })).toBeVisible();
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await page.goto('/student/classes');
    await expect(page.getByText('Đã đóng · Chưa làm')).toBeVisible();
    await expect(page.getByText('Đã nộp · Chờ kết quả')).toHaveCount(2);
    await page.screenshot({ path: 'test-results/student-exam-state.png', fullPage: true });
  } finally { await prisma.$disconnect(); }
});
