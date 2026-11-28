import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium, type Browser } from '@playwright/test';
import { build } from 'vite';
import path from 'node:path';

let browser: Browser;
let code: string;
beforeAll(async () => {
  const entry = 'virtual:ai-questions-test';
  const source = path.resolve('src/pages/lecturer/AiQuestions.tsx').replace(/\\/g, '/');
  const result = await build({
    configFile: false, logLevel: 'silent', esbuild: { jsx: 'automatic', jsxDev: false }, define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [{ name: 'ai-test-entry', resolveId: id => id === entry ? entry : undefined,
      load: id => id === entry ? `import React from 'react'; import { createRoot } from 'react-dom/client'; import { MemoryRouter } from 'react-router-dom'; import { AiQuestions } from ${JSON.stringify(source)}; const setError = () => {}; createRoot(document.getElementById('root')).render(React.createElement(MemoryRouter, null, React.createElement(AiQuestions, { setError })));` : undefined }],
    build: { write: false, minify: false, rollupOptions: { input: entry }, lib: { entry, name: 'aiUi', formats: ['iife'] } },
  });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!('output' in bundle)) throw new Error('Thiếu bundle kiểm thử');
  code = bundle.output.find(chunk => chunk.type === 'chunk')?.code ?? '';
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'chrome' : undefined) });
}, 30000);
afterAll(async () => { await browser?.close(); });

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
