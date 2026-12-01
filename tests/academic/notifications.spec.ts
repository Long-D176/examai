import { test, expect, request, type APIRequestContext, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';
import { randomUUID } from 'node:crypto';

const apiOrigin = process.env.ACADEMIC_API_ORIGIN ?? 'http://127.0.0.1:3001/api/v1/';
async function fixture() {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Notification E2E requires an authorized _test database');
  const prisma = new PrismaClient(), suffix = randomUUID(), password = 'NotificationTest123!';
  const passwordHash = await hash(password);
  const [admin, lecturer, student] = await Promise.all((['TECHNICIAN', 'LECTURER', 'STUDENT'] as const).map((role, i) => prisma.user.create({ data: { email: `bell-${i}-${suffix}@test.local`, displayName: `Thông báo ${i}`, role, passwordHash } })));
  const userIds = [admin.id, lecturer.id, student.id];
  const subject = await prisma.subject.create({ data: { code: `BELL-${suffix}`, name: 'Môn chuông thông báo' } });
  const semester = await prisma.semester.create({ data: { code: `BELL-${suffix}`, name: 'Học kỳ chuông', academicYear: '2026-2027', startsAt: new Date('2026-01-01'), endsAt: new Date('2027-01-01'), mappingVerified: true } });
  await prisma.lecturerSubject.create({ data: { lecturerId: lecturer.id, subjectId: subject.id } });
  const section = await prisma.courseSection.create({ data: { code: `BELL-${suffix}`, name: 'Lớp chuông', legacyTerm: semester.name, lecturerId: lecturer.id, subjectId: subject.id, semesterId: semester.id } });
  await prisma.enrollment.create({ data: { sectionId: section.id, studentId: student.id } });
  const question = await prisma.question.create({ data: { ownerId: lecturer.id, subjectId: subject.id, content: 'Giao thức nào bảo vệ kết nối web?', difficulty: 'EASY', status: 'APPROVED', source: 'notification-test', options: { create: ['TLS', 'FTP', 'HTTP', 'DNS'].map((content, position) => ({ content, position, isCorrect: position === 0 })) } } });
  const exam = await prisma.exam.create({ data: { title: 'Kỳ thi chuông thông báo', creatorId: admin.id, type: 'CENTRALIZED', mode: 'ASYNCHRONOUS', subjectId: subject.id, semesterId: semester.id, opensAt: new Date(Date.now() + 2 * 60 * 60_000), closesAt: new Date(Date.now() + 86_400_000), durationSeconds: 600, selections: { create: { questionId: question.id, baseOrder: 0, weight: 1 } } } });
  const contexts: APIRequestContext[] = [];
  async function apiUser(email: string) {
    const context = await request.newContext({ baseURL: apiOrigin }); contexts.push(context);
    const response = await context.post('auth/login', { data: { email, password } }); expect(response.status()).toBe(201);
    const cookies = (await context.storageState()).cookies;
    return { context, headers: { 'x-csrf-token': cookies.find(c => c.name === 'examai_csrf')!.value } };
  }
  async function login(page: Page, email: string) {
    await page.goto('/'); await page.getByLabel('Email', { exact: true }).fill(email); await page.getByLabel('Mật khẩu', { exact: true }).fill(password); await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page).toHaveURL(/\/(student|lecturer)\/dashboard$|\/student\/exams$/);
  }
  async function cleanup() {
    for (const context of contexts) await context.dispose();
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.candidateEnrollmentSource.deleteMany({ where: { candidate: { examId: exam.id } } });
    await prisma.examCandidate.deleteMany({ where: { examId: exam.id } });
    await prisma.examQuestionOption.deleteMany({ where: { examQuestion: { examId: exam.id } } });
    await prisma.examQuestion.deleteMany({ where: { examId: exam.id } });
    await prisma.examSelection.deleteMany({ where: { examId: exam.id } });
    await prisma.examScope.deleteMany({ where: { examId: exam.id } });
    await prisma.exam.delete({ where: { id: exam.id } });
    await prisma.questionOption.deleteMany({ where: { questionId: question.id } });
    await prisma.question.delete({ where: { id: question.id } });
    await prisma.enrollment.deleteMany({ where: { sectionId: section.id } });
    await prisma.courseSection.delete({ where: { id: section.id } });
    await prisma.lecturerSubject.deleteMany({ where: { subjectId: subject.id } });
    await prisma.subject.delete({ where: { id: subject.id } });
    await prisma.semester.delete({ where: { id: semester.id } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
  return { admin, lecturer, student, exam, apiUser, login, cleanup };
}

test('lecturer assignment appears in bell, opens the exam and clears badge', async ({ page }) => {
  const f = await fixture();
  try {
    const admin = await f.apiUser(f.admin.email);
    expect((await admin.context.put(`exams/${f.exam.id}/author`, { headers: admin.headers, data: { authorId: f.lecturer.id, expectedUpdatedAt: f.exam.updatedAt.toISOString() } })).ok()).toBe(true);
    await f.login(page, f.lecturer.email);
    const bell = page.getByRole('button', { name: 'Thông báo, 1 chưa đọc', exact: true }); await expect(bell).toBeVisible(); await bell.click();
    const dialog = page.getByRole('dialog', { name: 'Thông báo', exact: true });
    await expect(dialog.getByText('Bạn được giao ra đề')).toBeVisible();
    await page.keyboard.press('Escape'); await expect(dialog).toBeHidden(); await expect(bell).toBeFocused();
    await bell.click(); await dialog.getByRole('button', { name: /Bạn được giao ra đề/ }).click();
    await expect(page).toHaveURL(new RegExp(`/lecturer/exams/${f.exam.id}`));
    await expect(page.getByRole('button', { name: 'Thông báo', exact: true })).toBeVisible();
    await expect(page.locator('.notification-badge')).toHaveCount(0);
  } finally { await f.cleanup(); }
});

test('student receives a newly published exam', async ({ page }) => {
  const f = await fixture();
  try {
    const admin = await f.apiUser(f.admin.email), lecturer = await f.apiUser(f.lecturer.email);
    expect((await admin.context.put(`exams/${f.exam.id}/author`, { headers: admin.headers, data: { authorId: f.lecturer.id, expectedUpdatedAt: f.exam.updatedAt.toISOString() } })).ok()).toBe(true);
    const preview = await (await lecturer.context.get(`exams/${f.exam.id}/publish-preview`)).json();
    expect((await lecturer.context.post(`exams/${f.exam.id}/publish`, { headers: lecturer.headers, data: { previewToken: preview.token } })).ok()).toBe(true);
    await f.login(page, f.student.email);
    await page.getByRole('button', { name: 'Thông báo, 1 chưa đọc', exact: true }).click();
    await expect(page.getByRole('dialog').getByText('Có kỳ thi mới')).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: /Có kỳ thi mới/ }).click();
    await expect(page).toHaveURL(new RegExp(`/student/exams/${f.exam.id}`));
  } finally { await f.cleanup(); }
});
