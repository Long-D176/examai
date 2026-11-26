import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from '@playwright/test';
import { build } from 'vite';
import path from 'node:path';
let browser: Browser;
let page: Page;
// DOMPurify cần DOM thật; dùng Playwright sẵn có, không mock sanitizer hay thêm dependency.
beforeAll(async () => {
  const result = await build({ configFile: false, logLevel: 'silent', define: { 'process.env.NODE_ENV': JSON.stringify('production') }, build: { write: false, minify: false, lib: { entry: path.resolve('src/rich-text.tsx'), name: 'richSecurity', formats: ['iife'] } } });
  const bundle = Array.isArray(result) ? result[0] : result;
  if (!('output' in bundle)) throw new Error('Thiếu bundle test');
  const code = bundle.output.find((chunk) => chunk.type === 'chunk')?.code;
  if (!code) throw new Error('Thiếu mã sanitizer');
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'chrome' : undefined) });
  page = await browser.newPage();
  await page.addScriptTag({ content: code });
}, 30000);
afterAll(async () => { await browser?.close();  });
it.each(['<img src=x onerror=alert(1)>', '<a href="javascript:alert(1)">x</a>', '<svg onload=alert(1)>x</svg>', '<p style="background:url(javascript:alert(1))">x</p>', '<iframe src=x>x</iframe>', '<math href="javascript:x">x</math>'])('lọc XSS %s', async (payload) => {
  const clean = await page.evaluate((html) => (globalThis as unknown as { richSecurity: { sanitizeRich(value: string): string } }).richSecurity.sanitizeRich(html), payload);
  expect(clean).not.toMatch(/onerror|onload|javascript:|style=|<img|<svg|<iframe|<math|href=/i);
});
