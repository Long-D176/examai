import { expect, test, type Page } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { login, openStudentExam, resetStudentAttempts } from './helpers';

// Chống gian lận trên trình duyệt thật + API thật (docs/ANTI_CHEAT_PLAN.md). Chỉ chạy trên database *_test.
const EXAM = 'Bài kiểm tra Demo';
const prisma = new PrismaClient();

async function setPolicy(data: Record<string, unknown>) {
  await prisma.exam.updateMany({ where: { title: EXAM }, data });
}
async function latestAttempt() {
  return prisma.attempt.findFirstOrThrow({ where: { exam: { title: EXAM }, student: { email: 'student@examai.local' } }, orderBy: { startedAt: 'desc' }, include: { events: true } });
}
async function waitForEvents(types: string[], timeout = 15_000) {
  await expect.poll(async () => { const found = new Set((await latestAttempt()).events.map((e) => e.type)); return types.filter((t) => !found.has(t)); }, { timeout }).toEqual([]);
}
/** Giả lập rời tab: Playwright không ẩn được tab thật nên ghi đè visibilityState rồi phát sự kiện như trình duyệt. */
async function setVisibility(page: Page, state: 'hidden' | 'visible') {
  await page.evaluate((value) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('anti-cheat e2e chỉ chạy trên database *_test');
});
test.afterAll(async () => {
  await setPolicy({ proctoringLevel: 'BASIC', maxTabSwitches: null, autoSubmitOnLimit: false, idleThresholdSec: 45, idleNudge: true, singleDevice: true, blockCopyPaste: true, requireFullscreen: true });
  await prisma.$disconnect();
});

test('tải lại ba lần trên một màn hình và cảnh báo nhẹ khi thu nhỏ cửa sổ', async ({ page }) => {
  await resetStudentAttempts(EXAM);
  await setPolicy({ requireFullscreen: false, proctoringLevel: 'BASIC', maxTabSwitches: null });
  await page.addInitScript(() => {
    Object.defineProperty(screen, 'isExtended', { configurable: true, value: false });
    Object.defineProperty(screen, 'availWidth', { configurable: true, value: 1080 });
    Object.defineProperty(navigator, 'webdriver', { configurable: true, value: false });
  });
  await login(page, 'student@examai.local');
  await openStudentExam(page, EXAM);
  for (let index = 0; index < 3; index++) {
    await page.reload();
    await expect(page.locator('.question-stage')).toBeVisible();
    await expect.poll(async () => (await latestAttempt()).events.filter(({ type }) => type === 'PAGE_RELOAD').length).toBe(index + 1);
  }
  expect((await latestAttempt()).events.map(({ type }) => type)).not.toContain('MULTI_MONITOR');
  expect((await latestAttempt()).events.map(({ type }) => type)).not.toContain('CONCURRENT_CLIENT');
  await page.setViewportSize({ width: 570, height: 700 });
  await expect(page.locator('.proctor-warning')).toContainText('Cửa sổ bài thi đang nhỏ');
  await expect(page.locator('.question-stage')).toBeVisible();
  await waitForEvents(['RESIZE_SMALL']);
  await page.evaluate(() => { Object.defineProperty(window, 'outerWidth', { configurable: true, value: innerWidth + 300 }); });
  await expect(page.locator('.proctor-warning')).toContainText('Nếu đang mở công cụ phát triển', { timeout: 12_000 });
  await waitForEvents(['DEVTOOLS_OPEN']);
});

