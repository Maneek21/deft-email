import { defineConfig } from 'vitest/config';

/** The tests of the start on one's own computer. `npm test` runs them after the others. */
export default defineConfig({ test: { root: import.meta.dirname, include: ['**/*.test.ts'], environment: 'node', testTimeout: 60_000, hookTimeout: 60_000 } });
