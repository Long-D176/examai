import { defineConfig } from '@playwright/test';
import { randomBytes } from 'node:crypto';

const database = process.env.DATABASE_URL ?? 'postgresql://examai:examai@127.0.0.1:5432/examai_rolesplit_clean_test?schema=public';
if (!new URL(database).pathname.endsWith('_test')) throw new Error('E2E tests require a database ending in _test');
process.env.DATABASE_URL = database;
// Khóa riêng cho mỗi lượt chạy; spec dùng cùng khóa (cùng tiến trình) để mã hóa secret TOTP của Admin kiểm thử.
process.env.OWNER_TOTP_KEY ??= randomBytes(32).toString('base64');

/** Site Admin (cổng 5175) và app chính (cổng 5174) dùng chung API test cổng 3001. */
export default defineConfig({
  testDir: './tests/owner',
  timeout: 60_000,
  retries: 0,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:5175', trace: 'retain-on-failure', channel: process.env.PLAYWRIGHT_CHANNEL || undefined },
  webServer: process.env.E2E_EXTERNAL_SERVERS === 'true' ? undefined : [
    { command: 'pnpm --filter @examai/api dev', url: 'http://127.0.0.1:3001/api/v1/health/live', reuseExistingServer: false, env: { DATABASE_URL: database, PORT: '3001', APP_ORIGIN: 'http://127.0.0.1:5174', NODE_ENV: 'development', THROTTLE_LOGIN_LIMIT: '1000', OWNER_TOTP_KEY: process.env.OWNER_TOTP_KEY } },
    { command: 'pnpm --filter @examai/owner dev --port 5175', url: 'http://127.0.0.1:5175', reuseExistingServer: false, env: { API_PROXY_TARGET: 'http://127.0.0.1:3001' } },
    { command: 'pnpm --filter @examai/web dev --port 5174', url: 'http://127.0.0.1:5174', reuseExistingServer: false, env: { API_PROXY_TARGET: 'http://127.0.0.1:3001' } },
  ],
});
