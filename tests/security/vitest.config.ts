export default {
  test: { environment: 'node', include: ['../../tests/security/**/*.spec.ts'], fileParallelism: false, testTimeout: 30_000, hookTimeout: 30_000 },
};
