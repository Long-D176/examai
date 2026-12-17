import { chooseSubject } from '../../../../../tests/subject-combobox';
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

type SubjectVerdict = { status: string; suggested: { id: string; name: string } | null; reason: string; isMock: boolean };
const subjectMismatch: SubjectVerdict = { status: 'MISMATCH', suggested: { id: 'b', name: 'Sinh học phân tử và di truyền ứng dụng trong công nghệ sinh học' }, reason: 'Tài liệu nói về di truyền.', isMock: true };
async function subjectPage(respond: (subject: string) => Promise<SubjectVerdict>, disabled = false, ready = true) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 650 } });
  const calls: string[] = [];
  let uploaded = 0;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
    let data: unknown = { items: [] };
    if (url.pathname.endsWith('/ai/config')) data = { disabled, isMock: true, requiresDocument: false };
    if (url.pathname.endsWith('/subjects')) data = { items: [{ id: 'a', name: 'Mạng' }, { id: 'b', name: subjectMismatch.suggested!.name }] };
    if (url.pathname.endsWith('/knowledge/documents')) data = { id: `doc${++uploaded}`, status: ready ? 'READY' : 'PENDING' };
    if (/\/knowledge\/documents\/doc/.test(url.pathname)) data = { status: 'PENDING' };
    if (url.pathname.endsWith('/ai/subject-check')) {
      const body = route.request().postDataJSON(); calls.push(`${body.documentId}:${body.subjectId}`);
      try { data = await respond(body.subjectId); } catch { return route.abort(); }
    }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.goto('http://ai-ui.test/');
  await addAppStyles(page);
  await page.addScriptTag({ content: code });
  await page.getByRole('button', { name: 'Môn học', exact: true }).waitFor();
  const upload = () => page.locator('input[type=file]').setInputFiles({ name: 'synthetic.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic fixture') });
  return { page, calls, upload };
}

it('subject mismatch switches only on click, caches pairs, returns focus and keeps generation in viewport', async () => {
  const { page, calls, upload } = await subjectPage(async subject => subject === 'a' ? subjectMismatch : { status: 'MATCH', suggested: null, reason: '', isMock: true });
  try {
    expect(await page.getByText('Chế độ sinh', { exact: true }).count()).toBe(0);
    expect(await page.locator('.subject-check[role=status]').count()).toBe(1);
    expect(await page.locator('.subject-check').evaluate(el => getComputedStyle(el).display)).not.toBe('none');
    expect(calls).toEqual([]);
    await upload();
    await page.getByRole('button', { name: 'Chuyển sang', exact: false }).waitFor();
    const select = page.getByRole('button', { name: 'Môn học', exact: true });
    expect(await select.textContent()).toBe('Mạng');
    expect(await page.locator('.ai-submit').isEnabled()).toBe(true);
    const box = (await page.locator('.ai-submit').boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(650);
    // Hai nút chọn phải bấm được ngay, không nằm khuất sau thanh nút sinh câu hay ngoài cột.
    for (const button of await page.locator('.subject-check-actions button').all()) {
      // Trả về vị trí thật khi bị che để log CI (Linux, phông chữ khác) chỉ ra nguyên nhân.
      await expect.poll(() => button.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.bottom - 3);
        if (el.contains(hit)) return 'bấm được';
        const box = (selector: string) => { const b = document.querySelector(selector)!.getBoundingClientRect(); return `${Math.round(b.top)}..${Math.round(b.bottom)}`; };
        const panel = document.querySelector('.ai-layout > .panel')!;
        return `bị che bởi ${hit?.tagName}.${hit?.className}; nút ${Math.round(r.top)}..${Math.round(r.bottom)}; cột ${box('.ai-layout > .panel')} cuộn ${panel.scrollTop}/${panel.scrollHeight - panel.clientHeight}; cảnh báo ${box('.subject-check-warning')}; thanh nút ${box('.ai-submit-bar')}; cửa sổ cuộn ${window.scrollY}`;
      }), { timeout: 3000 }).toBe('bấm được');
    }
    await page.getByRole('button', { name: 'Chuyển sang', exact: false }).click();
    await page.getByText('Tài liệu phù hợp với môn đã chọn.', { exact: false }).waitFor();
    expect(await select.textContent()).toBe(subjectMismatch.suggested!.name);
    expect(await select.evaluate(el => el === document.activeElement)).toBe(true);
    await chooseSubject(select, { id: 'a' });
    await page.getByRole('button', { name: 'Giữ môn đã chọn' }).click();
    expect(await page.locator('.subject-check-warning').count()).toBe(0);
    await chooseSubject(select, { id: 'b' }); await chooseSubject(select, { id: 'a' });
    expect(await page.locator('.subject-check-warning').count()).toBe(0);
    expect(calls).toEqual(['doc1:a', 'doc1:b']);
    await upload();
    await page.getByRole('button', { name: 'Giữ môn đã chọn' }).waitFor();
    expect(calls).toContain('doc2:a');
    await page.getByRole('button', { name: 'Bỏ tài liệu, tiếp tục không dùng nguồn', exact: true }).click();
    expect(await page.locator('.subject-check').innerText()).toBe('');
  } finally { await page.close(); }
});

