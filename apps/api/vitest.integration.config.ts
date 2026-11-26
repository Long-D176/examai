import { config } from 'dotenv';
import { defineConfig } from 'vitest/config';

config({ path: '../../.env' });

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.integration.spec.ts'],
    testTimeout: 30_000,
    // Các file dùng chung một database *_test; chạy song song làm giao dịch Serializable xung đột chéo giữa các file.
    fileParallelism: false,
  },
});
