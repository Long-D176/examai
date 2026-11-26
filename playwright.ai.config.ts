import { defineConfig } from '@playwright/test';

/**
 * Luồng AI qua giao diện: API chạy với provider thật (openai_compatible), worker chạy trong tiến trình test.
 * Mặc định endpoint là server giả trong test; đặt AI_E2E_BASE_URL (vd http://127.0.0.1:11434/v1) và
 * AI_E2E_MODEL (vd qwen3:4b) để đi qua model cục bộ thật và ghi ảnh vào docs/screenshots/.
 */
const database = process.env.DATABASE_URL ?? 'postgresql://examai:examai@localhost:5432/examai_ai_test?schema=public';
if (!new URL(database).pathname.endsWith('_test')) throw new Error('AI E2E tests require a database ending in _test');
process.env.DATABASE_URL = database;
const model = process.env.AI_E2E_MODEL ?? 'fake-model';

export default defineConfig({
  testDir: './tests/ai',
  timeout: 15 * 60_000,
  retries: 0,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:5176', trace: 'retain-on-failure', channel: process.env.PLAYWRIGHT_CHANNEL || undefined },
  webServer: [
    {
      command: 'pnpm --filter @examai/api dev',
      url: 'http://127.0.0.1:3003/api/v1/health/live',
      reuseExistingServer: false,
      env: { DATABASE_URL: database, PORT: '3003', APP_ORIGIN: 'http://127.0.0.1:5176', NODE_ENV: 'development', THROTTLE_LOGIN_LIMIT: '1000', AI_PROVIDER: 'openai_compatible', AI_MODEL: model, UPLOAD_DIR: './test-results/uploads',
        // Không kế thừa embedding thật từ .env: gợi ý câu tương tự trong test dùng điểm từ vựng, không gọi model ngoài server giả.
        AI_EMBEDDING_MODEL: process.env.AI_E2E_EMBEDDING_MODEL ?? '' },
    },
    { command: 'pnpm --filter @examai/web dev --port 5176', url: 'http://127.0.0.1:5176', reuseExistingServer: false, env: { API_PROXY_TARGET: 'http://127.0.0.1:3003' } },
  ],
});
