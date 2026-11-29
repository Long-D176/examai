import { defineConfig } from '@playwright/test';

/** Chỉ API giả trong trình duyệt, không khởi động API hay kết nối cơ sở dữ liệu. */
export default defineConfig({
  testDir: './tests/page-drop', outputDir: 'test-results/page-drop/artifacts',
  workers: 1, retries: 0, timeout: 30_000,
  use: { baseURL: 'http://127.0.0.1:5192', channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', trace: 'retain-on-failure' },
  webServer: process.env.PAGE_DROP_EXTERNAL_SERVERS === 'true' ? undefined : [
    { command: 'pnpm --filter @examai/web dev --port 5192', url: 'http://127.0.0.1:5192', reuseExistingServer: false },
    { command: 'pnpm --filter @examai/owner dev --port 5193', url: 'http://127.0.0.1:5193', reuseExistingServer: false },
  ],
});
