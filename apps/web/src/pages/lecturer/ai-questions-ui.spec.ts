import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium, type Browser } from '@playwright/test';
import { build } from 'vite';
import path from 'node:path';
import { readFileSync } from 'node:fs';

let browser: Browser;
let code: string;
beforeAll(async () => {
  const entry = 'virtual:ai-questions-test';
  const source = path.resolve('src/pages/lecturer/AiQuestions.tsx').replace(/\\/g, '/');
  const result = await build({
    configFile: false, logLevel: 'silent', esbuild: { jsx: 'automatic', jsxDev: false }, define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [{ name: 'ai-test-entry', resolveId: id => id === entry ? entry : undefined,
      load: id => id === entry ? `import React from 'react'; import { createRoot } from 'react-dom/client'; import { MemoryRouter } from 'react-router-dom'; import { AiQuestions } from ${JSON.stringify(source)}; const setError = (m) => { (window.errors ||= []).push(m); }; createRoot(document.getElementById('root')).render(React.createElement(MemoryRouter, null, React.createElement(AiQuestions, { setError })));` : undefined }],
    build: { write: false, minify: false, rollupOptions: { input: entry }, lib: { entry, name: 'aiUi', formats: ['iife'] } },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!('output' in bundle)) throw new Error('Thiếu bundle kiểm thử');
  code = bundle.output.find(chunk => chunk.type === 'chunk')?.code ?? '';
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'chrome' : undefined) });
}, 30000);
afterAll(async () => { await browser?.close(); });

it('sửa rich text giữ trường chưa đụng tới, giữ bản soạn khi lỗi và không tràn thanh công cụ', async () => {
  const page = await browser.newPage();
  const payload = { question: 'Câu hỏi  giữ  khoảng trắng\n    thụt dòng', options: ['Một  đáp án', 'Hai', 'Ba', 'Bốn'], answer: 0, explanation: 'Giải  thích\n    giữ nguyên', context: 'Nguồn riêng' };
  const bodies: Record<string, unknown>[] = [];
  let fail = true;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    let data: unknown = { items: [] };
    if (url.pathname.endsWith('/ai/config')) data = { provider: 'mock', isMock: true, requiresDocument: false };
    if (url.pathname.endsWith('/ai/jobs/job')) data = { id: 'job', status: 'SUCCEEDED', provider: 'mock', candidates: [{ id: 'candidate', status: 'DRAFT', payload }] };
    if (route.request().method() === 'PATCH') {
      bodies.push(route.request().postDataJSON());
      if (fail) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'Lỗi lưu thử nghiệm' }) });
      Object.assign(payload, bodies.at(-1));
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
  });
  try {
    await page.goto('http://ai-ui.test/?job=job');
    await page.addStyleTag({ content: readFileSync('src/styles.css', 'utf8') + readFileSync('src/question-composer.css', 'utf8') });
    await page.addScriptTag({ content: code });
    await page.getByRole('button', { name: 'Chỉnh sửa' }).click();
    const stem = page.getByRole('textbox', { name: 'Nội dung', exact: true });
    await stem.fill('Đề đã sửa');
    await stem.press('ControlOrMeta+a');
    await page.getByRole('toolbar', { name: 'Định dạng: Nội dung', exact: true }).getByRole('button', { name: 'In đậm (Ctrl+B)', exact: true }).click();
    await page.getByRole('button', { name: 'Lưu câu AI' }).click();
    await expect.poll(() => bodies.length).toBe(1);
    expect(bodies[0]).toMatchObject({ questionHtml: '<p><strong>Đề đã sửa</strong></p>', options: payload.options, explanation: payload.explanation });
    expect(bodies[0]).not.toHaveProperty('context');
    expect(await stem.innerHTML()).toContain('<strong>');
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const theme of ['light', 'dark']) {
        await page.evaluate(theme => document.documentElement.setAttribute('data-theme', theme), theme);
        await page.getByRole('textbox', { name: 'Phương án D', exact: true }).focus();
        const toolbar = page.getByRole('toolbar', { name: 'Định dạng: Phương án D', exact: true });
        const box = await toolbar.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
    }
    fail = false;
    await page.getByRole('button', { name: 'Lưu câu AI' }).click();
    await expect.poll(() => page.locator('.candidate-question strong').count()).toBe(1);
    expect(bodies[1]).toEqual(bodies[0]);
  } finally { await page.close(); }
});

