import { expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { PrismaClient } from '@prisma/client';
import { login } from './helpers';

/** Real API/browser checks; all fixtures belong to the isolated *_test database. */
export async function verifyExamReports(page: Page, prisma: PrismaClient, examId: string, sectionId: string) {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Report checks require a *_test database');
  const exam = await prisma.exam.findUniqueOrThrow({ where: { id: examId } });
  const section = await prisma.courseSection.findUniqueOrThrow({ where: { id: sectionId } });
  const extraIds: string[] = [];
  const errors: string[] = [];
  const onConsole = (message: import('@playwright/test').ConsoleMessage) => { if (message.type() === 'error') errors.push(message.text()); };
  const onError = (error: Error) => errors.push(error.message);
  async function shots(name: string) {
    for (const width of [1440, 375]) for (const colorScheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      // The app honors the saved explicit preference before the OS preference.
      const target = colorScheme === 'dark' ? 'Chuyển sang giao diện tối' : 'Chuyển sang giao diện sáng';
      const toggle = page.getByRole('button', { name: target }).filter({ visible: true });
      if (await toggle.count()) await toggle.click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      if (name === 'admin') {
        const box = await page.getByRole('combobox', { name: 'Chọn kỳ thi', exact: true }).boundingBox();
        expect(box!.height).toBeLessThanOrEqual(60);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `test-results/screenshots/ui-exam-reports-${name}-${width}-${colorScheme}.png`, fullPage: true, animations: 'disabled' });
      if (name === 'exam-open') await page.screenshot({ path: `test-results/screenshots/ui-exam-detail-fixed-${width}-${colorScheme}.png`, fullPage: true, animations: 'disabled' });
    }
  }
  try {
    for (const kind of ['active', 'scheduled', 'draft']) {
      const item = await prisma.exam.create({ data: {
        creatorId: exam.creatorId, subjectId: exam.subjectId, title: `Kiểm chứng ${kind}`,
        type: 'CLASS_BASED', mode: 'ASYNCHRONOUS', status: kind === 'draft' ? 'DRAFT' : 'PUBLISHED',
        opensAt: new Date(Date.now() + (kind === 'scheduled' ? 3_600_000 : -60_000)),
        closesAt: new Date(Date.now() + 7_200_000), durationSeconds: 600,
        scopes: { create: { sectionId } },
      } });
      extraIds.push(item.id);
    }
    await login(page, 'lecturer@examai.local');
    page.on('console', onConsole); page.on('pageerror', onError);
    // The report fixture has already closed before results publication. Check live
    // controls on the active fixture, then verify they disappear on the closed exam.
    await page.goto(`/lecturer/exams/${extraIds[0]}`);
    await expect(page.getByRole('button', { name: 'Đóng ngay, nộp hộ bài đang làm', exact: true })).toBeVisible();
    await page.goto(`/lecturer/exams/${examId}`);
    await expect(page.getByRole('region', { name: 'Thao tác kỳ thi', exact: true })).toBeVisible();
    await expect(page.getByLabel('Tìm kỳ thi', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Bảng quản lý kỳ thi' })).toHaveCount(0);
    await expect(page.locator('.exam-management-table')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Thao tác kỳ thi', exact: true })).toContainText('Đã đóng');
    await expect(page.getByRole('button', { name: 'Đóng ngay, nộp hộ bài đang làm', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Xóa', exact: true })).toHaveCount(0);
    for (const title of ['Đề thi đã chốt', 'Danh sách thí sinh dự thi']) {
      const toggle = page.getByRole('button', { name: new RegExp(title) });
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      const region = page.locator('[role="region"]').filter({ has: page.locator(':scope > *') });
      const id = await toggle.getAttribute('aria-controls');
      expect(id).toBeTruthy();
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator(`[id="${id}"]`)).toBeVisible();
      await expect(toggle.locator('.chevron')).toHaveCSS('transform', 'matrix(-1, 0, 0, -1, 0, 0)');
      await expect(region).not.toHaveCount(0);
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator(`[id="${id}"]`)).toBeHidden();
    }
    await shots('exam');
    await page.getByRole('button', { name: /Đề thi đã chốt/ }).click();
    await page.getByRole('button', { name: /Danh sách thí sinh dự thi/ }).click();
    await expect(page.locator('.exam-published-questions')).toBeVisible();
    const questionCount = await prisma.examQuestion.count({ where: { examId } });
    expect(questionCount).toBeGreaterThan(0);
    await expect(page.locator('.exam-published-questions article')).toHaveCount(questionCount);
    await expect(page.locator('.exam-detail-summary')).toContainText(`${questionCount} câu hỏi`);
    await expect(page.getByRole('button', { name: /Đề thi đã chốt/ })).toContainText(`${questionCount} câu`);
    await shots('exam-open');
    await page.goto('/lecturer/reports');
    await page.getByLabel('Tìm môn học / mã lớp').fill(section.code);
    await expect(page.locator('.report-section-card')).toHaveCount(1);
    await expect(page.locator('.report-section-card')).toContainText('3 kỳ thi');
    await shots('classes');
    await page.locator('.report-section-card').click();
    for (const title of ['Đang diễn ra', 'Sắp diễn ra', 'Đã diễn ra']) {
      const toggle = page.getByRole('button', { name: `${title} 1 kỳ thi`, exact: true });
      await expect(toggle).toBeVisible();
      if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
    }
    await expect(page.locator('.report-exam-row')).toHaveCount(3);
    await expect(page.getByText('Kiểm chứng draft', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Theo dõi', exact: true })).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'Xem kỳ thi', exact: true })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Xuất CSV', exact: true })).toHaveCount(1);
    await shots('list');
    const downloading = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Xuất CSV', exact: true }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toMatch(/^ket-qua_flow-\d+_ky-thi-vong-doi-\d+_\d{8}\.csv$/);
    const bytes = await readFile((await download.path())!);
    expect([...bytes.subarray(0, 3)]).toEqual([239, 187, 191]);
    const lines = bytes.toString('utf8').slice(1).split('\r\n');
    expect(lines[0]).toBe('"STT","Họ tên","Email","Trạng thái","Điểm","Thời gian làm bài (giây)","Thời gian làm bài","Bắt đầu","Nộp bài"');
    expect(lines.length - 1).toBe(await prisma.attempt.count({ where: { examId } }));
    expect(lines[1]).toContain('"10.00"');
    await download.saveAs('test-results/screenshots/ui-exam-reports-download.csv');
    await page.getByRole('button', { name: 'Xem kết quả', exact: true }).click();
    const detailUrl = page.url();
    expect(new URL(detailUrl).searchParams.get('sectionId')).toBe(sectionId);
    expect(new URL(detailUrl).searchParams.get('examId')).toBe(examId);
    await page.reload();
    await expect(page).toHaveURL(detailUrl);
    await expect(page.getByRole('heading', { name: 'Phân bố điểm', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Danh sách bài làm', exact: true })).toBeVisible();
    await expect(page.locator('.stat-grid')).toContainText('10.00');
    await shots('detail');
    await page.getByRole('button', { name: '‹ Danh sách kỳ thi' }).click();
    expect(new URL(page.url()).searchParams.has('examId')).toBe(false);
    await page.getByRole('button', { name: 'Theo dõi', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Kiểm chứng active', exact: true })).toBeVisible();
    await expect(page.locator('.stat-grid')).not.toContainText('10.00');
    await expect(page.getByRole('button', { name: 'Chờ kỳ thi đóng', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Xuất CSV', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: '‹ Danh sách kỳ thi' }).click();
    await page.getByRole('button', { name: '‹ Chọn lớp khác' }).click();
    expect(new URL(page.url()).searchParams.has('sectionId')).toBe(false);
    // Exercise the shared confirmation dialog through the single-exam toolbar.
    await page.goto(`/lecturer/exams/${extraIds[0]}`);
    const toolbar = page.getByRole('region', { name: 'Thao tác kỳ thi', exact: true });
    for (const [label, paused, state] of [
      ['Tạm dừng cho vào thi', true, 'PUBLISHED'],
      ['Mở lại cho vào thi', false, 'PUBLISHED'],
      ['Đóng kỳ thi, chờ bài đang làm', false, 'CLOSED'],
    ] as const) {
      await toolbar.getByRole('button', { name: label, exact: true }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText('Kiểm chứng active');
      await expect(dialog.getByRole('button', { name: 'Xác nhận thao tác' })).toBeDisabled();
      await dialog.getByLabel('Lý do', { exact: true }).fill('Kiểm chứng thao tác từ chi tiết');
      await dialog.getByRole('button', { name: 'Xác nhận thao tác' }).click();
      await expect(dialog).toHaveCount(0);
      await expect(toolbar.locator('.exam-state')).toHaveText(state === 'CLOSED' ? 'Đã đóng' : paused ? 'Tạm dừng cho vào thi' : 'Đã công bố');
      await expect(page).toHaveURL(new RegExp(`/lecturer/exams/${extraIds[0]}$`));
      const stored = await prisma.exam.findUniqueOrThrow({ where: { id: extraIds[0] } });
      expect(stored.admissionPaused).toBe(paused);
      expect(stored.status).toBe(state);
    }
    await expect(toolbar.getByRole('button', { name: 'Tạm dừng cho vào thi', exact: true })).toHaveCount(0);
    await expect(toolbar.getByRole('button', { name: 'Mở lại cho vào thi', exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
    page.off('console', onConsole); page.off('pageerror', onError);
    await login(page, 'admin@examai.local');
    page.on('console', onConsole); page.on('pageerror', onError);
    await page.goto(`/admin/reports?examId=${examId}`);
    await expect(page.getByRole('combobox', { name: 'Chọn kỳ thi', exact: true })).toHaveValue(examId);
    await expect(page.getByRole('form', { name: 'Bộ lọc báo cáo' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Danh sách bài làm', exact: true })).toBeVisible();
    await shots('admin');
    expect(errors).toEqual([]);
  } finally {
    page.off('console', onConsole); page.off('pageerror', onError);
    await prisma.auditLog.deleteMany({ where: { entityId: { in: extraIds } } });
    await prisma.examScope.deleteMany({ where: { examId: { in: extraIds } } });
    await prisma.exam.deleteMany({ where: { id: { in: extraIds } } });
  }
}
