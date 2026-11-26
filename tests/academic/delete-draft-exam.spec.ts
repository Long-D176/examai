import { test, expect, request } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';

test('giảng viên xóa kỳ thi nháp của mình; không xóa được kỳ đã công bố hay của người khác', async ({ page }) => {
  const prisma = new PrismaClient();
  const suffix = Date.now().toString();
  const password = 'DraftDelete123!';
  const passwordHash = await hash(password);
  const owner = await prisma.user.create({ data: { email: `draft-owner-${suffix}@test.local`, displayName: 'Giảng viên nháp', role: 'LECTURER', passwordHash } });
  const other = await prisma.user.create({ data: { email: `draft-other-${suffix}@test.local`, displayName: 'Giảng viên khác', role: 'LECTURER', passwordHash } });
  const subject = await prisma.subject.create({ data: { code: `DRF-${suffix}`, name: 'Môn xóa nháp' } });
  const semester = await prisma.semester.create({ data: { code: `DRF-HK-${suffix}`, name: 'Học kỳ xóa nháp', academicYear: '2026-2027', startsAt: new Date('2026-01-01'), endsAt: new Date('2027-01-01'), mappingVerified: true } });
  const section = await prisma.courseSection.create({ data: { code: `DRF-01-${suffix}`, name: 'Lớp xóa nháp', legacyTerm: semester.name, subjectId: subject.id, semesterId: semester.id, lecturerId: owner.id } });
  const question = await prisma.question.create({ data: { ownerId: owner.id, subjectId: subject.id, content: 'Câu xóa nháp?', difficulty: 'EASY', status: 'APPROVED', source: 'draft-test', externalId: suffix, options: { create: [0, 1, 2, 3].map((position) => ({ position, content: `PA ${position + 1}`, isCorrect: position === 0 })) } } });
  const base = { creatorId: owner.id, subjectId: subject.id, semesterId: semester.id, type: 'CLASS_BASED' as const, mode: 'SYNCHRONOUS' as const, opensAt: new Date(Date.now() + 3_600_000), closesAt: new Date(Date.now() + 7_200_000), durationSeconds: 3600 };
  const fromTable = await prisma.exam.create({ data: { ...base, title: `Nháp bảng ${suffix}`, rules: { create: { difficulty: 'EASY', count: 1, weight: 1 } }, selections: { create: { questionId: question.id, baseOrder: 0, weight: 1 } }, scopes: { create: { sectionId: section.id } } } });
  const fromWizard = await prisma.exam.create({ data: { ...base, title: `Nháp wizard ${suffix}` } });
  const published = await prisma.exam.create({ data: { ...base, title: `Đã công bố ${suffix}`, status: 'PUBLISHED' } });
  const api = async (email: string) => {
    const context = await request.newContext({ baseURL: 'http://127.0.0.1:3001/api/v1/' });
    const response = await context.post('auth/login', { data: { email, password } });
    expect(response.status()).toBe(201);
    const { csrfToken } = await response.json();
    return { context, headers: { 'x-csrf-token': csrfToken } };
  };
  try {
    const o = await api(owner.email);
    const x = await api(other.email);
    try {
      expect((await x.context.delete(`exams/${fromWizard.id}/draft`, { headers: x.headers })).status()).toBe(404);
      expect((await o.context.delete(`exams/${published.id}/draft`, { headers: o.headers })).status()).toBe(409);
      expect((await o.context.delete(`exams/${fromWizard.id}/draft`)).status()).toBe(403);
    } finally { await o.context.dispose(); await x.context.dispose(); }

    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(owner.email);
    await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page).toHaveURL(/\/lecturer\/dashboard$/);

    await page.goto('/lecturer/exams');
    await expect(page.getByRole('button', { name: `Xóa bản nháp Đã công bố ${suffix}` })).toHaveCount(0);
    await page.screenshot({ path: 'test-results/screenshots/lecturer-exams-delete-draft.png', fullPage: true });
    await page.getByRole('button', { name: `Xóa bản nháp Nháp bảng ${suffix}` }).click();
    await expect(page.getByRole('dialog', { name: 'Xóa kỳ thi nháp' })).toBeVisible();
    await page.screenshot({ path: 'test-results/screenshots/lecturer-exams-delete-draft-dialog.png' });
    await page.getByRole('dialog').getByRole('button', { name: 'Xóa bản nháp' }).click();
    await expect(page.getByRole('link', { name: `Nháp bảng ${suffix}` })).toHaveCount(0);
    expect(await prisma.exam.findUnique({ where: { id: fromTable.id } })).toBeNull();
    expect(await prisma.examScope.count({ where: { examId: fromTable.id } })).toBe(0);
    expect(await prisma.question.findUnique({ where: { id: question.id } })).not.toBeNull();

    await page.goto(`/lecturer/exams/${fromWizard.id}?step=1`);
    await expect(page.getByRole('button', { name: `Xóa bản nháp Nháp wizard ${suffix}` })).toBeVisible();
    await page.screenshot({ path: 'test-results/screenshots/exam-wizard-delete-draft.png' });
    await page.getByRole('button', { name: `Xóa bản nháp Nháp wizard ${suffix}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Xóa bản nháp' }).click();
    await expect(page).toHaveURL(/\/lecturer\/exams$/);
    expect(await prisma.exam.findUnique({ where: { id: fromWizard.id } })).toBeNull();
    expect(await prisma.exam.findUnique({ where: { id: published.id } })).not.toBeNull();
    expect(await prisma.auditLog.count({ where: { entityId: { in: [fromTable.id, fromWizard.id] }, action: 'Xóa kỳ thi nháp' } })).toBe(2);
  } finally { await prisma.$disconnect(); }
});
