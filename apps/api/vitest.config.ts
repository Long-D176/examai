import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.spec.ts'],
    exclude: ['src/**/*.integration.spec.ts'],
    // Parser có worker riêng; giới hạn file song song để không bão CPU khi pnpm chạy cả ba gói.
    maxWorkers: 2,
  },
});
