/// <reference types="node" />
/** What a hand does when it writes: shared by the journeys and by the states. */
import { expect, type Page } from '@playwright/test';
import { drafts, heard, isPhone, isReal, later as pass, openRow, turn } from './page.ts';

export const editor = (page: Page) => page.getByRole('textbox', { name: 'Message' }), composer = (page: Page) => page.locator('.composer'), toasts = (page: Page) => page.locator('.toasts'), stop = (page: Page) => page.locator('.composer .stop');
export const html = (page: Page) => editor(page).evaluate((el) => el.innerHTML.replace(/\u200b/g, ''));
export const send = (page: Page) => page.getByRole('button', { name: 'Send', exact: true }).click();
export const reply = async (page: Page, id = 'lead') => { await openRow(page, id); await page.getByRole('button', { name: 'Reply', exact: true }).click(); await expect(editor(page)).toBeFocused(); };
export const fresh = async (page: Page) => { if (isPhone(page)) await page.getByRole('button', { name: 'Write' }).click(); else await page.keyboard.press('c'); await expect(page.getByRole('combobox', { name: 'To' })).toBeFocused(); };
export const saved = (page: Page) => expect(page.locator('.saved').first()).toHaveText(/^Saved \d/);
export const asked = async (page: Page, what: RegExp) => (await heard(page)).filter((one) => what.test(one.line));
/** The time to undo is over. */
export const later = (page: Page, ms = 11_000) => pass(page, ms);
export const goTo = async (page: Page, place: string) => { if (isPhone(page)) { if (!(await page.locator('.list').count())) await page.getByRole('button', { name: 'Back to the list' }).click(); await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${place}`) }).first().click(); } else await page.locator('.sidebar').getByRole('button', { name: new RegExp(`^${place}`) }).first().click(); };
export const paste = (page: Page, what: { html?: string; text?: string; picture?: string }) => page.evaluate(async ({ html, text, picture }) => {
  const data = new DataTransfer();
  if (html) data.setData('text/html', html);
  if (text) data.setData('text/plain', text);
  if (picture) { const dot = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC'), (one) => one.charCodeAt(0)); data.items.add(new File([dot], picture, { type: 'image/png' })); }
  document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
}, what);
export const file = (name: string, size = 4000, mimeType = 'application/pdf') => ({ name, mimeType, buffer: Buffer.alloc(size, 1) });
export const openSettings = async (page: Page) => { if (isPhone(page)) { await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('button', { name: 'More options' }).click(); } else await page.getByRole('button', { name: /more options/ }).click(); await page.getByRole('menuitem', { name: 'Settings' }).click(); await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toBeFocused(); };
/** The same draft is written on here and, before that is saved, somewhere else. In one go, so that no slow machine comes between. */
export const twoPlaces = async (page: Page, thread = 'lead') => {
  await saved(page); await page.clock.runFor(1000); await editor(page).focus();
  const { id } = (await drafts(page)).find((one) => one.thread === thread)!, mine = ' More of mine.', theirs = '<div>From my phone.</div>';
  if (isReal(page)) { await page.evaluate((words) => document.execCommand('insertText', false, words), mine); await turn(page, 'changeDraft', id, theirs); }
  else await page.evaluate(async ([words, html, of]) => { document.execCommand('insertText', false, words); await Promise.resolve(); window.standIn.turn('changeDraft', of, html); }, [mine, theirs, id] as const);
  await expect(stop(page)).toContainText('This draft was also changed somewhere else.');
};
/** Something out of the commands. In the first moments of a page they are still on their way. */
export const command = async (page: Page, words: string) => { await page.keyboard.press('Control+k'); await expect(page.getByRole('combobox', { name: 'Search commands and mail' })).toBeFocused(); await page.keyboard.type(words); };