it.each(['FAILED', 'SUCCEEDED'])('hiện quota ngày ở job %s, kể cả kết quả một phần', async status => {
  const page = await browser.newPage();
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    let data: unknown = { items: [] };
    if (url.pathname.endsWith('/ai/config')) data = { provider: 'fake', isMock: false, requiresDocument: false };
    if (url.pathname.endsWith('/ai/jobs/job')) data = { id: 'job', status, provider: 'fake', errorCode: status === 'FAILED' ? 'PROVIDER_QUOTA_EXHAUSTED' : 'PARTIAL_RESULT', stats: { quotaExhausted: true, retryAfterSeconds: 49945, valid: 1, requested: 5 }, candidates: [] };
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
  });
  try {
    await page.goto('http://ai-ui.test/?job=job');
    await page.addScriptTag({ content: code });
    await page.getByText(/Đã hết hạn mức AI miễn phí trong ngày\. Có thể thử lại sau khoảng 14 giờ\./).waitFor({ timeout: 1500 });
  } finally { await page.close(); }
});

it('poll RUNNING hiển thị câu đã lưu và tiến độ, không cần chờ job hoàn tất', async () => {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let polls = 0;
  // Chặn toàn bộ request bằng fixture; không mở API/server ngoài hay DB.
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    let data: unknown = { items: [] };
    if (url.pathname.endsWith('/ai/config')) data = { provider: 'fake', isMock: false, requiresDocument: false };
    if (url.pathname.endsWith('/subjects')) data = { items: [{ id: 'subject', name: 'Môn thử' }] };
    if (url.pathname.endsWith('/ai/jobs/job')) {
      polls++;
      data = { id: 'job', status: 'RUNNING', provider: 'fake', stats: { progress: { done: 1, failed: 0, total: 5 } }, candidates: [{ id: 'candidate', status: 'DRAFT', payload: { question: 'Câu đã lưu đang chờ duyệt', options: ['Một', 'Hai', 'Ba', 'Bốn'], answer: 0 } }] };
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
  });
  try {
    await page.goto('http://ai-ui.test/?job=job');
    await page.addScriptTag({ content: code });
    await page.getByText('Câu đã lưu đang chờ duyệt', { exact: true }).waitFor({ timeout: 1500 });
    expect(await page.getByText(/Đã xong 1\/5 câu/).count()).toBe(1);
    await page.waitForResponse(response => response.url().endsWith('/ai/jobs/job'));
    expect(polls).toBeGreaterThanOrEqual(2);
    expect(errors).toEqual([]);
    expect(await page.getByText('Câu đã lưu đang chờ duyệt', { exact: true }).count()).toBe(1);
  } finally { await page.close(); }
});

it('rời trang rồi quay lại (không còn ?job=) vẫn mở đúng tác vụ đang chạy; mã không xem được thì bỏ', async () => {
  const page = await browser.newPage();
  let status = 200;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    let data: unknown = { items: [] };
    if (url.pathname.endsWith('/ai/config')) data = { provider: 'fake', isMock: false, requiresDocument: false };
    if (url.pathname.endsWith('/ai/jobs/job')) {
      if (status !== 200) return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ message: 'Không tìm thấy AI job' }) });
      data = { id: 'job', status: 'RUNNING', provider: 'fake', stats: { progress: { done: 2, failed: 0, total: 5 } }, candidates: [] };
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
  });
  const remembered = () => page.evaluate(() => sessionStorage.getItem('examai.ai.lastJob'));
  try {
    await page.goto('http://ai-ui.test/?job=job');
    await page.addScriptTag({ content: code });
    await page.getByText(/Đã xong 2\/5 câu/).waitFor({ timeout: 1500 });
    // Mở lại như khi bấm menu: địa chỉ không còn mã tác vụ.
    await page.goto('http://ai-ui.test/ai');
    await page.addScriptTag({ content: code });
    await page.getByText(/Đã xong 2\/5 câu/).waitFor({ timeout: 1500 });
    status = 404;
    await page.goto('http://ai-ui.test/ai');
    const response = page.waitForResponse(r => r.url().endsWith('/ai/jobs/job'));
    await page.addScriptTag({ content: code });
    await response;
    await expect.poll(remembered).toBeNull();
  } finally { await page.close(); }
});

