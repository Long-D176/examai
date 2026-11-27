import { expect, request, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';

test('live monitoring shows server counts without management table', async ({ page }) => {
  const prisma = new PrismaClient();
  const stamp = Date.now().toString();
  const password = 'Fixture123!';
  try {
    const passwordHash = await hash(password);
    const admin = await prisma.user.create({ data: { email: `live-admin-${stamp}@test.local`, displayName: 'Admin', role: 'TECHNICIAN', passwordHash } });
    const students = await Promise.all([0, 1, 2].map((index) => prisma.user.create({ data: { email: `live-student-${stamp}-${index}@test.local`, displayName: `Student ${index}`, role: 'STUDENT', passwordHash } })));
    const subject = await prisma.subject.create({ data: { code: `LIVE-${stamp}`, name: 'Monitoring subject' } });
    const semester = await prisma.semester.create({ data: { code: `LIVE-${stamp}`, name: 'Monitoring semester', academicYear: '2026-2027', startsAt: new Date('2026-08-01'), endsAt: new Date('2026-12-31') } });
    const exam = await prisma.exam.create({ data: { creatorId: admin.id, subjectId: subject.id, semesterId: semester.id, type: 'CENTRALIZED', title: `Live fixture ${stamp}`, status: 'PUBLISHED', opensAt: new Date(Date.now() - 3600000), closesAt: new Date(Date.now() + 3600000), durationSeconds: 3600, candidates: { create: students.map((student) => ({ studentId: student.id })) } } });
    await prisma.attempt.createMany({ data: [{ examId: exam.id, studentId: students[0].id, status: 'IN_PROGRESS', deadlineAt: new Date(Date.now() - 1000) }, { examId: exam.id, studentId: students[1].id, status: 'SUBMITTED', deadlineAt: new Date(), submittedAt: new Date() }] });
    const context = await request.newContext({ baseURL: 'http://127.0.0.1:3001/api/v1/' });
    try {
      expect((await context.post('auth/login', { data: { email: admin.email, password } })).status()).toBe(201);
      const response = await context.get('admin/live-exams');
      expect(response.status()).toBe(200);
      const item = (await response.json()).items.find((entry: { id: string }) => entry.id === exam.id);
      expect(item.monitoring).toEqual({ eligible: 3, notStarted: 1, inProgress: 1, submitted: 1, overdue: 1 });
      expect(item).not.toHaveProperty('attempts');
      const single = await context.get(`admin/exams/${exam.id}/monitoring`);
      expect(single.status()).toBe(200);
      expect((await single.json()).monitoring).toEqual({ eligible: 3, notStarted: 1, inProgress: 1, submitted: 1, overdue: 1 });
    } finally { await context.dispose(); }
    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(admin.email);
    await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page.locator('.app-shell')).toBeVisible();
    // Đường dẫn cũ chuyển sang Kỳ thi → "Đang diễn ra"; thẻ giám sát có thao tác vận hành ngay tại chỗ.
    await page.goto('/admin/live-exams');
    await expect(page).toHaveURL(/\/admin\/exams\?view=live$/);
    await expect(page.getByRole('tab', { name: 'Đang diễn ra' })).toHaveAttribute('aria-selected', 'true');
    const card = page.locator('.live-exam-card').filter({ hasText: exam.title });
    await expect(card.getByText('Chưa bắt đầu', { exact: true })).toBeVisible();
    await expect(card.getByRole('link', { name: exam.title })).toHaveAttribute('href', `/admin/exams/${exam.id}`);
    await expect(card.getByRole('button', { name: 'Tạm dừng cho vào thi' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Xóa' })).toHaveCount(0);
    await prisma.exam.update({ where: { id: exam.id }, data: { admissionPaused: true } });
    await page.getByRole('button', { name: 'Làm mới', exact: true }).click();
    await expect(card.getByText('Tạm dừng cho vào thi', { exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Tạm dừng cho vào thi' })).toHaveCount(0);
    await expect(card.getByRole('button', { name: 'Mở lại cho vào thi' })).toBeVisible();
    await page.goto(`/admin/exams/${exam.id}`);
    await expect(page.getByRole('button', { name: /Tình trạng làm bài/ })).toBeVisible();
    await page.screenshot({ path: 'test-results/live-monitoring.png', fullPage: true });
  } finally { await prisma.$disconnect(); }
});
