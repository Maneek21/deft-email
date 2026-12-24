import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // A test stands beside what it tests, or in test/. What a browser is needed for is in test/e2e and runs with `npm run e2e`.
    include: ['{server,shared,test,web}/**/*.test.{ts,tsx}'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
});
