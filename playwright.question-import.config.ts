import { defineConfig } from '@playwright/test';
const database =
  process.env.DATABASE_URL ??
  'postgresql://examai:examai@localhost:5432/examai_qa100_test?schema=public';
if (!new URL(database).pathname.endsWith('_test'))
  throw new Error('Only *_test databases are permitted');
process.env.DATABASE_URL = database;
export default defineConfig({
  testDir: './tests/academic',
  testMatch: 'question-import.spec.ts',
  timeout: 90000,
  workers: 1,
  retries: 0,
  use: {
    baseURL: process.env.QUESTION_IMPORT_EXTERNAL_SERVERS === 'true'
      ? (process.env.E2E_WEB_ORIGIN ?? 'http://127.0.0.1:5188')
      : 'http://127.0.0.1:5188',
    channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
    trace: 'retain-on-failure',
  },
  webServer:
    process.env.QUESTION_IMPORT_EXTERNAL_SERVERS === 'true'
      ? undefined
      : [
          {
            command: 'pnpm --filter @examai/api dev',
            url: 'http://127.0.0.1:3018/api/v1/health/live',
            reuseExistingServer: false,
            env: {
              DATABASE_URL: database,
              PORT: '3018',
              APP_ORIGIN: 'http://127.0.0.1:5188',
              NODE_ENV: 'development',
              AI_PROVIDER: 'mock',
              AI_ALLOW_REMOTE: 'false',
              THROTTLE_LOGIN_LIMIT: '1000',
            },
          },
          {
            command: 'pnpm --filter @examai/web dev --port 5188',
            url: 'http://127.0.0.1:5188',
            reuseExistingServer: false,
            env: { API_PROXY_TARGET: 'http://127.0.0.1:3018' },
          },
        ],
});
