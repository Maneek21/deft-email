/// <reference types="node" />
/** The client in a browser, on made-up mail: `npx playwright test -c web/playwright.config.ts`. */
import { defineConfig } from '@playwright/test';
import { join } from 'node:path';

const desk = { browserName: 'chromium', viewport: { width: 1280, height: 800 } } as const, phone = { browserName: 'chromium', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } as const;
export default defineConfig({
  testDir: join(import.meta.dirname, 'e2e'), testMatch: '*.e2e.ts', outputDir: join(import.meta.dirname, '../test-results/web'),
  forbidOnly: !!process.env.CI, fullyParallel: true, workers: 4, reporter: 'list', timeout: 20_000, expect: { timeout: 4000 },
  use: { actionTimeout: 5000, baseURL: 'http://127.0.0.1:5191', contextOptions: { reducedMotion: 'reduce' }, timezoneId: 'Europe/Berlin', locale: 'en-US' },
  webServer: { command: 'npx vite build -c web/e2e/vite.config.ts && npx vite preview -c web/e2e/vite.config.ts', cwd: join(import.meta.dirname, '..'), url: 'http://127.0.0.1:5191/stand-in.html', reuseExistingServer: !process.env.CI },
  projects: [
    { name: 'desk', use: desk, testIgnore: 'speed.e2e.ts' }, { name: 'phone', use: phone, testIgnore: ['speed.e2e.ts', 'frame.e2e.ts'] },
    // Alone, and after the others: a busy machine would be measured, not the page.
    { name: 'speed', use: desk, testMatch: 'speed.e2e.ts', dependencies: ['desk', 'phone'], workers: 1 },
  ],
});
