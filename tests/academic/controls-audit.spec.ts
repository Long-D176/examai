import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';

test('admin labels describe their actions and audit events', async ({ page }) => {
  const prisma = new PrismaClient();
  const stamp = Date.now().toString();
  const password = 'Fixture123!';
  try {
    const admin = await prisma.user.create({ data: { email: `controls-${stamp}@test.local`, displayName: 'Admin kiểm thử', role: 'TECHNICIAN', passwordHash: await hash(password) } });
    const semester = await prisma.semester.create({ data: { code: `CTRL-${stamp}`, name: `Học kỳ ${stamp}`, academicYear: '2026-2027', startsAt: new Date('2026-08-01'), endsAt: new Date('2026-12-31') } });
    const subject = await prisma.subject.create({ data: { code: `CTRL-${stamp}`, name: 'Môn kiểm thử' } });
    const exam = await prisma.exam.create({ data: { creatorId: admin.id, subjectId: subject.id, semesterId: semester.id, type: 'CENTRALIZED', title: `Kỳ thi ${stamp}`, opensAt: new Date(), closesAt: new Date(Date.now() + 3600000), durationSeconds: 3600 } });
    await prisma.auditLog.create({ data: { actorId: admin.id, action: 'EXAM_PAUSE', entityType: 'Kỳ thi', entityId: exam.id, diff: { reason: 'Fixture' } } });
    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(admin.email);
    await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page.locator('.app-shell')).toBeVisible();
    await page.goto('/admin/semesters');
    // Học kỳ chỉ quản lý lịch; tạo lớp học phần nằm ở trang Lớp học phần.
    const semesterRow = page.getByRole('row').filter({ hasText: semester.code });
    await expect(semesterRow.getByRole('button', { name: /Sửa|Xác nhận lịch/ })).toBeVisible();
    await expect(semesterRow.getByRole('link', { name: '0 lớp' })).toHaveAttribute('href', `/admin/course-sections?semesterId=${semester.id}`);
    await expect(page.getByRole('button', { name: 'Tạo lớp học phần' })).toHaveCount(0);
    await page.goto('/admin/audit-logs');
    const row = page.getByRole('row').filter({ hasText: exam.title });
    await expect(row).toContainText('Tạm dừng cho vào thi');
    await row.getByText('Chi tiết kỹ thuật').focus();
    await page.keyboard.press('Enter');
    await expect(row).toContainText(exam.id);
    await page.screenshot({ path: 'test-results/admin-audit-readable.png', fullPage: true });
  } finally { await prisma.$disconnect(); }
});
