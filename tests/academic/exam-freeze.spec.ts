import { expect, test, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';

test('freeze and continue across admin and student rooms, with responsive accessible states', async ({ browser, baseURL }) => {
  test.setTimeout(180000);
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Requires _test database');
  const prisma = new PrismaClient();
  const contexts = await Promise.all([0, 1, 2].map(() => browser.newContext({ baseURL })));
  const pages = await Promise.all(contexts.map(c => c.newPage()));
  const [adminPage, a, b] = pages;
  const errors: string[] = [];
  // Bỏ qua đúng hai tiếng ồn không liên quan: /auth/me 401 trước khi đăng nhập và /favicon.ico 404 (app không có favicon).
  const ignored = (url: string) => /\/auth\/me$|\/favicon\.ico$/.test(url);
  pages.forEach(p => { p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !m.text().includes('423') && !ignored(m.location().url)) errors.push(`${m.text()} @ ${m.location().url}`); }); });
  const password = 'FreezeFixture123!';
  async function login(page: Page, email: string) {
    await page.goto('/');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await expect(page.locator('.app-shell')).toBeVisible();
  }
  async function post(page: Page, path: string) {
    return page.evaluate(async path => {
      const csrf = document.cookie.match(/(?:^|; )examai_csrf=([^;]*)/)?.[1] ?? '';
      const response = await fetch(`/api/v1${path}`, { method: 'POST', headers: { 'x-csrf-token': csrf, 'content-type': 'application/json' }, body: '{}' });
      return { status: response.status, body: await response.json() };
    }, path);
  }
  try {
    const stamp = Date.now().toString();
    const passwordHash = await hash(password);
    const [admin, studentA, studentB] = await Promise.all(['TECHNICIAN', 'STUDENT', 'STUDENT'].map((role, i) => prisma.user.create({ data: { email: `freeze-ui-${stamp}-${i}@test.local`, displayName: `Freeze ${i}`, role: role as 'TECHNICIAN' | 'STUDENT', passwordHash } })));
    const subject = await prisma.subject.create({ data: { code: `FREEZE-${stamp}`, name: 'Kiểm thử tạm dừng' } });
    const question = await prisma.question.create({ data: { ownerId: admin.id, subjectId: subject.id, content: 'Câu hỏi tổng hợp kiểm thử tạm dừng?', source: 'synthetic-freeze-test' } });
    const exam = await prisma.exam.create({ data: { creatorId: admin.id, subjectId: subject.id, title: `Kỳ thi tạm dừng ${stamp}`, status: 'PUBLISHED', type: 'CENTRALIZED', mode: 'ASYNCHRONOUS', opensAt: new Date(Date.now() - 60000), closesAt: new Date(Date.now() + 86400000), durationSeconds: 3600, requireFullscreen: false, candidates: { create: [studentA, studentB].map(s => ({ studentId: s.id })) }, questions: { create: { originalQuestionId: question.id, originalQuestionVersion: 1, content: question.content, difficultySnapshot: 'EASY', baseOrder: 0, weight: 1, shuffleOptions: false, source: 'synthetic-freeze-test', options: { create: ['Một', 'Hai', 'Ba', 'Bốn'].map((content, position) => ({ content, position, isCorrect: position === 0 })) } } } } });
    await login(adminPage, admin.email);
    await login(a, studentA.email);
    const start = await post(a, `/exams/${exam.id}/attempts`);
    expect(start.status).toBe(201);
    const attemptId = start.body.attempt_id as string;
    await a.goto(`/student/attempts/${attemptId}`);
    await expect(a.getByRole('radio').first()).toBeEnabled();
    await login(b, studentB.email);
    await adminPage.goto('/admin/exams?view=live');
    const card = adminPage.locator('.live-exam-card').filter({ hasText: exam.title });
    async function action(name: string) {
      await card.getByRole('button', { name, exact: true }).click();
      const dialog = adminPage.getByRole('dialog');
      await dialog.getByLabel('Lý do', { exact: true }).fill('Kiểm thử tạm dừng');
      await dialog.getByRole('button', { name: 'Xác nhận thao tác' }).click();
      await expect(dialog).not.toBeVisible();
    }
    for (const width of [1440, 390]) for (const colorScheme of ['light', 'dark'] as const) {
      for (const page of [adminPage, a]) {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme, reducedMotion: width === 390 ? 'reduce' : 'no-preference' });
        // The application supports a persisted explicit theme as well as the media preference.
        await page.evaluate(theme => { document.documentElement.dataset.theme = theme; localStorage.setItem('examai-theme', theme); }, colorScheme);
      }
      const before = await prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } });
      if (width === 1440 && colorScheme === 'light') {
        // Rê chuột vào nút: tooltip cơ chế hiện ra, gắn với nút qua aria-describedby, Esc tắt được.
        const pauseButton = card.getByRole('button', { name: 'Tạm dừng kỳ thi', exact: true });
        await pauseButton.hover();
        const tip = adminPage.getByRole('tooltip').filter({ hasText: 'Tạm dừng kỳ thi · cơ chế' });
        await expect(tip).toBeVisible();
        await expect(tip).toContainText('Khi tiếp tục, hạn từng bài và giờ đóng kỳ được cộng đúng thời gian đã tạm dừng.');
        await expect(pauseButton).toHaveAttribute('aria-describedby', (await tip.getAttribute('id'))!);
        await card.getByRole('button', { name: 'Tạm dừng cho vào thi', exact: true }).hover();
        await expect(adminPage.getByRole('tooltip').filter({ hasText: 'Khác "Tạm dừng kỳ thi": người đang làm vẫn làm tiếp.' })).toBeVisible();
        await adminPage.keyboard.press('Escape');
        await expect(adminPage.getByRole('tooltip')).toHaveCount(0);
        await adminPage.mouse.move(0, 0);
      }
      await action('Tạm dừng kỳ thi');
      const frozen = await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } });
      const modal = a.getByRole('alertdialog', { name: 'Kỳ thi đang tạm dừng' });
      await expect(modal).toBeVisible({ timeout: 6000 });
      await expect(card.getByText('Đang tạm dừng', { exact: true })).toBeVisible();
      await expect(card.getByRole('button')).toHaveCount(2);
      await expect(card.getByRole('button', { name: 'Tiếp tục kỳ thi' })).toHaveClass(/primary/);
      // showModal() làm phần còn lại của trang inert (rời cây accessibility) nên tìm bằng DOM; ô vẫn phải disabled thật.
      await expect(a.locator('input[type="radio"]').first()).toBeDisabled();
      const stopped = await modal.locator('p').innerText();
      await a.waitForTimeout(3100);
      expect(await modal.locator('p').innerText()).toBe(stopped);
      await a.keyboard.press('Escape');
      await expect(modal).toBeVisible();
      if (width === 1440 && colorScheme === 'light') {
        a.once('dialog', d => void d.accept());
        await a.reload();
        await expect(modal).toBeVisible();
        await b.goto('/student/exams');
        const studentCard = b.locator('.student-exam-card').filter({ hasText: exam.title });
        await expect(studentCard.getByText('Đang tạm dừng · chưa thể bắt đầu', { exact: true })).toBeVisible();
        await expect(studentCard.getByRole('button', { name: /Bắt đầu/ })).toHaveCount(0);
        const blocked = await post(b, `/exams/${exam.id}/attempts`);
        expect(blocked.status).toBe(423); expect(blocked.body.code).toBe('EXAM_FROZEN');
      }
      await adminPage.screenshot({ path: `test-results/screenshots/exam-freeze-live-${width}-${colorScheme}.png`, fullPage: true });
      await a.screenshot({ path: `test-results/screenshots/exam-freeze-room-${width}-${colorScheme}.png`, fullPage: true });
      for (const page of [adminPage, a]) expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await action('Tiếp tục kỳ thi');
      await expect(modal).not.toBeVisible({ timeout: 6500 });
      await expect(a.getByRole('status').filter({ hasText: 'Kỳ thi đã tiếp tục · được cộng thêm' })).toBeVisible();
      await expect(a.locator('.freeze-dialog')).toHaveCount(0);
      await expect(a.getByText('Đồng hồ đã dừng ở', { exact: false })).toHaveCount(0);
      await expect(a.locator('input[type="radio"]').first()).toBeEnabled();
      await a.screenshot({ path: `test-results/screenshots/exam-freeze-toast-${width}-${colorScheme}.png`, fullPage: true });
      const after = await prisma.attempt.findUniqueOrThrow({ where: { id: attemptId } });
      const delta = after.frozenSecondsTotal - before.frozenSecondsTotal;
      expect(after.deadlineAt.getTime() - before.deadlineAt.getTime()).toBe(delta * 1000);
      expect(delta).toBeGreaterThanOrEqual(Math.floor((Date.now() - frozen.frozenAt!.getTime()) / 1000) - 7);
    }
    // Ở khổ hẹp radio gốc bị ẩn (display: none); bấm vào nhãn đáp án như người dùng thật.
    await a.locator('.answer-option').first().click();
    await expect.poll(async () => prisma.attemptAnswer.count({ where: { attemptQuestion: { attemptId }, selectedExamOptionId: { not: null } } })).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map(c => c.close()));
    await prisma.$disconnect();
  }
});
