/** The client in a browser, on made-up mail: `npx playwright test -c web/playwright.config.ts`. The tests bring their own site, see e2e/page.ts. */
import { defineConfig } from '@playwright/test';
import { join } from 'node:path';

const desk = { browserName: 'chromium', viewport: { width: 1280, height: 800 } } as const, phone = { browserName: 'chromium', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } as const;
/** What a person does all day, on the real server too. */
const day = /(careful|journeys|writing|answers|search|safe|keys|touch|ends|words|labels|setup|team|deft-cards|focus|invite|back|hostile|frame|server|pictures|rules|second-day|whose)\.e2e\.ts$/;
/** Two tabs, a reload in the middle, an answer that got lost: only the real server can say what became of it. */
const tabs = /tabs\.e2e\.ts$/;
export default defineConfig<{ real: boolean }>({
  testDir: join(import.meta.dirname, 'e2e'), testMatch: '*.e2e.ts', outputDir: join(import.meta.dirname, '../test-results/web'),
  forbidOnly: !!process.env.CI, fullyParallel: true, workers: 4, reporter: 'list', timeout: 20_000, expect: { timeout: 4000 }, use: { actionTimeout: 5000 },
  projects: [
    { name: 'desk', use: desk, testIgnore: '*speed*' }, { name: 'phone', use: phone, testIgnore: '*speed*' },
    { name: 'real-desk', use: { ...desk, real: true }, testMatch: [day, tabs] }, { name: 'real-phone', use: { ...phone, real: true }, testMatch: day },
    // Alone, and after the others: a busy machine would be measured, not the page.
    { name: 'speed', use: desk, testMatch: '*speed*', dependencies: ['desk', 'phone'], workers: 1 },
  ],
});
