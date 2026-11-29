import { defineConfig } from '@playwright/test';

// Dùng các server kiểm thử riêng, không có thao tác reset dữ liệu hay Docker.
const database = process.env.DATABASE_URL ?? '';
if (!new URL(database).pathname.endsWith('_test')) throw new Error('Chỉ dùng DB _test');
export default defineConfig({
  testDir: './tests', workers: 1, retries: 0, timeout: 120_000,
  outputDir: 'test-results/page-drop/regression',
  use: { channel: 'chrome', trace: 'retain-on-failure' },
  projects: [
    { name: 'web', testMatch: ['**/qa100/i-ai.spec.ts', '**/academic/question-import.spec.ts', '**/e2e/lecturer-management.spec.ts'], use: { baseURL: 'http://127.0.0.1:5180' } },
    { name: 'ai', testMatch: '**/ai/pdf-drop.spec.ts', use: { baseURL: 'http://127.0.0.1:5194' } },
    { name: 'owner', testMatch: '**/owner/owner-site.spec.ts', use: { baseURL: 'http://127.0.0.1:5175' } },
    { name: 'academic', testMatch: '**/academic/lecturer-subjects.spec.ts', use: { baseURL: 'http://127.0.0.1:5180' } },
  ],
});
