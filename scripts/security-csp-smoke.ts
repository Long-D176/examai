/** Chạy sau pnpm build: smoke CSP trên bundle thật, API giả có nhãn, không truy cập DB. */
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

async function main() {
  const output = path.resolve('output/security-hardening');
  await mkdir(output, { recursive: true });
  const nginx = await readFile('deploy/nginx.prod.conf', 'utf8');
  const csp = nginx.match(/add_header Content-Security-Policy "([^"]+)"/)![1];
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'chrome' : undefined) });
  const results: object[] = [];
  try {
    for (const [role, route] of [['LOGIN', '/'], ['TECHNICIAN', '/admin/users'], ['LECTURER', '/lecturer/questions/new'], ['STUDENT', '/student/exams']]) {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(() => {
        (window as unknown as { violations: string[] }).violations = [];
        document.addEventListener('securitypolicyviolation', (event) => (window as unknown as { violations: string[] }).violations.push(event.violatedDirective));
      });
      await page.route('https://exam.test/**', async (request) => {
        const url = new URL(request.request().url());
        if (url.pathname.startsWith('/api/')) {
          const data = url.pathname.endsWith('/auth/me') ? { user: { id: 'security-demo', displayName: 'Kiểm thử CSP · API giả', email: 'csp@example.invalid', role, canReviewQuestions: true } }
            : { items: [], count: 0, unreadCount: 0, nextCursor: null, summary: { total: 0, DRAFT: 0, PENDING: 0, APPROVED: 0, ARCHIVED: 0 }, pagination: { page: 1, pageSize: 25, total: 0, totalPages: 1 } };
          await request.fulfill({ status: role === 'LOGIN' ? 401 : 200, json: data });
          return;
        }
        const isAsset = url.pathname.startsWith('/assets/') || url.pathname === '/theme-init.js';
        const target = path.resolve('apps/web/dist', isAsset ? '.' + url.pathname : 'index.html');
        const types: Record<string, string> = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.woff': 'font/woff', '.woff2': 'font/woff2' };
        await request.fulfill({ body: await readFile(target), contentType: types[path.extname(target)] ?? 'application/octet-stream', headers: { 'content-security-policy': csp } });
      });
      await page.goto('https://exam.test' + route);
      await page.locator('h1').first().waitFor({ state: 'attached' });
      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        for (const width of [1280, 390]) {
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({ animations: 'disabled', path: path.join(output, `csp-${role.toLowerCase()}-${theme}-${width}.png`) });
        }
      }
      const violations = await page.evaluate(() => (window as unknown as { violations: string[] }).violations);
      results.push({ role, route, errors, violations, heading: await page.locator('h1').first().innerText() });
      await page.close();
      if (errors.length || violations.length) throw new Error('Smoke CSP có lỗi, xem csp-smoke.json');
    }
  } finally {
    await browser.close();
    await writeFile(path.join(output, 'csp-smoke.json'), JSON.stringify({ api: 'mock, không DB', results }, null, 2));
  }
  console.info('CSP smoke: 4 màn hình × 2 theme × 2 kích thước đạt, không có lỗi JS/CSP. API giả.');
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : 'Smoke CSP thất bại'); process.exitCode = 1; });
