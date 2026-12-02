/** Chạy sau pnpm build: smoke CSP trên bundle thật, API giả có nhãn, không truy cập DB. */
import { chromium, expect } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const styleDirectives = (policy: string) => policy.split(';').map((directive) => directive.trim()).filter((directive) => /^style-src(?:\s|-)/.test(directive));

async function main() {
  const output = path.resolve(process.env.CSP_SMOKE_OUTPUT ?? 'output/security-hardening');
  await mkdir(output, { recursive: true });
  const policies = await Promise.all(['deploy/nginx.prod.conf', 'apps/web/nginx.conf', 'apps/owner/nginx.conf'].map(async (file) => {
    const nginx = await readFile(file, 'utf8');
    const policy = nginx.match(/add_header Content-Security-Policy "([^"]+)"/)?.[1];
    if (!policy) throw new Error(`Thiếu CSP trong ${file}`);
    const styles = styleDirectives(policy);
    expect(styles.some((directive) => directive.startsWith('style-src '))).toBe(true);
    expect(styles.join(';')).not.toContain("'unsafe-inline'");
    return policy;
  }));
  const [productionPolicy, webPolicy, ownerPolicy] = policies;
  expect(styleDirectives(webPolicy)).toEqual(styleDirectives(productionPolicy));
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === 'win32' ? 'chrome' : undefined) });
  const results: object[] = [];
  try {
    const subject = { id: 'csp-subject', name: 'Môn kiểm thử CSP', code: 'CSP' };
    const attempt = {
      attempt_id: 'csp-attempt', exam_title: 'Kỳ thi kiểm thử CSP', status: 'IN_PROGRESS',
      server_time: new Date().toISOString(), deadline_at: new Date(Date.now() + 600_000).toISOString(),
      questions: [{
        attempt_question_id: 'csp-question', content: 'Câu hỏi kiểm thử CSP',
        content_html: '<p style="color: red"><strong>Câu hỏi kiểm thử CSP</strong></p>',
        options: ['Một', 'Hai', 'Ba', 'Bốn'].map((content, index) => ({ id: String(index), content })),
        selected_option_id: null, revision: 0, flagged: false,
      }],
    };
    for (const [screen, role, route, selector] of [
      ['login', 'LOGIN', '/', 'input[name=password]'],
      ['technician', 'TECHNICIAN', '/admin/users', '.admin-page-heading h2'],
      ['lecturer', 'LECTURER', '/lecturer/questions/new?subjectId=csp-subject', '.ProseMirror'],
      ['student', 'STUDENT', '/student/exams', '.page-intro h2'],
      ['attempt', 'STUDENT', '/student/attempts/csp-attempt', '.question-stage .attempt-rich-stem'],
      ['owner', 'OWNER', '/', 'main h1'],
    ]) {
      const owner = role === 'OWNER';
      const site = owner ? 'https://admin.exam.test' : 'https://exam.test';
      const csp = owner ? ownerPolicy : productionPolicy;
      const page = await browser.newPage();
      const errors: string[] = [];
      const scripts = new Set<string>();
      page.on('request', (request) => {
        if (request.resourceType() === 'script') scripts.add(new URL(request.url()).pathname);
      });
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (/refused to apply inline style|applying inline style|inline style.+content security policy/i.test(message.text())) errors.push(message.text());
      });
      await page.addInitScript(() => {
        (window as unknown as { violations: string[] }).violations = [];
        document.addEventListener('securitypolicyviolation', (event) => (window as unknown as { violations: string[] }).violations.push(event.violatedDirective));
      });
      await page.route(site + '/**', async (request) => {
        const url = new URL(request.request().url());
        if (url.pathname.startsWith('/api/')) {
          const empty = { items: [], count: 0, unreadCount: 0, nextCursor: null, summary: { total: 0, DRAFT: 0, PENDING: 0, APPROVED: 0, ARCHIVED: 0 }, pagination: { page: 1, pageSize: 25, total: 0, totalPages: 1 } };
          const data = url.pathname.endsWith('/auth/me') ? { user: { id: 'security-demo', displayName: 'Kiểm thử CSP · API giả', email: 'csp@example.invalid', role, canReviewQuestions: true } }
            : url.pathname.endsWith('/subjects') ? { items: [subject] }
            : url.pathname.endsWith('/lookups') ? { subjects: [], courseSections: [] }
            : url.pathname.endsWith('/attempts/csp-attempt') ? attempt
            : url.pathname.endsWith('/attempts/csp-attempt/state') ? attempt
            : empty;
          await request.fulfill({ status: role === 'LOGIN' ? 401 : 200, json: data });
          return;
        }
        const isAsset = url.pathname.startsWith('/assets/') || url.pathname === '/theme-init.js';
        const target = path.resolve(owner ? 'apps/owner/dist' : 'apps/web/dist', isAsset ? '.' + url.pathname : 'index.html');
        const types: Record<string, string> = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.woff': 'font/woff', '.woff2': 'font/woff2' };
        await request.fulfill({ body: await readFile(target), contentType: types[path.extname(target)] ?? 'application/octet-stream', headers: { 'content-security-policy': csp } });
      });
      await page.goto(site + route);
      await expect(page.locator(selector).first()).toBeVisible();
      if (screen === 'technician') await expect(page.locator(selector).first()).toHaveText('Quản lý tài khoản');
      if (screen === 'student') await expect(page.locator(selector).first()).toHaveText('Kỳ thi của tôi');
      if (screen === 'owner') await expect(page.locator(selector).first()).toHaveText('Tài khoản');
      if (screen === 'lecturer') {
        await expect(page.locator('.ProseMirror').first()).toHaveCSS('white-space', 'break-spaces');
      }
      if (screen === 'attempt') {
        await expect(page.locator('.attempt-rich-stem strong')).toHaveText('Câu hỏi kiểm thử CSP');
        await expect(page.locator('.attempt-rich-stem [style]')).toHaveCount(0);
      }
      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
        for (const width of [1280, 390]) {
          await page.setViewportSize({ width, height: 900 });
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({ animations: 'disabled', path: path.join(output, `csp-${screen}-${theme}-${width}.png`) });
        }
      }
      const violations = await page.evaluate(() => (window as unknown as { violations: string[] }).violations);
      if (['login', 'student', 'attempt'].includes(screen)) {
        expect([...scripts].filter((asset) => /\/(editor|rich-editor|Admin[^/]*|ExamDetail|Reports|Lecturer[^/]*|QuestionBank|QuestionComposer)-/.test(asset))).toEqual([]);
      }
      if (screen === 'login') expect([...scripts].some((asset) => /\/Shell-/.test(asset))).toBe(false);
      if (screen === 'lecturer') expect([...scripts].some((asset) => /\/editor-/.test(asset))).toBe(true);
      results.push({ screen, role, route, errors, violations });
      await page.close();
      if (errors.length || violations.length) throw new Error('Smoke CSP có lỗi, xem csp-smoke.json');
    }
  } finally {
    await browser.close();
    await writeFile(path.join(output, 'csp-smoke.json'), JSON.stringify({ api: 'mock, không DB', results }, null, 2));
  }
  console.info('CSP smoke: 6 màn hình × 2 giao diện sáng/tối × 2 kích thước đạt, không có lỗi JavaScript/CSP. API giả.');
}
main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : 'Smoke CSP thất bại'); process.exitCode = 1; });
