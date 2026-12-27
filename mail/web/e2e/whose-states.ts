/** Whose a thread is. Pictures and the accessibility check walk through these with the others. */
import { expect, type Page } from '@playwright/test';
import { command, goTo, openSettings, toasts } from './hand.ts';
import { isPhone, openRow, turn } from './page.ts';
import { ALWAYS, fromThread, ruleWindow, tried } from './rule-states.ts';
import type { State } from './states.ts';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }), item = (page: Page, name: string | RegExp) => page.locator('.menu').getByRole('menuitem', { name }).or(page.locator('.menu').getByRole('button', { name })), option = (page: Page, name: string) => page.getByRole('option').filter({ hasText: name });
/** Some have some of it. */
const shared = async (page: Page) => { await turn(page, 'gives', 'tomas', ['po', 'college'], 'tomas'); await turn(page, 'gives', 'hanne', ['lead'], 'hanne'); await turn(page, 'gives', 'tomas', ['fennel'], 'bea'); };
const mine = async (page: Page, ids: string[]) => { await turn(page, 'gives', 'ines', ids, 'ines'); }, giving = async (page: Page) => { await shared(page); await openRow(page, 'lead'); await page.locator('.has-chip').click(); await expect(page.getByRole('dialog', { name: 'Give to' })).toBeVisible(); };
const forHanne = async (page: Page) => { await fromThread(page, 'lead'); await button(page, 'Do more with it').click(); await item(page, 'Give to').click(); await item(page, 'Hanne Vik').click(); await tried(page); };
const lost = async (page: Page) => { await forHanne(page); await button(page, 'Always do this').click(); await expect(ruleWindow(page, ALWAYS)).toHaveCount(0); await turn(page, 'shareWith', 'hello', 'hanne', null); if (isPhone(page)) await button(page, 'Back to the list').click(); await openSettings(page); await page.locator('#set-rules').scrollIntoViewIfNeeded(); await expect(page.locator('.kept-rule')).toContainText('may not answer in this mailbox any more'); };

export const WHOSE_STATES: State[] = [
  { name: 'w01-rows', go: async (page) => { await shared(page); await mine(page, ['noor']); await expect(page.locator('.row-has').first()).toBeVisible(); } },
  { name: 'w02-give', go: giving },
  { name: 'w03-give-typed', go: async (page) => { await giving(page); await page.getByRole('combobox', { name: 'A name' }).fill('to'); await expect(page.getByRole('option')).toHaveCount(1); } },
  { name: 'w04-give-none', go: async (page) => { await giving(page); await page.getByRole('combobox', { name: 'A name' }).fill('zebra'); await expect(page.getByText('Nobody of that name may answer')).toBeVisible(); } },
  { name: 'w05-given', go: async (page) => { await giving(page); await option(page, 'Priya').click(); await expect(toasts(page)).toContainText('Priya has it now.'); } },
  { name: 'w06-note', go: async (page) => { await giving(page); await option(page, 'Priya').click(); await button(page, 'Add a note').click(); await expect(page.locator('#team-note')).toHaveValue('@Priya '); } },
  { name: 'w07-mine', go: async (page) => { await mine(page, ['po', 'lead', 'tax', 'snooze1']); await goTo(page, 'Given to me'); await expect(page.getByText('Not in the inbox')).toBeVisible(); } },
  { name: 'w08-mine-none', go: async (page) => { await goTo(page, 'Given to me'); await expect(page.getByText('Nobody has given you anything')).toBeVisible(); } },
  { name: 'w09-nobody', go: async (page) => { await shared(page); await goTo(page, 'Nobody has it'); await expect(page.locator('.row[data-row]').first()).toBeVisible(); } },
  { name: 'w10-chosen', go: async (page) => { await goTo(page, 'Nobody has it'); for (const i of [0, 1, 2]) await page.locator('.row[data-row] input').nth(i).dispatchEvent('click'); await expect(button(page, 'Give to').first()).toBeVisible(); } },
  { name: 'w11-heard', go: async (page) => { await turn(page, 'gives', 'tomas', ['lead'], 'ines'); await expect(toasts(page)).toContainText('Tomás gave you: New website for a law firm'); } },
  { name: 'w12-with', go: async (page) => { if (isPhone(page)) await button(page, 'Search').click(); else await page.keyboard.press('/'); await page.getByRole('searchbox', { name: 'Search mail' }).fill('with:'); await expect(page.getByRole('group', { name: 'People' })).toContainText('You have it'); } },
  { name: 'w13-rule-whom', go: async (page) => { await fromThread(page, 'lead'); await button(page, 'Do more with it').click(); await item(page, 'Give to').click(); await expect(item(page, 'Hanne Vik')).toBeVisible(); } },
  { name: 'w14-rule', go: forHanne },
  { name: 'w15-rule-lost', go: lost },
  { name: 'w16-rule-change', go: async (page) => { await lost(page); await button(page, 'Change this rule').click(); await expect(page.locator('.rule-form')).toContainText('Choose somebody else.'); } },
  { name: 'w17-ruled', go: async (page) => { await forHanne(page); await button(page, 'Always do this').click(); await turn(page, 'mailFrom', 'again', 'henrik', 'A second website'); await openRow(page, 'again'); await expect(page.locator('.ruled')).toContainText('gave it to Hanne Vik'); } },
  { name: 'w18-commands', on: 'desk', go: async (page) => { await openRow(page, 'lead'); await command(page, 'assign'); await expect(option(page, 'Take it')).toBeVisible(); } },
];
