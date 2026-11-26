// Read-only browser verification. Build in memory; never start/restart a server.
/* global localStorage, document, innerWidth, getComputedStyle */
import { chromium, expect } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

async function main() {
  const load = name => import(pathToFileURL(require.resolve(name, { paths: ['./apps/web'] })).href);
  const { build } = await load('vite');
  const { default: react } = await load('@vitejs/plugin-react');
  const { default: tailwind } = await load('@tailwindcss/vite');
  const result = await build({ root: 'apps/web', configFile: false, plugins: [react(), tailwind()], logLevel: 'error', build: { write: false } });
  const assets = new Map(result.output.map(item => ['/' + item.fileName, item.type === 'asset' ? item.source : item.code]));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    await context.route('http://localhost:5173/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/api/')) {
        if (!['GET', 'HEAD'].includes(route.request().method()) && !url.pathname.includes('/auth/')) {
          await route.abort();
          throw new Error('Blocked data mutation');
        }
        return route.continue();
      }
      const path = assets.has(url.pathname) ? url.pathname : '/index.html';
      await route.fulfill({ body: assets.get(path), contentType: path.endsWith('.js') ? 'application/javascript' : path.endsWith('.css') ? 'text/css' : path.endsWith('.html') ? 'text/html' : 'application/octet-stream' });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://localhost:5173');
    await page.getByLabel('Email', { exact: true }).fill('admin@examai.local');
    await page.locator('#login-password').fill('Demo123!');
    await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
    await page.locator('.app-shell').waitFor();
    for (const width of process.env.REVIEW_SKIP_SHOTS ? [] : [1440, 768, 375]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ['light', 'dark']) {
        await page.evaluate(value => { localStorage.setItem('examai-theme', value); document.documentElement.dataset.theme = value; }, theme);
        for (const route of ['dashboard', 'users', 'course-sections', 'exams', 'audit-logs']) {
          await page.goto('http://localhost:5173/admin/' + route);
          await page.locator('.content').waitFor();
          await page.waitForLoadState('networkidle');
          await page.screenshot({ path: 'test-results/screenshots/admin-review/' + route + '-' + theme + '-' + width + '.png', fullPage: true });
          const layout = await page.evaluate(() => ({ viewport: innerWidth, width: document.documentElement.scrollWidth, toggles: [...document.querySelectorAll('.theme-toggle')].filter(node => node.getBoundingClientRect().width && node.getBoundingClientRect().height).length }));
          console.log(route, theme, width, JSON.stringify(layout));
          expect(layout.width).toBeLessThanOrEqual(width);
          expect(layout.toggles).toBe(1);
        }
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('http://localhost:5173/admin/users');
    await page.locator('.account-list-item').first().waitFor();
    await page.waitForLoadState('networkidle');
    const counts = { users: 0, classes: 0, subjects: 0 };
    const countRequests = request => {
      const match = new URL(request.url()).pathname.match(/^\/api\/v1\/(users|classes|subjects)$/);
      if (match && request.method() === 'GET') counts[match[1]]++;
    };
    page.on('request', countRequests);
    await page.reload();
    await page.waitForLoadState('networkidle');
    expect(counts).toEqual({ users: 1, classes: 1, subjects: 1 });
    await page.getByLabel('Lọc theo vai trò').selectOption('STUDENT');
    await page.waitForLoadState('networkidle');
    expect(counts).toEqual({ users: 2, classes: 1, subjects: 1 });
    page.off('request', countRequests);
    await page.getByRole('button', { name: 'Xóa lọc', exact: true }).click();
    await page.waitForLoadState('networkidle');
    await page.locator('.account-list-item').last().click();
    const name = await page.locator('.account-detail-identity h2').innerText();
    await page.getByRole('button', { name: 'Thêm tài khoản', exact: true }).click();
    await page.getByRole('button', { name: 'Hủy', exact: true }).click();
    await expect(page.locator('.account-detail-identity h2')).toHaveText(name);
    await page.getByRole('button', { name: 'Sửa hồ sơ' }).click();
    await page.keyboard.press('Shift+Tab');
    await expect(page.getByRole('dialog').locator('button').last()).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Đóng', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Thông tin chung' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Đào tạo' })).toHaveAttribute('aria-selected', 'true');
    await page.getByLabel('Tìm theo họ tên hoặc email').fill('demo');
    await expect(page).toHaveURL(/search=demo/);
    await page.reload();
    await expect(page.getByLabel('Tìm theo họ tên hoặc email')).toHaveValue('demo');
    await page.getByRole('button', { name: 'Xóa lọc', exact: true }).click();
    await expect(page.getByLabel('Tìm theo họ tên hoặc email')).toHaveValue('');
    for (const theme of ['light', 'dark']) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
      const contrasts = await page.locator('.admin-role, .admin-status').evaluateAll(nodes => {
        const luminance = color => {
          const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
          return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
        };
        return nodes.map(node => {
          const style = getComputedStyle(node);
          const ink = luminance(style.color), bg = luminance(style.backgroundColor);
          return (Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05);
        });
      });
      expect(Math.min(...contrasts)).toBeGreaterThanOrEqual(4.5);
      console.log('Badge contrast', theme, Math.min(...contrasts).toFixed(2));
    }
    // Cross-tab storage and system preference, using the actual toggle.
    const sibling = await context.newPage();
    await sibling.goto('http://localhost:5173/admin/dashboard');
    await sibling.locator('.admin-shell').waitFor();
    const before = await page.locator('html').getAttribute('data-theme');
    await page.getByRole('button', { name: /Chuyển sang giao diện/ }).click();
    await expect(sibling.locator('html')).toHaveAttribute('data-theme', before === 'dark' ? 'light' : 'dark');
    await sibling.close();
    await page.evaluate(() => localStorage.removeItem('examai-theme'));
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Save/lock regression is entirely mocked: the API/database receive no mutations.
    const response = await page.request.get('http://localhost:5173/api/v1/users?pageSize=100');
    const data = await response.json();
    let accounts = data.items;
    const target = accounts.find(account => account.role === 'STUDENT');
    expect(target).toBeTruthy();
    let fail = false;
    await page.route(/\/api\/v1\/users(?:[/?]|$)/, async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() === 'GET') {
        if (fail) return route.fulfill({ status: 503, json: { message: 'Lỗi tải giả lập' } });
        const query = url.searchParams;
        const items = accounts.filter(account => (!query.get('status') || account.status === query.get('status')) && (!query.get('search') || (account.displayName + ' ' + account.email).toLowerCase().includes(query.get('search').toLowerCase())));
        return route.fulfill({ json: { items, pagination: { page: 1, pageSize: 10, total: items.length, totalPages: 1 } } });
      }
      const body = request.postDataJSON();
      accounts = accounts.map(account => account.id === target.id ? { ...account, ...body } : account);
      return route.fulfill({ json: accounts.find(account => account.id === target.id) });
    });
    await page.goto('http://localhost:5173/admin/users?status=ACTIVE');
    await page.locator('.account-list-item').filter({ hasText: target.email }).click();
    await page.getByRole('button', { name: 'Sửa hồ sơ' }).click();
    await page.getByRole('dialog').getByLabel('Họ tên').fill('Tài khoản giả lập');
    await page.getByRole('dialog').getByRole('button', { name: 'Lưu thay đổi' }).click();
    await expect(page.locator('.account-detail-identity h2')).toHaveText('Tài khoản giả lập');
    await page.getByRole('tab', { name: 'Bảo mật' }).click();
    await page.getByRole('button', { name: 'Khóa tài khoản', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Khóa tài khoản', exact: true }).click();
    await expect(page.locator('.account-detail-identity h2')).toHaveText('Tài khoản giả lập');
    await expect(page.locator('.account-detail .admin-status')).toHaveText('Đã khóa');
    fail = true;
    await page.getByLabel('Tìm theo họ tên hoặc email').fill('error');
    await expect(page.getByText('Lỗi tải giả lập', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Quản lý tài khoản' })).toBeVisible();
    await expect(page.getByLabel('Tìm theo họ tên hoặc email')).toBeVisible();
    await expect(page.locator('.account-detail-identity h2')).toHaveText('Tài khoản giả lập');
    expect(await page.getByText('Lỗi tải giả lập', { exact: true }).count()).toBe(1);
    await page.unroute(/\/api\/v1\/users(?:[/?]|$)/);
    for (const route of ['course-sections', 'exams', 'audit-logs']) {
      await page.goto('http://localhost:5173/admin/' + route);
      const search = page.locator('form input').first();
      await search.fill('NO-SUCH-ITEM-REVIEW');
      await search.press('Enter');
      await expect(page).toHaveURL(/search=NO-SUCH-ITEM-REVIEW/);
      await page.reload();
      await expect(search).toHaveValue('NO-SUCH-ITEM-REVIEW');
      await page.getByRole('button', { name: 'Xóa lọc', exact: true }).click();
      await expect(search).toHaveValue('');
    }
    await page.goto('http://localhost:5173/admin/reports');
    await page.getByLabel('Lọc loại kỳ thi').selectOption('CENTRALIZED');
    await expect(page).toHaveURL(/type=CENTRALIZED/);
    await page.reload();
    await expect(page.getByLabel('Lọc loại kỳ thi')).toHaveValue('CENTRALIZED');
    for (const role of ['lecturer', 'student']) {
      await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
      await page.getByLabel('Email', { exact: true }).fill(role + '@examai.local');
      await page.locator('#login-password').fill('Demo123!');
      await page.getByRole('button', { name: 'Tiếp tục', exact: true }).click();
      await page.locator('.app-shell').waitFor();
      await expect(page.locator('.sidebar-theme .theme-toggle')).toBeVisible();
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(page.locator('.topbar .theme-toggle')).toBeVisible();
      await expect(page.locator('.sidebar-theme .theme-toggle')).toBeHidden();
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    expect(errors).toEqual([]);
    console.log('PASS: browser checks (screenshots skipped only when REVIEW_SKIP_SHOTS is set); selection/cancel; focus trap/Escape; tab arrows; debounce/URL/reload/clear; cross-tab/system theme; mocked save/lock/load error.');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
