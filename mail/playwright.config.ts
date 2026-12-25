import { defineConfig } from '@playwright/test';
import web from './web/playwright.config.ts';

/** On CI a test that fails leaves a picture and a video in test-results. Nobody can look over its shoulder there. */
export const kept = process.env.CI ? { screenshot: 'only-on-failure', video: 'retain-on-failure' } as const : {};

/** Tests in a browser, against `npm run dev`: a small Deft, the server and the page. They stand in test/e2e or beside what they test in web/, and end in `.e2e.ts`. */
export default defineConfig<{ real: boolean }>({
  testMatch: ['test/e2e/**/*.e2e.ts', 'web/**/*.e2e.ts'],
  forbidOnly: !!process.env.CI, fullyParallel: true, workers: 4,
  use: { baseURL: 'http://localhost:5190', ...kept },
  webServer: { command: 'node test/dev.ts', url: 'http://localhost:5190', reuseExistingServer: !process.env.CI, stdout: 'ignore' },
  projects: [
    { name: 'desk', use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
    // The journeys of the page once more, on the real server.
    ...web.projects!.filter(({ name }) => name!.startsWith('real')),
  ],
});