test('student: rules, live warnings, idle-then-answer and server-side auto-submit on leave limit', async ({ page }) => {
  await resetStudentAttempts(EXAM);
  await setPolicy({ requireFullscreen: false, proctoringLevel: 'STRICT', maxTabSwitches: 2, autoSubmitOnLimit: true, idleThresholdSec: 15, idleNudge: true, blockCopyPaste: true, singleDevice: true });
  await page.clock.install();
  await login(page, 'student@examai.local');
  await page.locator('.student-exam-card').filter({ hasText: EXAM }).getByRole('button', { name: 'Xem thông tin' }).click();
  await expect(page.getByText('Kỳ thi có giám sát chống gian lận.')).toBeVisible();
  await expect(page.getByText(/tối đa 2 lần, vượt quá bài sẽ bị thu tự động/)).toBeVisible();
  await page.getByRole('checkbox', { name: /Tôi đã đọc hướng dẫn/ }).check();
  await page.getByRole('button', { name: 'Bắt đầu làm bài' }).click();
  await expect(page.locator('.question-stage')).toBeVisible();
  await expect(page.locator('.proctor-badge')).toContainText('Rời bài 0/2');
  await expect(page.locator('.exam-watermark')).toBeAttached();
  expect(await page.evaluate(() => document.hasFocus())).toBe(true);

  // A2: không thao tác > 10 giây đọc đề + 15 giây ngưỡng, rồi chọn đáp án ngay => INPUT_IDLE + IDLE_THEN_ANSWER.
  await page.clock.runFor(30_000);
  await page.mouse.move(200, 300);
  await page.locator('.answer-option').first().click();
  // B: sao chép bị chặn và ghi nhận; C: phím mở DevTools bị chặn.
  const prevented = await page.evaluate(() => {
    const event = new Event('copy', { bubbles: true, cancelable: true });
    document.querySelector('.question-stage h2')!.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(prevented).toBe(true);
  await expect(page.locator('.proctor-warning')).toContainText('Không được sao chép');
  await page.keyboard.press('F12');
  await page.clock.runFor(4_000);
  await waitForEvents(['CONSENT_ACCEPTED', 'CLIENT_FINGERPRINT', 'INPUT_IDLE', 'IDLE_THEN_ANSWER', 'COPY', 'DEVTOOLS_KEY']);

  // A: rời tab hai lần — vẫn trong giới hạn, có cảnh báo và bộ đếm.
  for (let index = 0; index < 2; index++) {
    await setVisibility(page, 'hidden');
    // Đồng hồ giả không chờ I/O: xác nhận máy chủ đã ghi lần rời này trước khi phát lần kế tiếp.
    await expect.poll(async () => (await latestAttempt()).leaveCount).toBe(index + 1);
    await page.clock.runFor(1_000);
    await setVisibility(page, 'visible');
    await page.clock.runFor(4_000);
    await expect(page.locator('.proctor-badge')).toContainText(`Rời bài ${index + 1}/2`);
  }
  await expect(page.locator('.proctor-badge')).toContainText('Rời bài 2/2');
  await expect(page.locator('.proctor-warning')).toContainText('vượt giới hạn bài sẽ bị thu tự động');
  // Lần thứ ba: máy chủ tự thu bài.
  await setVisibility(page, 'hidden');
  await page.clock.runFor(1_000);
  await setVisibility(page, 'visible');
  await page.clock.runFor(4_000);
  await expect(page.getByText('Bài thi đã được tự động nộp.')).toBeVisible({ timeout: 15_000 });
  const attempt = await latestAttempt();
  expect(attempt.status).toBe('AUTO_SUBMITTED');
  expect(attempt.leaveCount).toBe(3);
  await waitForEvents(['TAB_HIDDEN', 'TAB_VISIBLE', 'LEAVE_LIMIT_EXCEEDED', 'AUTO_SUBMIT_LIMIT']);
  const copy = attempt.events.find((e) => e.type === 'COPY')!;
  expect(copy.severity).toBe('HIGH');
});

test.describe('fullscreen', () => {
  // Màn hình lớn hơn khung trình duyệt để cửa sổ thường không bị coi là toàn màn hình kiểu F11
  // (tùy chọn `screen` của Playwright không áp dụng với cấu hình này nên ghi đè trực tiếp).
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(screen, 'width', { get: () => 1920 });
      Object.defineProperty(screen, 'height', { get: () => 1080 });
    });
  });

  test('student: exam enters fullscreen on start, is hidden after leaving it, and time outside is recorded', async ({ page }) => {
    await resetStudentAttempts(EXAM);
    await setPolicy({ proctoringLevel: 'BASIC', requireFullscreen: true, maxTabSwitches: null, autoSubmitOnLimit: false });
    await login(page, 'student@examai.local');
    await page.locator('.student-exam-card').filter({ hasText: EXAM }).getByRole('button', { name: 'Xem thông tin' }).click();
    await expect(page.getByText(/Bắt buộc làm bài ở chế độ toàn màn hình/)).toBeVisible();
    await page.getByRole('checkbox', { name: /Tôi đã đọc hướng dẫn/ }).check();
    const startResponse = page.waitForResponse((response) => /\/exams\/[^/]+\/attempts$/u.test(new URL(response.url()).pathname) && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Bắt đầu làm bài' }).click();
    const start = await startResponse;
    expect(await start.json()).not.toHaveProperty('questions');
    await expect(page.locator('.question-stage')).toBeVisible();
    expect(await page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await expect(page.locator('.proctor-overlay')).toHaveCount(0);

    // Thoát toàn màn hình (Esc hoặc chuyển sang ứng dụng khác): đề bị che hoàn toàn.
    await page.evaluate(() => document.exitFullscreen());
    await expect(page.getByText('Kỳ thi yêu cầu chế độ toàn màn hình')).toBeVisible();
    await expect(page.locator('.attempt-layout')).toHaveCount(0);
    const attemptPath = new URL(page.url()).pathname.replace('/student/', '/api/v1/');
    const metadata = await page.request.get(attemptPath);
    expect(await metadata.json()).toMatchObject({ question_count: expect.any(Number), answer_state: expect.any(Array) });
    expect(await metadata.json()).not.toHaveProperty('questions');
    expect(metadata.headers()['cache-control']).toBe('no-store');
    await page.waitForTimeout(1_200);
    await page.getByRole('button', { name: 'Bật toàn màn hình' }).click();
    await expect(page.locator('.proctor-overlay')).toHaveCount(0);
    await expect(page.locator('.question-stage')).toBeVisible();
    await waitForEvents(['FULLSCREEN_EXIT', 'FULLSCREEN_ENTER', 'QUESTIONS_DELIVERED']);
    const enter = (await latestAttempt()).events.find((e) => e.type === 'FULLSCREEN_ENTER')!;
    expect((enter.metadata as { outMs: number }).outMs).toBeGreaterThanOrEqual(1_000);

    // Tải lại trang (mất toàn màn hình): đề bị che ngay từ đầu.
    await page.reload();
    await expect(page.getByText('Kỳ thi yêu cầu chế độ toàn màn hình')).toBeVisible();
    await expect(page.locator('.attempt-layout')).toHaveCount(0);

    // Nộp xong thì tự thoát toàn màn hình.
    await page.getByRole('button', { name: 'Bật toàn màn hình' }).click();
    await expect(page.locator('.question-stage')).toBeVisible();
    expect(await page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true);
    await page.locator('.navigator').getByRole('button', { name: 'Nộp bài' }).click();
    await page.getByRole('button', { name: 'Xác nhận nộp bài' }).click();
    await expect(page.getByText('Bài làm đã được ghi nhận.')).toBeVisible();
    await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(false);
  });
});

