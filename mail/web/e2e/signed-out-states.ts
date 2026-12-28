/** After a sign-in that had run out: what was typed stands in its form again, or is said when it has none. */
import { expect, type Page } from '@playwright/test';
import { newTask } from './deft-states.ts';
import { openSettings, toasts } from './hand.ts';
import { openRow, turn } from './page.ts';
import type { State } from './states.ts';

export const LINE = 'Your sign-in had run out. What you were typing is here.';
export const locked = (page: Page) => expect(page.getByRole('heading', { name: 'Welcome back, Ines' })).toBeVisible();
export const runsOut = async (page: Page) => { await turn(page, 'signOutAll', 'ended'); await locked(page); };
/** Over the page of Deft, so this one is loaded anew. */
export const signIn = async (page: Page) => {
  await page.evaluate(() => { Object.assign(window, { before: true }); });
  await page.getByRole('button', { name: 'Sign in with Deft' }).click();
  await page.waitForFunction(() => !('before' in window) && document.querySelector('.app'));
};
/** And what was typed is here, said once. */
export const back = async (page: Page) => { await signIn(page); await expect(toasts(page)).toContainText(LINE); };
export const news = (page: Page) => page.locator('.notice', { hasText: 'What you were typing is kept.' });
export const typeTask = async (page: Page, id = 'proof', words = 'Ask for a cooler grey') => { await openRow(page, id); await newTask(page); await page.locator('#task-title').fill(words); };
/** From the next page on these threads and mailboxes are gone on the made-up server, and nobody says a word about it. */
export const without = async (page: Page, ...ids: string[]) => {
  await page.addInitScript((ids) => {
    let mine: unknown;
    Object.defineProperty(window, 'standIn', { configurable: true, get: () => mine, set: (one: { threads: Map<string, { mailbox: string }>; boxes: { id: string }[] }) => {
      mine = one;
      for (const [name, held] of one.threads) if (ids.includes(name) || ids.includes(held.mailbox)) one.threads.delete(name);
      one.boxes = one.boxes.filter((box) => !ids.includes(box.id));
    } });
  }, ids);
};

export const SIGNED_OUT_STATES: State[] = [
  { name: '300-task-is-back', go: async (page) => { await typeTask(page, 'home'); await page.getByRole('checkbox', { name: 'Quote the mail' }).check(); await runsOut(page); await back(page); await expect(page.getByRole('dialog', { name: 'New task' })).toBeVisible(); } },
  { name: '301-signature-is-back', go: async (page) => { await openSettings(page); await page.locator('.set-box').first().getByRole('button').first().click(); await page.getByRole('textbox', { name: 'Signature' }).click(); await page.keyboard.type('On Fridays '); await runsOut(page); await back(page); await expect(page.getByRole('textbox', { name: 'Signature' })).toBeFocused(); } },
  { name: '302-mailbox-is-back', go: async (page) => { await openSettings(page); await page.getByRole('button', { name: 'Connect a mailbox' }).click(); await page.getByLabel('Email address').fill('ines@own.example'); await page.keyboard.press('Enter'); await expect(page.locator('#connect-password')).toBeVisible(); await runsOut(page); await back(page); await expect(page.locator('#connect-password')).toBeVisible(); } },
  { name: '303-its-mail-is-gone', go: async (page) => { await typeTask(page); await runsOut(page); await without(page, 'proof'); await signIn(page); await expect(news(page)).toBeVisible(); } },
  { name: '304-its-words-marked', go: async (page) => {
    await typeTask(page); await runsOut(page); await without(page, 'proof');
    await page.addInitScript(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) } }); });
    await signIn(page); await news(page).getByRole('button', { name: 'Copy it' }).click(); await expect(page.getByRole('textbox', { name: 'What you were typing' })).toBeFocused();
  } },
];