/** Nạp đúng CSS thật theo thứ tự main.tsx để đo bố cục. */
async function addAppStyles(page: Awaited<ReturnType<Browser['newPage']>>) {
  for (const line of readFileSync('src/main.tsx', 'utf8').split('\n')) {
    const match = /^import '\.\/(.+\.css)';/.exec(line.trim());
    if (match) await page.addStyleTag({ content: readFileSync(`src/${match[1]}`, 'utf8').replace(/@import[^;]+;/g, '') });
  }
  await page.addStyleTag({ content: readFileSync('src/pages/lecturer/ai-questions.css', 'utf8') });
}

it('sinh tiếp được: nút luôn thấy ở cửa sổ thấp, Tạo lượt mới giữ tài liệu, đang chạy thì khoá; không lộ model', async () => {
  const page = await browser.newPage({ viewport: { width: 1366, height: 650 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let posts = 0;
  let finished = false;
  const asked: string[] = [];
  page.on('dialog', dialog => { asked.push(dialog.message()); void (asked.length === 1 ? dialog.dismiss() : dialog.accept()); });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    let data: unknown = { items: [] };
    if (url.pathname.endsWith('/ai/config')) data = { isMock: false, requiresDocument: true };
    if (url.pathname.endsWith('/subjects')) data = { items: [{ id: 'subject', name: 'Môn thử' }] };
    if (url.pathname.endsWith('/knowledge/documents')) data = { id: 'doc', status: 'READY' };
    if (url.pathname.endsWith('/ai/jobs')) { posts++; finished = false; data = { id: `job${posts}`, status: 'PENDING', isMock: false, createdAt: new Date().toISOString() }; }
    if (/\/ai\/jobs\/job\d$/.test(url.pathname)) {
      const candidates = Array.from({ length: finished ? 5 : 2 }, (_, i) => ({ id: `c${i}`, status: 'DRAFT', payload: { question: `Câu số ${i}`, options: ['a', 'b', 'c', 'd'], answer: 0, explanation: 'vì', context: 'x' } }));
      data = { id: url.pathname.split('/').pop(), status: finished ? 'SUCCEEDED' : 'RUNNING', isMock: false, createdAt: new Date().toISOString(), requestedCount: 5, stats: finished ? {} : { progress: { done: 2, failed: 0, total: 5 } }, candidates };
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
  });
  try {
    await page.goto('http://ai-ui.test/ai');
    await addAppStyles(page);
    await page.addScriptTag({ content: code });
    await page.locator('input[type=file]').setInputFiles({ name: 'tai-lieu.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
    const submit = page.locator('.ai-submit');
    await submit.click();
    // Đang chạy: hoạt ảnh với tiến độ thật, nút sinh bị khoá, chưa có nút tạo lượt mới.
    await page.getByRole('progressbar', { name: 'Tiến độ sinh câu' }).waitFor({ timeout: 6000 });
    await expect.poll(() => page.locator('.ai-bar .is-done').count(), { timeout: 6000 }).toBe(2);
    expect(await page.locator('.ai-bar span').count()).toBe(5);
    expect(await submit.isDisabled()).toBe(true);
    expect((await submit.innerText()).trim()).toBe('Đang tạo…');
    expect(await page.getByRole('button', { name: 'Tạo lượt mới' }).count()).toBe(0);
    finished = true;
    await page.getByText('Câu số 4', { exact: true }).waitFor({ timeout: 6000 });
    expect(await page.locator('.ai-loading').count()).toBe(0);
    // Lỗi gốc: cửa sổ thấp + danh sách dài thì nút nằm dưới mép màn hình.
    for (const y of [0, 600]) {
      await page.evaluate(top => window.scrollTo(0, top), y);
      const box = (await submit.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(650);
    }
    expect(await page.locator('body').innerText()).not.toMatch(/openai|gemini|compatible|model/i);
    // Còn câu nháp: hỏi lại; từ chối thì giữ nguyên danh sách.
    const restart = page.getByRole('button', { name: 'Tạo lượt mới' }).first();
    await restart.click();
    expect(asked[0]).toContain('Còn 5 câu chưa đưa vào ngân hàng');
    expect(await page.locator('.candidate-card').count()).toBe(5);
    await restart.click();
    await page.getByText('Chưa có tác vụ AI').waitFor({ timeout: 3000 });
    expect(await page.evaluate(() => [location.search, sessionStorage.getItem('examai.ai.lastJob')])).toEqual(['', null]);
    expect(await page.getByText('tai-lieu.docx - READY').count()).toBe(1);
    await submit.click();
    await expect.poll(() => posts).toBe(2);
    expect(errors).toEqual([]);
  } finally { await page.close(); }
}, 40000);

it('job mock vẫn ghi nhãn DEMO; lỗi không nhắc tới model', async () => {
  const page = await browser.newPage();
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    let data: unknown = { items: [] };
    if (url.pathname.endsWith('/ai/config')) data = { isMock: true, requiresDocument: false };
    if (url.pathname.endsWith('/ai/jobs/job')) data = { id: 'job', status: 'FAILED', isMock: true, errorCode: 'PROVIDER_TIMEOUT', stats: {}, candidates: [] };
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
  });
  try {
    await page.goto('http://ai-ui.test/?job=job');
    await page.addScriptTag({ content: code });
    await page.getByText('AI không phản hồi kịp thời gian chờ. Hãy thử lại. Mã hỗ trợ: PROVIDER_TIMEOUT').waitFor({ timeout: 3000 });
    expect(await page.locator('.section-heading').innerText()).toContain('DEMO · MOCK');
    expect(await page.getByRole('button', { name: 'Tạo lượt mới' }).count()).toBe(1);
  } finally { await page.close(); }
});

it('mất kết nối chớp nhoáng không báo; mất lâu mới báo và tự tắt khi có lại; nút không bị cắt khi có dải thông báo', async () => {
  const page = await browser.newPage({ viewport: { width: 1366, height: 650 } });
  let failing = 0;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: '<div id="banner"></div><div id="root"></div>' });
    let data: unknown = { items: [] };
    if (url.pathname.endsWith('/ai/config')) data = { isMock: false, requiresDocument: false };
    if (url.pathname.endsWith('/ai/jobs/job')) {
      if (failing > 0) { failing--; return route.abort(); }
      data = { id: 'job', status: 'RUNNING', isMock: false, createdAt: new Date().toISOString(), requestedCount: 5, stats: {}, candidates: [] };
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
  });
  const errors = () => page.evaluate(() => (window as unknown as { errors: string[] }).errors);
  try {
    await page.goto('http://ai-ui.test/?job=job');
    await addAppStyles(page);
    await page.addScriptTag({ content: code });
    await page.evaluate(() => { (window as unknown as { errors: string[] }).errors ||= []; });
    await page.locator('.ai-loading').waitFor({ timeout: 3000 });
    // Một lần hỏng: im lặng.
    failing = 1;
    await page.waitForResponse(r => r.url().endsWith('/ai/jobs/job'), { timeout: 12000 });
    expect((await errors()).filter(Boolean)).toEqual([]);
    // Ba lần liên tiếp: báo, rồi tự xoá khi kết nối lại.
    failing = 3;
    await expect.poll(async () => (await errors()).some(m => m.startsWith('Không thể cập nhật trạng thái AI')), { timeout: 20000 }).toBe(true);
    await expect.poll(async () => (await errors()).at(-1), { timeout: 20000 }).toBe('');
    // Dải thông báo chèn phía trên đẩy cột xuống: nút vẫn nằm trọn trong cửa sổ.
    await page.evaluate(() => { const b = document.getElementById('banner')!; b.style.height = '150px'; });
    await expect.poll(async () => { const box = (await page.locator('.ai-submit').boundingBox())!; return box.y + box.height; }, { timeout: 3000 }).toBeLessThanOrEqual(650);
  } finally { await page.close(); }
}, 60000);