test('student: opening the attempt in a second tab locks the first one', async ({ page, context }) => {
  await resetStudentAttempts(EXAM);
  await setPolicy({ proctoringLevel: 'BASIC', maxTabSwitches: null, autoSubmitOnLimit: false, singleDevice: true, requireFullscreen: false });
  await login(page, 'student@examai.local');
  await openStudentExam(page, EXAM);
  const url = page.url();
  const second = await context.newPage();
  await second.goto(url);
  await expect(second.locator('.question-stage')).toBeVisible();
  await expect(second.locator('.proctor-overlay')).toHaveCount(0);
  // Tab đầu nhận trạng thái bị thay thế khi quay lại.
  await setVisibility(page, 'hidden');
  await setVisibility(page, 'visible');
  await expect(page.getByText('Bài thi đang mở ở tab khác')).toBeVisible({ timeout: 10_000 });
  await waitForEvents(['CONCURRENT_CLIENT']); // tab mới có sessionStorage riêng nên không phải PAGE_RELOAD; máy chủ ghi mở song song
  // Tab thứ hai trả lời câu 1 trong lúc giữ quyền.
  const saved = second.waitForResponse((response) => response.url().includes('/answers/') && response.ok());
  await second.locator('.answer-option').nth(1).click();
  await saved;
  // Mở lại bài bằng chính trình duyệt này: tải đáp án mới nhất rồi lưu tiếp với revision đúng.
  await second.close();
  await page.reload();
  await expect(page.locator('.proctor-overlay')).toHaveCount(0);
  await expect(page.locator('.answer-option').nth(1)).toHaveClass(/selected/);
  const resaved = page.waitForResponse((response) => response.url().includes('/answers/') && response.ok());
  await page.locator('.answer-option').nth(0).click();
  await resaved;
  await expect(page.getByText('Còn đáp án chưa lưu.')).toHaveCount(0);
});

