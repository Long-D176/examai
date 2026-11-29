// ESLint cho toàn repo. `pnpm lint` vẫn chạy tsc ở từng gói; file này bổ sung các luật mà tsc không kiểm.
import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', '**/.pytest_cache/**', '**/.venv/**', 'test-results/**', 'playwright-report/**', 'backups/**', '.agents/**', 'coverage/**', 'output/**', 'tests/audit/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['apps/**/*.{ts,tsx,js}', 'packages/**/*.{ts,tsx,js}', 'scripts/*.ts', 'prisma/seed.ts', 'tests/**/*.{ts,tsx,js}'],
    rules: {
      'no-restricted-syntax': ['error', {
        selector: 'Literal[value="ADMIN"]',
        message: 'The retired role must not return. Use TECHNICIAN for app operations.',
      }],
    },
  },
  {
    files: ['scripts/render-diagrams.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node, window: 'readonly' } },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['**/*.{ts,tsx,mts,cts,js,mjs}'],
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' }],
      // Mã hiện có dùng `any` ở ranh giới dữ liệu (Prisma JSON, payload import); cảnh báo để giảm dần, không chặn.
      '@typescript-eslint/no-explicit-any': 'warn',
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    files: ['tests/load/**/*.js'],
    languageOptions: { globals: { __ENV: 'readonly', __VU: 'readonly', __ITER: 'readonly' } },
  },
);
