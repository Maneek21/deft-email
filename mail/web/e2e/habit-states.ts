/** Waiting for an answer, saved replies, and whose name others see. Pictures and the accessibility check walk through them with the others. */
import { expect, type Page } from '@playwright/test';
import { editor, fresh, goTo, openSettings, reply } from './hand.ts';
import { isPhone, openRow, row, turn } from './page.ts';
import type { State } from './states.ts';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
const REMIND = 'Remind me if nobody answers';
const item = (page: Page, name: string | RegExp) => page.getByRole('menuitem', { name }).or(page.getByRole('dialog', { name: REMIND }).getByRole('button', { name }));
const words = async (page: Page) => { await reply(page); await page.keyboard.type('Dear Mr. Stone,\n\nWould Thursday suit you?'); };
/** While writing: in how many days one is told. */
export const pickRemind = async (page: Page, when: string | RegExp = /In three days/) => { await button(page, REMIND).click(); await item(page, when).click(); };
export const openReplies = async (page: Page) => { if (await button(page, 'Saved replies').isVisible()) await button(page, 'Saved replies').click(); else { await button(page, 'More tools').click(); await page.getByRole('menuitem', { name: 'Saved replies' }).click(); } await expect(page.getByRole('menu', { name: 'Saved replies' })).toBeVisible(); };
const inSettings = async (page: Page) => { await openSettings(page); await page.locator('#set-replies').scrollIntoViewIfNeeded(); await expect(page.locator('.kept-reply')).toHaveCount(3); };
const ofBox = async (page: Page, name: string) => { await openSettings(page); await page.locator('.set-box-head', { hasText: name }).click(); await page.getByRole('group', { name: 'Name that others see' }).scrollIntoViewIfNeeded(); };

export const HABIT_STATES: State[] = [
  { name: 'h01-remind-choose', go: async (page) => { await words(page); await button(page, REMIND).click(); await expect(page.getByRole('dialog', { name: REMIND })).toBeVisible(); } },
  { name: 'h02-remind-chosen', go: async (page) => { await words(page); await pickRemind(page); await expect(page.locator('.remind-line')).toContainText('three days after it goes'); } },
  { name: 'h03-remind-change', go: async (page) => { await words(page); await pickRemind(page); await button(page, REMIND).click(); await expect(item(page, 'Do not remind me')).toBeVisible(); } },
  { name: 'h04-remind-on-thread', go: async (page) => { await openRow(page, 'quote'); if (isPhone(page)) { await button(page, 'More').last().click(); await page.getByRole('menuitem', { name: REMIND }).click(); } else await page.keyboard.press('w'); await expect(page.getByRole('dialog', { name: REMIND })).toBeVisible(); } },
  { name: 'h05-thread-waits', go: async (page) => { await turn(page, 'waitHere', 'quote', 1, 70); await openRow(page, 'quote'); await expect(page.locator('.wait-chip')).toBeVisible(); } },
  { name: 'h06-came-back', go: async (page) => { await turn(page, 'waitHere', 'quote', 4, 0); await expect(row(page, 'quote')).toContainText('Nobody has answered since'); } },
  { name: 'h07-came-back-open', go: async (page) => { await turn(page, 'waitHere', 'quote', 4, 0, 'automatic'); await openRow(page, 'quote'); await expect(page.locator('.wait-chip')).toContainText('Only an automatic reply since'); } },
  { name: 'h08-waiting-list', go: async (page) => { await turn(page, 'waitHere', 'quote', 1, 70); await turn(page, 'waitHere', 'three', 4, 20); await turn(page, 'waitHere', 'harbour', 5, 100); await goTo(page, 'Waiting'); await expect(page.locator('.row')).toHaveCount(3); } },
  { name: 'h09-waiting-list-change', go: async (page) => { await turn(page, 'waitHere', 'quote', 1, 70); await goTo(page, 'Waiting'); await openRow(page, 'quote'); await page.locator('.wait-chip').click(); await expect(page.getByRole('dialog', { name: REMIND })).toBeVisible(); } },
  { name: 'h10-waiting-list-empty', go: async (page) => { await goTo(page, 'Waiting'); await expect(page.getByText('You are not waiting for an answer')).toBeVisible(); } },
  { name: 'h11-saved-replies', go: async (page) => { await words(page); await openReplies(page); } },
  { name: 'h12-slash', go: async (page) => { await reply(page); await page.keyboard.type('Dear Mr. Stone,\n/'); await expect(page.getByRole('listbox', { name: 'Saved replies' })).toBeVisible(); } },
  { name: 'h13-reply-in-the-text', go: async (page) => { await reply(page); await page.keyboard.type('/a time'); await expect(page.getByRole('option')).toHaveCount(1); await page.keyboard.press('Enter'); await expect(editor(page)).toContainText('Shall we talk it over?'); } },
  { name: 'h14-save-as-reply', go: async (page) => { await words(page); await openReplies(page); await page.getByRole('menuitem', { name: 'Save as reply' }).click(); await expect(page.getByRole('dialog', { name: 'Save as reply' })).toBeVisible(); await page.getByRole('textbox', { name: 'Name', exact: true }).fill('A call on Thursday'); } },
  { name: 'h15-commands-while-writing', on: 'desk', go: async (page) => { await words(page); await page.keyboard.press('Control+k'); await expect(page.getByRole('option', { name: /Thank you/ })).toBeVisible(); } },
  { name: 'h16-replies-in-settings', go: inSettings },
  { name: 'h17-reply-changed', go: async (page) => { await inSettings(page); await button(page, 'Change A time to meet').click(); await expect(page.getByRole('textbox', { name: 'Text' })).toContainText('Shall we talk'); } },
  { name: 'h18-reply-new', go: async (page) => { await inSettings(page); await button(page, 'New saved reply').click(); await expect(page.getByLabel('Who can use it')).toBeVisible(); await page.locator('.kept-new').scrollIntoViewIfNeeded(); } },
  { name: 'h19-reply-deleted', go: async (page) => { await inSettings(page); await button(page, 'Delete Thank you').click(); await expect(page.locator('.toast')).toContainText('is deleted'); } },
  { name: 'h20-name-to-choose', go: (page) => ofBox(page, 'hello@') },
  { name: 'h21-name-of-the-mailbox', go: async (page) => { await ofBox(page, 'hello@'); await page.getByRole('radio', { name: 'Hello' }).check({ force: true }); await expect(page.getByText('they see “Hello”')).toBeVisible(); } },
  { name: 'h22-others-see', go: async (page) => { await fresh(page); await page.getByLabel('From').selectOption({ label: 'hello@saltmarsh.example' }); await expect(page.locator('.from-name')).toContainText('Others see Ines Marlow'); } },
  { name: 'h24-day-too-early', go: async (page) => {
    await words(page); await button(page, REMIND).click(); await page.locator('#pick-time').fill('2026-12-10T09:00'); await page.getByRole('dialog', { name: REMIND }).getByRole('button', { name: 'Remind me', exact: true }).click();
    await button(page, 'Send later').click(); await page.locator('#pick-time').fill('2026-12-14T09:00'); await page.getByRole('dialog', { name: 'Send later' }).getByRole('button', { name: 'Send', exact: true }).click();
    await expect(button(page, 'Choose another day')).toBeVisible();
  } },
  { name: 'h23-sent-by', go: async (page) => { await openRow(page, 'college'); await page.locator('.folded button').last().click(); await expect(page.getByText(/Sent by/).first()).toBeVisible(); } },
];
