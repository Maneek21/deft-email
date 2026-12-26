import { defineConfig } from '@playwright/test';
import web from './web/playwright.config.ts';

/** On CI a test that fails leaves a picture and a video in test-results. Nobody can look over its shoulder there. */
export const kept = process.env.CI ? { screenshot: 'only-on-failure', video: 'retain-on-failure' } as const : {};

/** Tests in a browser, against `npm run dev`: a small Deft, the server and the page. They stand in test/e2e or beside what they test in web/, and end in `.e2e.ts`. */
const chromium = { browserName: 'chromium' } as const, desk = { ...chromium, viewport: { width: 1280, height: 800 } }, phone = { ...chromium, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, large = { ...chromium, viewport: { width: 1440, height: 900 } }, quick = { actionTimeout: 5000 };
/** Whole journeys, each walked with the mouse, with the keyboard alone and with a finger: test/e2e/ways/hands.ts. */
const ways = /test\/e2e\/ways\/.*\.e2e\.ts$/, speed = /test\/e2e\/speed\//;
export default defineConfig<{ real: boolean; hand: 'mouse' | 'keys' | 'touch' }>({
  testMatch: ['test/e2e/**/*.e2e.ts', 'web/**/*.e2e.ts'],
  forbidOnly: !!process.env.CI, fullyParallel: true, workers: 4,
  use: { baseURL: 'http://localhost:5190', ...kept },
  webServer: { command: 'node test/dev.ts', url: 'http://localhost:5190', reuseExistingServer: !process.env.CI, stdout: 'ignore' },
  projects: [
    { name: 'desk', use: desk, testIgnore: [ways, speed] }, { name: 'phone', use: phone, testIgnore: [ways, speed] },
    { name: 'mouse', use: { ...large, ...quick, hand: 'mouse' }, testMatch: ways }, { name: 'keys', use: { ...large, ...quick, hand: 'keys' }, testMatch: ways }, { name: 'touch', use: { ...phone, ...quick, hand: 'touch' }, testMatch: ways },
    // What everybody does on every day once more, with Dovecot and Postfix.
    ...(['mouse', 'keys', 'touch'] as const).map((hand) => ({ name: `servers-${hand}`, use: { ...(hand === 'touch' ? phone : large), ...quick, hand, real: true }, testMatch: /test\/e2e\/ways\/(first|read|write|habits|rules)\.e2e\.ts/ })),
    // Alone: a busy machine would be measured, and not the page.
    { name: 'speed', use: large, testMatch: speed },
    // Whether the page opens without a line, and how it goes inside of Deft, is asked of the other two browsers as well, where they are installed.
    // Both get a second try. About once in thirty walks Playwright does not hear from Firefox that a page has come (see `visit` in test/e2e/inside/town.ts).
    // And about once in a hundred the first page of a new tab in its WebKit stays blank until the test ends. Our worker is not what it waits for: that one gives the page after three seconds, whatever the server does.
    ...(process.env.ALL_BROWSERS ? (['firefox', 'webkit'] as const) : []).map((browserName) => ({ name: browserName, retries: 1, use: { browserName, viewport: desk.viewport }, testMatch: /e2e\/(hand\/offline|inside\/.*)\.e2e\.ts$/ })),
    // The journeys of the page once more, on the real server.
    ...web.projects!.filter(({ name }) => name!.startsWith('real')).map((one) => ({ ...one, testIgnore: ways })),
  ],
});