it('subject warning supports no suggestion, mobile long buttons and both themes without overflow', async () => {
  let suggestion = true;
  const { page, upload } = await subjectPage(async () => ({ ...subjectMismatch, suggested: suggestion ? subjectMismatch.suggested : null }));
  try {
    await upload(); await page.locator('.subject-check-warning').waitFor();
    await page.setViewportSize({ width: 360, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => document.documentElement.setAttribute('data-theme', value), theme);
      const buttons = page.locator('.subject-check-actions button');
      for (const button of await buttons.all()) {
        const box = (await button.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(360);
        expect(await button.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await button.focus();
        expect(await button.evaluate(el => getComputedStyle(el).outlineStyle)).not.toBe('none');
      }
      expect(await page.locator('.subject-check-warning').evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
    }
    suggestion = false; await upload();
    await page.getByText('Không có môn nào bạn phụ trách khớp hơn. Hãy kiểm tra lại tài liệu.').waitFor();
    expect(await page.getByRole('button', { name: 'Chuyển sang', exact: false }).count()).toBe(0);
    expect(await page.locator('.ai-submit').isEnabled()).toBe(true);
    await page.getByRole('button', { name: 'Vẫn dùng môn này' }).click();
    expect(await page.locator('.subject-check-warning').count()).toBe(0);
  } finally { await page.close(); }
});

it.each(['UNKNOWN', 'error'])('subject %s stays quiet and is not cached', async mode => {
  const { page, calls, upload } = await subjectPage(async () => {
    if (mode === 'error') throw new Error('fake network error');
    return { status: 'UNKNOWN', suggested: null, reason: '', isMock: true };
  });
  try {
    await upload();
    await expect.poll(() => calls.length).toBe(1);
    await expect.poll(() => page.locator('.subject-check').innerText()).toBe('');
    await chooseSubject(page.getByRole('button', { name: 'Môn học', exact: true }), { id: 'b' });
    await expect.poll(() => calls.length).toBe(2);
    await expect.poll(() => page.locator('.subject-check').innerText()).toBe('');
    await chooseSubject(page.getByRole('button', { name: 'Môn học', exact: true }), { id: 'a' });
    await expect.poll(() => calls.length).toBe(3);
    await expect.poll(() => page.locator('.subject-check').innerText()).toBe('');
    expect(await page.evaluate(() => ((window as unknown as { errors?: string[] }).errors ?? []).filter(Boolean))).toEqual([]);
    expect(await page.locator('.ai-submit').isEnabled()).toBe(true);
  } finally { await page.close(); }
});

it('late subject response cannot replace the current selection or result', async () => {
  let release!: (result: SubjectVerdict) => void;
  const delayed = new Promise<SubjectVerdict>(resolve => { release = resolve; });
  const { page, calls, upload } = await subjectPage(async subject => subject === 'a' ? delayed : { status: 'MATCH', suggested: null, reason: '', isMock: true });
  try {
    await upload();
    await page.getByText('Đang đối chiếu tài liệu với môn đã chọn…').waitFor();
    expect(await page.locator('.ai-submit').isEnabled()).toBe(true);
    await chooseSubject(page.getByRole('button', { name: 'Môn học', exact: true }), { id: 'b' });
    await page.getByText('Tài liệu phù hợp với môn đã chọn.', { exact: false }).waitFor();
    const response = page.waitForResponse(r => r.url().endsWith('/ai/subject-check'));
    release(subjectMismatch); await response;
    expect(await page.getByRole('button', { name: 'Môn học', exact: true }).textContent()).toBe(subjectMismatch.suggested!.name);
    expect(await page.locator('.subject-check-warning').count()).toBe(0);
    await chooseSubject(page.getByRole('button', { name: 'Môn học', exact: true }), { id: 'a' });
    await page.locator('.subject-check-warning').waitFor();
    expect(calls).toEqual(['doc1:a', 'doc1:b']);
  } finally { release(subjectMismatch); await page.close(); }
});

it.each([[true, true], [false, false]])('does not check when disabled=%s or document ready=%s', async (disabled, ready) => {
  const { page, calls, upload } = await subjectPage(async () => subjectMismatch, disabled, ready);
  try {
    await upload();
    await page.getByText(`Trạng thái tài liệu: ${ready ? 'Sẵn sàng' : 'Chờ duyệt'}. Tài liệu phải sẵn sàng trước khi chọn làm nguồn.`).waitFor();
    await chooseSubject(page.getByRole('button', { name: 'Môn học', exact: true }), { id: 'b' });
    expect(calls).toEqual([]);
    expect(await page.locator('.subject-check').innerText()).toBe('');
  } finally { await page.close(); }
});

it('hiển thị cảnh báo theo phương án, ẩn trích dẫn cũ và tương thích với câu chưa có báo cáo', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const rows = ['KEY', 'ALTERNATIVE', 'UNCHECKED', 'NOT_CONFIRMED'].map((status, i) =>
    ({ status, quote: i ? null : 'Đây là trích đoạn kiểm thử.', similar: i === 1 ? 0 : null }));
  const candidates = [{ version: 1, attention: true, rows }, { version: 1, stale: true }, undefined]
    .map((questionReview, i) => ({ id: String(i), status: 'DRAFT', generationMeta: { questionReview },
      payload: { question: 'Câu kiểm thử ' + i, options: ['Một', 'Hai', 'Ba', 'Bốn'], answer: 0 } }));
  try {
    await page.route('**/*', async route => {
      const path = new URL(route.request().url()).pathname;
      if (!path.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' });
      const data = path.endsWith('/ai/jobs/job') ? { id: 'job', status: 'SUCCEEDED', isMock: false, candidates }
        : path.endsWith('/ai/config') ? { isMock: false, requiresDocument: true } : { items: [] };
      await route.fulfill({ json: data });
    });
    await page.goto('http://ai-ui.test/?job=job');
    await addAppStyles(page);
    await page.addScriptTag({ content: code });
    await page.locator('.ai-review summary').click({ timeout: 5000 });
    expect(await page.locator('.ai-review').count()).toBe(2);
    expect(await page.locator('.ai-review blockquote').innerText()).toBe('Đây là trích đoạn kiểm thử.');
    expect(await page.locator('details.ai-review').innerText()).toContain('Có thể tương đương với phương án A');
    expect(await page.locator('p.ai-review').innerText()).toContain('không còn áp dụng');
    expect(await page.locator('details.ai-review').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const first = page.locator('.candidate-card').first();
    const feedback = first.locator('.candidate-comment');
    await feedback.locator('summary').click();
    await feedback.getByRole('textbox').fill('Cần đối chiếu nguồn');
    await feedback.locator('summary').click();
    expect(await feedback.locator('summary').innerText()).toContain('Đã nhập phản hồi');
    await feedback.locator('summary').click();
    expect(await feedback.getByRole('textbox').inputValue()).toBe('Cần đối chiếu nguồn');
    expect(await first.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.setViewportSize({ width: 1600, height: 900 });
    const options = first.locator('.candidate-option');
    expect(await options.evaluateAll(els => els[0].getBoundingClientRect().top === els[1].getBoundingClientRect().top)).toBe(true);
  } finally { await page.close(); }
});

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
  await page.addStyleTag({ content: readFileSync('src/SubjectCombobox.css', 'utf8') });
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
    expect(await page.getByText('tai-lieu.docx', { exact: true }).count()).toBe(1);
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

