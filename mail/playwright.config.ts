import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'test/e2e',
  forbidOnly: !!process.env.CI,
  use: { baseURL: process.env.DEFT_EMAIL_URL ?? 'http://127.0.0.1:8790' },
  projects: [
    { name: 'desk', use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
});
