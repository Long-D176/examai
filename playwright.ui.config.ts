import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/ui',
  outputDir: 'test-results/ui',
  workers: 1,
  retries: 0,
  use: {
    baseURL: 'http://127.0.0.1:5178',
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'pnpm --filter @examai/web dev --port 5178',
    url: 'http://127.0.0.1:5178',
    reuseExistingServer: false,
  },
});
