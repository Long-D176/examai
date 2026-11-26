import { defineConfig } from '@playwright/test';
import { database } from './tests/qa100/safety';
import { randomUUID } from 'node:crypto';

process.env.QA100_RUN_ID ??= randomUUID();

export default defineConfig({
  testDir: './tests/qa100', timeout: 45_000, workers: 1, retries: 0,
  outputDir: 'test-results/qa100/artifacts',
  reporter: [['list'], ['json', { outputFile: 'test-results/qa100/results.json' }]],
  globalSetup: './tests/qa100/global-setup.ts',
  globalTeardown: './tests/qa100/global-teardown.ts',
  use: { baseURL: 'http://127.0.0.1:5180', channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', trace: 'off', screenshot: 'off', video: 'off' },
  webServer: [
    { command: 'node tests/qa100/server.mjs api', url: 'http://127.0.0.1:3007/api/v1/health/live', reuseExistingServer: false, env: { DATABASE_URL: database } },
    { command: 'node tests/qa100/server.mjs web', url: 'http://127.0.0.1:5180', reuseExistingServer: false, env: { DATABASE_URL: database } },
  ],
});
