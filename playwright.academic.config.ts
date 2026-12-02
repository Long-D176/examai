import { defineConfig } from '@playwright/test';

const database = process.env.DATABASE_URL ?? 'postgresql://examai:examai@localhost:5432/examai_migration_test?schema=public';
if (!new URL(database).pathname.endsWith('_test')) throw new Error('Acceptance tests require a database ending in _test');
process.env.DATABASE_URL = database;
const external = process.env.E2E_EXTERNAL_SERVERS === 'true';
const webOrigin = (external ? process.env.E2E_WEB_ORIGIN : undefined) ?? 'http://127.0.0.1:5174';
export default defineConfig({
  testDir: './tests/academic', timeout: 90000, retries: 0, workers: 1,
  // Chạy riêng bằng playwright.question-import.config.ts (cần API với AI_PROVIDER=mock).
  testIgnore: ['**/question-import.spec.ts'],
  // PLAYWRIGHT_CHANNEL=chrome dùng Chrome đã cài trên máy thay cho trình duyệt tải bằng `playwright install`.
  use: { baseURL: webOrigin, trace: 'retain-on-failure', channel: process.env.PLAYWRIGHT_CHANNEL || undefined },
  webServer: external ? undefined : [
    { command: 'pnpm --filter @examai/api dev', url: 'http://127.0.0.1:3001/api/v1/health/live', reuseExistingServer: false,
      env: { DATABASE_URL: database, PORT: '3001', APP_ORIGIN: 'http://127.0.0.1:5174', NODE_ENV: 'development', THROTTLE_LOGIN_LIMIT: '1000' } },
    { command: 'pnpm --filter @examai/web dev --port 5174', url: 'http://127.0.0.1:5174', reuseExistingServer: false,
      env: { API_PROXY_TARGET: 'http://127.0.0.1:3001' } },
  ],
});
