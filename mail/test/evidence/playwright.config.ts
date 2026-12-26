import { defineConfig } from '@playwright/test';

/** Films and pictures for people. Each file is one part of the story and runs alone: `npx playwright test -c test/evidence/playwright.config.ts first`. */
export default defineConfig({
  testDir: '.', testMatch: /(films|pictures)\/.*\.ts$/, forbidOnly: !!process.env.CI, workers: 1, timeout: 10 * 60_000, expect: { timeout: 15_000 },
  outputDir: '../../test-results/evidence-failures', reporter: 'list',
  use: { browserName: 'chromium', actionTimeout: 15_000, navigationTimeout: 30_000, launchOptions: { slowMo: 300, ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) } },
});
