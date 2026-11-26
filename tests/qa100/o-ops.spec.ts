import { test, expect, type Page } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { login } from './helpers';
import { database } from './safety';
import { createStoryExam } from './story';

const root = process.cwd();

test('O01 tải 100 thí sinh × 40 câu: save p95 < 1 s, submit p95 < 2 s, lỗi < 1%', async () => {
  test.setTimeout(8 * 60_000);
  const run = spawnSync(process.execPath, [path.join(root, 'node_modules/tsx/dist/cli.mjs'), 'scripts/load-attempts.ts'], {
    cwd: root, encoding: 'utf8', timeout: 7 * 60_000, windowsHide: true,
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', DATABASE_URL: database, API_ORIGIN: 'http://127.0.0.1:3007', LOAD_STUDENTS: '100', LOAD_QUESTIONS: '40', LOAD_DURATION_S: '60', LOAD_SAVE_INTERVAL_MS: '2000' },
  });
  const output = `${run.stdout}\n${run.stderr}`;
  mkdirSync('docs/qa100/evidence', { recursive: true });
  writeFileSync('docs/qa100/evidence/o01-load.txt', output.replace(/LoadTest\d+!/g, '[redacted]'));
  expect(output).toContain('Fixture: 100 sinh viên, 40 câu');
  const verdict = /\b(PASS|FAIL)\b \{ failRate: ([\d.]+), saveP95: (\d+), submitP95: (\d+), submitted: '(\d+)\/(\d+)' \}/.exec(output);
  expect(verdict, output.slice(-1500)).not.toBeNull();
  const [, result, failRate, saveP95, submitP95, submitted, total] = verdict!;
  expect(Number(failRate)).toBeLessThan(1);
  expect(Number(saveP95)).toBeLessThan(1000);
  expect(Number(submitP95)).toBeLessThan(2000);
  expect(submitted).toBe(total);
  expect(result).toBe('PASS');
  expect(run.status).toBe(0);
});

test('O02 backup/restore DB _test khớp số dòng và quan hệ bài thi/điểm, script dừng ngay khi lỗi', async ({ request }) => {
  test.setTimeout(5 * 60_000);
  // Make sure the source has finished attempts with scores to compare.
  const exam = await createStoryExam(request, 'QA100 O02 dữ liệu sao lưu');
  void exam;
  const out = 'backups/qa100-o02';
  const ps = (args: string[]) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ...args], { cwd: root, encoding: 'utf8', timeout: 4 * 60_000, windowsHide: true });
  const dbName = new URL(database).pathname.slice(1);
  try {
    const backup = ps(['scripts/backup.ps1', '-Database', dbName, '-Output', `${out}/qa100.dump`, '-SkipUploads']);
    expect(backup.status, backup.stderr + backup.stdout).toBe(0);
    expect(existsSync(`${out}/qa100.dump`)).toBe(true);
    expect(existsSync(`${out}/qa100.dump.sha256`)).toBe(true);
    const restore = ps(['scripts/restore-test.ps1', '-BackupFile', `${out}/qa100.dump`, '-Database', 'examai_qa100_restore_test', '-SourceDatabase', dbName]);
    expect(restore.status, restore.stderr + restore.stdout).toBe(0);
    expect(restore.stdout).toContain('Restore verified in temporary database: examai_qa100_restore_test');
    expect(restore.stdout).toMatch(/Attempt\s+\d+/);
    // Fail fast: a corrupt dump and a wrong checksum stop with a non-zero exit; a missing database leaves no backup behind.
    writeFileSync(`${out}/hong.dump`, 'không phải dump');
    const corrupt = ps(['scripts/restore-test.ps1', '-BackupFile', `${out}/hong.dump`, '-Database', 'examai_qa100_restore_test']);
    expect(corrupt.status).not.toBe(0);
    writeFileSync(`${out}/qa100.dump.sha256`, '0000  qa100.dump');
    const tampered = ps(['scripts/restore-test.ps1', '-BackupFile', `${out}/qa100.dump`, '-Database', 'examai_qa100_restore_test']);
    expect(tampered.status).not.toBe(0);
    expect(tampered.stderr + tampered.stdout).toContain('SHA256');
    const missing = ps(['scripts/backup.ps1', '-Database', 'examai_khong_ton_tai_test', '-Output', `${out}/missing.dump`, '-SkipUploads']);
    expect(missing.status).not.toBe(0);
    expect(existsSync(`${out}/missing.dump`)).toBe(false);
    expect(readdirSync(out).some(f => f.endsWith('.partial'))).toBe(false);
    const unsafe = ps(['scripts/restore-test.ps1', '-BackupFile', `${out}/qa100.dump`, '-Database', 'examai']);
    expect(unsafe.status).not.toBe(0);
  } finally {
    rmSync(out, { recursive: true, force: true });
    spawnSync('docker', ['compose', 'exec', '-T', 'db', 'dropdb', '-U', 'examai', '--if-exists', 'examai_qa100_restore_test'], { cwd: root, windowsHide: true });
  }
});