test('lecturer: integrity report, timeline and review', async ({ page }) => {
  const exam = await prisma.exam.findFirstOrThrow({ where: { title: EXAM } });
  // Bài của test trước còn đang làm; thêm vài sự kiện mức cao để có cờ rõ ràng.
  const attempt = await latestAttempt();
  const now = new Date();
  await prisma.proctoringEvent.createMany({ data: ['COPY', 'DEVTOOLS_KEY', 'LONG_AWAY'].map((type, index) => ({ attemptId: attempt.id, clientEventId: `e2e-${type}-${now.getTime()}-${index}`, type, clientTime: now, receivedAt: now, severity: 'HIGH', metadata: type === 'LONG_AWAY' ? { awayMs: 40_000 } : undefined })) });
  await login(page, 'lecturer@examai.local');
  await page.goto(`/lecturer/exams/${exam.id}`);
  const panel = page.locator('.integrity-panel');
  await expect(panel).toBeVisible();
  await expect(panel.locator('.integrity-summary')).toContainText('Bài làm');
  const row = panel.locator('tr.clickable').first();
  await expect(row).toContainText('Sao chép nội dung');
  await expect(row.locator('.risk-pill').first()).toHaveClass(/HIGH|MEDIUM/);
  await row.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Nhật ký giám sát');
  await expect(dialog.locator('.timeline-list li').first()).toBeVisible();
  await dialog.getByRole('textbox').fill('E2E: sao chép đề và mở DevTools');
  await dialog.getByRole('button', { name: 'Xác nhận vi phạm' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(panel.locator('tr.clickable').first()).toContainText('Xác nhận vi phạm');
  expect((await prisma.attempt.findUniqueOrThrow({ where: { id: attempt.id } })).reviewStatus).toBe('CONFIRMED');
  expect(await prisma.auditLog.count({ where: { entityId: attempt.id, action: 'Xác nhận vi phạm quy chế thi' } })).toBeGreaterThan(0);

  // Cấu hình giám sát: lưu được và từ chối dải IP sai.
  await panel.getByRole('tab', { name: 'Cấu hình giám sát' }).click();
  await panel.getByLabel(/Số lần rời bài tối đa/).fill('4');
  await panel.getByRole('button', { name: 'Lưu cấu hình giám sát' }).click();
  await expect(panel.getByText('Đã lưu cấu hình giám sát.')).toBeVisible();
  expect((await prisma.exam.findUniqueOrThrow({ where: { id: exam.id } })).maxTabSwitches).toBe(4);
});

test('student: a second browser is blocked and the original cookie survives a new login', async ({ browser, baseURL }) => {
  await resetStudentAttempts(EXAM);
  await setPolicy({ proctoringLevel: 'OFF', requireFullscreen: false });
  const original = await browser.newContext({ baseURL });
  const other = await browser.newContext({ baseURL });
  try {
    const page = await original.newPage();
    await login(page, 'student@examai.local');
    await openStudentExam(page, EXAM);
    const url = page.url();
    const saved = page.waitForResponse((response) => response.url().includes('/answers/') && response.ok());
    await page.locator('.answer-option').nth(1).click();
    await saved;
    const attempt = await latestAttempt();

    const stranger = await other.newPage();
    await login(stranger, 'student@examai.local');
    const remotePaper = await other.request.get(`/api/v1/attempts/${attempt.id}/questions`);
    expect(remotePaper.status()).toBe(409);
    expect(await remotePaper.json()).toMatchObject({ code: 'ATTEMPT_ON_OTHER_DEVICE' });
    const card = stranger.locator('.student-exam-card').filter({ hasText: EXAM });
    await expect(card.getByRole('button', { name: 'Tiếp tục làm bài' })).toHaveCount(0);
    await card.getByRole('button', { name: 'Xem thông tin thiết bị' }).click();
    await expect(stranger.getByRole('heading', { name: 'Bài thi đang được làm trên thiết bị khác' })).toBeVisible();
    await expect(stranger.getByText(/Giờ bắt đầu:/)).toBeVisible();
    await expect(stranger.locator('.question-stage')).toHaveCount(0);

    const state = await original.storageState();
    const device = state.cookies.find((cookie) => cookie.name === 'examai_device')!;
    expect(device).toMatchObject({ httpOnly: true, path: '/api', sameSite: 'Lax' });
    const csrf = state.cookies.find((cookie) => cookie.name === 'examai_csrf')!;
    const logout = await original.request.post('/api/v1/auth/logout', { headers: { 'x-csrf-token': csrf.value } });
    expect(logout.ok()).toBe(true);
    expect((await original.cookies()).find((cookie) => cookie.name === device.name)?.value).toBe(device.value);
    await original.close();
    const restarted = await browser.newContext({ baseURL, storageState: { cookies: [device], origins: [] } });
    try {
      const response = await restarted.request.post('/api/v1/auth/login', { data: { email: 'student@examai.local', password: 'Demo123!' } });
      expect(response.ok()).toBe(true);
      expect((await restarted.cookies()).find((cookie) => cookie.name === device.name)?.value).toBe(device.value);
      const resumed = await restarted.newPage();
      await resumed.goto(url);
      await expect(resumed.locator('.answer-option').nth(1)).toHaveClass(/selected/);
      const resaved = resumed.waitForResponse((entry) => entry.url().includes('/answers/') && entry.ok());
      await resumed.locator('.answer-option').nth(0).click();
      await resaved;
      expect((await latestAttempt()).deadlineAt).toEqual(attempt.deadlineAt);
    } finally { await restarted.close(); }
  } finally {
    await other.close();
    await original.close();
  }
});
