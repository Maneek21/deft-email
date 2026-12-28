/** What the link to Deft says, and who may do what in a mailbox. Pictures, the accessibility check and the check of sizes walk through them with the others. */
import { expect, type Page } from '@playwright/test';
import { openSettings } from './hand.ts';
import { isPhone, openRow, put, turn } from './page.ts';
import type { State } from './states.ts';

type Go = (page: Page) => Promise<void>;
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
export const newTask = async (page: Page) => { await button(page, isPhone(page) ? 'Task' : 'Make a task').first().click(); await expect(page.getByRole('dialog', { name: 'New task' })).toBeVisible(); };
export const lose = (page: Page, how: 'made' | 'not made' | 'too much since') => put(page, { loseDeft: how });
export const notKnown = (page: Page) => page.locator('.unsure');
/** The answer of Deft is lost, and with it whether the task is there. */
export const lostTask = async (page: Page, how: 'made' | 'not made' | 'too much since' = 'not made', id = 'proof') => { await openRow(page, id); await lose(page, how); await newTask(page); await button(page, /^Create task/).click(); await expect(notKnown(page)).toBeVisible(); };
const file: Go = async (page) => { await openRow(page, 'proof'); await button(page, /report-proof/).click(); await expect(page.locator('.files-stage')).toBeVisible(); };
/** The mailbox in the settings, unfolded. */
export const inSettings = async (page: Page, name: string) => { await openSettings(page); await page.locator('.set-box').filter({ has: page.getByText(name, { exact: true }) }).getByRole('button', { expanded: false }).click(); };
export const list = (page: Page) => page.getByRole('dialog', { name: /^Who uses/ });
export const people = async (page: Page, name: string) => { await inSettings(page, name); await page.getByRole('group', { name: 'People' }).getByRole('button').click(); await expect(list(page).getByRole('list', { name: 'People' })).toBeVisible(); };
/** This person is one of several in the mailbox, with this right. */
export const mayOnly = (page: Page, box: string, may: string) => turn(page, 'shareWith', box, 'ines', may);

export const DEFT_STATES: State[] = [
  { name: '120-not-known', go: async (page) => { await lostTask(page); await page.clock.fastForward(9000); await expect(page.locator('.toast')).toHaveCount(0); } },
  { name: '132-not-to-find', go: async (page) => { await lostTask(page, 'too much since'); await page.clock.fastForward(9000); await expect(page.locator('.toast')).toHaveCount(0); } },
  { name: '134-refused', go: async (page) => { await openRow(page, 'proof'); await put(page, { refuseNext: { text: 'This project is closed.', fix: 'Ask Tomás for another one.', of: 'makeTask' } }); await newTask(page); await button(page, /^Create task/).click(); await expect(notKnown(page)).toBeVisible(); await page.clock.fastForward(9000); await expect(page.locator('.toast')).toHaveCount(0); } },
  { name: '135-refused-anew', go: async (page) => { await lostTask(page, 'too much since'); await button(page, 'It is missing, make it anew').click(); await put(page, { refuseNext: { text: 'This project is closed.', fix: 'Ask Tomás for another one.', of: 'makeTask' } }); await button(page, /^Create task/).click(); await expect(notKnown(page)).toContainText('The new one was not saved'); await page.clock.fastForward(9000); await expect(page.locator('.toast')).toHaveCount(0); } },
  { name: '133-project-while-away', go: async (page) => { await put(page, { moreProjects: true }); await openRow(page, 'proof'); await newTask(page); await put(page, { deftAway: true }); await page.getByLabel('Find another project').fill('harb'); await expect(page.getByText('so nobody knows whether there is a project')).toBeVisible(); } },
  { name: '121-many-projects', go: async (page) => { await put(page, { moreProjects: true }); await openRow(page, 'proof'); await newTask(page); await page.getByLabel('Find another project').fill('harb'); await expect(page.getByText('One project fits')).toBeVisible(); } },
  { name: '122-file-first-time', go: async (page) => { await file(page); await expect(page.getByText('Files from mail')).toBeVisible(); } },
  { name: '123-file-not-known', go: async (page) => { await file(page); await lose(page, 'not made'); await button(page, 'Save to Drive').click(); await expect(button(page, 'Save it once more').first()).toBeVisible(); await page.clock.fastForward(9000); await expect(page.locator('.toast')).toHaveCount(0); } },
  { name: '124-share-in-settings', go: (page) => inSettings(page, 'Hello') },
  { name: '125-share-first', go: (page) => people(page, 'Ines') },
  { name: '126-share-list', go: (page) => people(page, 'Hello') },
  { name: '127-share-find', go: async (page) => { await people(page, 'Ines'); await page.getByLabel('Add somebody of your workspace').fill('a'); await expect(list(page).getByRole('list', { name: 'People with this name' })).toBeVisible(); } },
  { name: '128-share-chosen', go: async (page) => { await people(page, 'Ines'); await page.getByLabel('Add somebody of your workspace').fill('to'); await list(page).getByRole('button', { name: /^Tom/ }).click(); await expect(button(page, /^Share it with/)).toBeFocused(); } },
  { name: '129-share-nobody', go: async (page) => { await people(page, 'Hello'); await page.getByLabel('Add somebody of your workspace').fill('zebra'); await expect(page.getByText('Nobody with this name can be added.')).toBeInViewport(); } },
  { name: '130-share-not-mine', go: async (page) => { await mayOnly(page, 'hello', 'read'); await people(page, 'Hello'); } },
  { name: '131-share-changed-meanwhile', go: async (page) => { await people(page, 'Hello'); await page.evaluate(() => { const { standIn } = window; const real = standIn.fetch.bind(standIn); standIn.fetch = (async (...args: Parameters<typeof real>) => { if (/PUT/.test(String(args[1]?.method))) { standIn.fetch = real; standIn.turn('shareWith', 'hello', 'jonas', 'read'); } return real(...args); }) as typeof real; }); await list(page).getByRole('combobox').first().selectOption('read'); await expect(list(page).getByRole('alert')).toBeVisible(); } },
];