// Ã là chữ Việt hợp lệ trong MÃ, ĐÃ; chỉ bắt cặp byte UTF-8 giải mã sai.
const MOJIBAKE = /Ã[\u0080-\u00bfŒœŠšŸŽžƒˆ˜–—‘’‚“”„†‡•…‰‹›€™]|Æ°|á»|áº|Ä‘|â€|�/;
const SCREENS: Record<string, string[]> = {
  'admin@examai.local': ['/admin/dashboard', '/admin/users', '/admin/subjects', '/admin/semesters', '/admin/administrative-classes', '/admin/course-sections', '/admin/exams', '/admin/reports', '/admin/audit-logs'],
  'lecturer@examai.local': ['/lecturer/dashboard', '/lecturer/questions', '/lecturer/exams', '/lecturer/ai-questions', '/lecturer/reports', '/lecturer/classes', '/lecturer/profile?tab=info'],
  'student@examai.local': ['/student/exams', '/student/classes', '/student/history', '/student/profile?tab=info'],
};

async function inspect(page: Page, label: string, problems: string[]) {
  await page.waitForLoadState('load');
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.locator('.skeleton-block, .table-skeleton, [aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(200);
  const state = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    text: document.body.innerText,
    theme: document.documentElement.dataset.theme,
  }));
  if (state.overflow > 1) {
    const overflowing = await page.evaluate(() => [...document.querySelectorAll('main *, .attempt-page *')]
      .filter(element => element.getBoundingClientRect().right > window.innerWidth + 1)
      .slice(0, 8).map(element => `${element.tagName}.${element.className}`));
    problems.push(`${label}: tràn ngang ${state.overflow}px (${overflowing.join(', ')})`);
  }
  const bad = MOJIBAKE.exec(state.text);
  if (bad) problems.push(`${label}: chuỗi lỗi dấu "${state.text.slice(Math.max(0, bad.index - 20), bad.index + 20)}"`);
  return state.theme;
}

test('O03 màn hình chính 1440/768/375 sáng và tối: không tràn ngang, không lỗi console, không lỗi dấu', async ({ browser, request }) => {
  test.setTimeout(10 * 60_000);
  // Bảo vệ bộ dò: chữ Việt hợp lệ không báo nhầm; các kiểu lỗi mã hóa vẫn bị bắt.
  for (const text of ['MÃ HỌC KỲ', 'MÃ SINH VIÊN', 'ĐÃ NỘP', 'MÃ YÊU CẦU']) expect(MOJIBAKE.test(text), text).toBe(false);
  for (const text of ['Tiáº¿ng Viá»‡t', 'MÃ£', 'Ãœ', 'Æ°', 'Ä‘', 'â€™', '�']) expect(MOJIBAKE.test(text), text).toBe(true);
  const exam = await createStoryExam(request, 'QA100 O03 phòng thi');
  const problems: string[] = [];
  for (const scheme of ['light', 'dark'] as const) {
    for (const [email, urls] of Object.entries(SCREENS)) {
      const context = await browser.newContext({ colorScheme: scheme, viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      const errors: string[] = [];
      page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
      page.on('pageerror', error => errors.push(String(error)));
      await login(page, email);
      const extra = email.startsWith('student') ? [`/student/exams/${exam.id}`] : email.startsWith('lecturer') ? [`/lecturer/exams/${exam.id}`] : [`/admin/exams?view=live`];
      for (const url of [...urls, ...extra]) {
        await page.goto(url);
        for (const width of [1440, 768, 375]) {
          await page.setViewportSize({ width, height: width === 375 ? 812 : 900 });
          const theme = await inspect(page, `${scheme} ${width} ${url}`, problems);
          if (theme !== scheme) problems.push(`${scheme} ${width} ${url}: theme thực tế ${theme}`);
        }
        await page.setViewportSize({ width: 1440, height: 900 });
      }
      if (email.startsWith('student')) {
        // Attempt room, the screen students use most.
        await page.goto(`/student/exams/${exam.id}`);
        const resume = page.getByRole('button', { name: /Tiếp tục làm bài|Xem bài làm/ }).first();
        const preflight = page.locator('.preflight-check input');
        await expect(resume.or(preflight)).toBeVisible();
        if (await preflight.isVisible()) { await preflight.check(); await page.getByRole('button', { name: 'Bắt đầu làm bài' }).click(); }
        else await resume.click();
        await expect(page).toHaveURL(/\/student\/attempts\//);
        for (const width of [1440, 768, 375]) { await page.setViewportSize({ width, height: 900 }); await inspect(page, `${scheme} ${width} phòng thi`, problems); }
        await page.screenshot({ path: `test-results/qa100/screenshots/o03-attempt-${scheme}-375.png`, fullPage: true });
      }
      const real = errors.filter(text => !/Failed to load resource: the server responded with a status of (401|404)/.test(text));
      for (const text of real) problems.push(`${scheme} ${email}: console error ${text.slice(0, 200)}`);
      await context.close();
    }
  }
  mkdirSync('docs/qa100/evidence', { recursive: true });
  writeFileSync('docs/qa100/evidence/o03-screens.txt', problems.length ? problems.join('\n') : 'Không có vấn đề.\n');
  expect(problems).toEqual([]);
});
