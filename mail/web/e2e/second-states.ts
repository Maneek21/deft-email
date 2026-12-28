/** What the second day brought: an answer that archives, a time that is typed, a muted thread, rows on their way, the box over the list and the next thread. Pictures and the accessibility check walk through them with the others. */
import { expect, type Page } from '@playwright/test';
import { command, editor, goTo, openSettings, reply, toasts } from './hand.ts';
import { isPhone, openRow, row } from './page.ts';
import type { State } from './states.ts';

type Go = (page: Page) => Promise<void>;
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
/** The switch in the preferences. */
export const alwaysArchive: Go = async (page) => {
  await openSettings(page);
  await page.getByRole('group', { name: 'Archive a thread when I answer it' }).getByText('On', { exact: true }).click();
  await button(page, isPhone(page) ? 'Back to your mail' : 'Close the settings').click();
};
export const mute = async (page: Page, id: string) => { await openRow(page, id); if (isPhone(page)) { await button(page, 'More').click(); await page.getByRole('menuitem', { name: 'Mute' }).click(); } else await page.keyboard.press('m'); await expect(toasts(page)).toContainText('Muted.'); };
export const field = (page: Page) => page.getByRole('textbox', { name: 'Type a time, such as fri 9' });
const typed = (words: string): Go => async (page) => { await openRow(page, 'proof'); if (isPhone(page)) await button(page, 'Snooze').click(); else await page.keyboard.press('b'); await field(page).fill(words); await field(page).focus(); };
const answered = (once: string): Go => async (page) => { await reply(page); await page.keyboard.type('Thursday at 10 works.'); await button(page, 'Send later').click(); await expect(button(page, once)).toBeVisible(); };
export const nav = (page: Page, name: string | RegExp) => page.getByRole('navigation', { name: /laces/ }).getByRole('button', { name }).first();
/** The menu can still move while the pointer is on its way: then it goes after it, as a hand does. */
export const hold = async (page: Page, over: ReturnType<typeof nav>) => {
  for (let still = 0; still < 2;) {
    await over.scrollIntoViewIfNeeded();
    const to = (await over.boundingBox())!;
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 6 });
    await page.waitForTimeout(80);
    still = Math.abs((await over.boundingBox())!.y - to.y) < 2 ? still + 1 : 0;
  }
};
/** Takes a row, and holds it over what is given. */
export const take = async (page: Page, id: string, over?: ReturnType<typeof nav>) => {
  const from = (await row(page, id).boundingBox())!;
  await page.mouse.move(from.x + 90, from.y + from.height / 2); await page.mouse.down(); await page.mouse.move(from.x + 104, from.y + from.height / 2 + 4, { steps: 3 });
  await expect(page.locator('.drag-card')).toBeVisible();
  if (over) await hold(page, over);
};

export const SECOND_STATES: State[] = [
  { name: 's01-send-and-archive-once', go: answered('Send and archive') },
  { name: 's02-keep-it-once', go: async (page) => { await alwaysArchive(page); await answered('Send, keep in the inbox')(page); } },
  { name: 's03-always-archive', go: async (page) => { await alwaysArchive(page); await openRow(page, 'proof'); if (isPhone(page)) { await button(page, 'More').click(); await page.getByRole('menuitem', { name: 'Reply all' }).click(); } else await page.keyboard.press('a'); await expect(editor(page)).toBeFocused(); await page.keyboard.type('It is good to print.'); await expect(button(page, 'Send and archive')).toBeVisible(); } },
  { name: 's04-sending-and-archiving', go: async (page) => { await answered('Send and archive')(page); await button(page, 'Send and archive').click(); await expect(toasts(page)).toContainText('Sending and archiving'); } },
  { name: 's05-archived-later', go: async (page) => { await alwaysArchive(page); await answered('Send, keep in the inbox')(page); await button(page, /^Tomorrow morning/).click(); await expect(page.locator('.delivery').first()).toContainText('and this thread is archived'); } },
  { name: 's06-muted', go: async (page) => { await mute(page, 'ravi'); await page.evaluate(() => { location.hash = '#/t/ravi'; }); await expect(page.locator('.thread-head')).toContainText('Muted'); } },
  { name: 's07-muted-found', go: async (page) => { await mute(page, 'ravi'); await page.waitForFunction(() => (window.standIn as unknown as { threads: Map<string, { muted?: boolean }> }).threads.get('ravi')?.muted); if (isPhone(page)) await button(page, 'Search').click(); else await page.keyboard.press('/'); await page.keyboard.type('is:muted'); await expect(row(page, 'ravi')).toContainText('Muted'); } },
  { name: 's08-time-typed', go: typed('fri 9') },
  { name: 's09-time-with-the-ready-ones', go: typed('mon') },
  { name: 's10-time-not-understood', go: typed('soon') },
  { name: 's11-box-over-the-list', on: 'desk', go: async (page) => { await page.getByRole('heading', { name: 'Inbox' }).hover(); await expect(page.locator('.head-check')).toHaveCSS('opacity', '1'); } },
  { name: 's12-more-than-is-here', on: 'desk', query: 'rows=2500', go: async (page) => { await command(page, 'All mail'); await page.keyboard.press('Enter'); await page.getByRole('heading', { name: 'All mail' }).hover(); await page.getByRole('checkbox', { name: 'Choose all' }).click(); await expect(page.locator('.chosen-bar p')).toHaveText(/^\d+ of 2,\d+ chosen$/); } },
  { name: 's13-dragged', on: 'desk', go: (page) => take(page, 'proof', nav(page, 'Archive')) },
  { name: 's14-dragged-in-the-wide-menu', on: 'desk', go: async (page) => { await button(page, 'Wide menu').click(); await expect(nav(page, 'More')).toBeVisible(); await row(page, 'proof').hover(); await row(page, 'proof').getByRole('checkbox').check(); await row(page, 'ravi').getByRole('checkbox').check(); await take(page, 'ravi', nav(page, /^Print/)); } },
  { name: 's15-dragged-into-all-places', on: 'desk', go: async (page) => { await take(page, 'proof', nav(page, 'All places, mailboxes and labels')); await page.clock.runFor(600); const places = page.getByRole('dialog', { name: 'Places' }); await expect(places).toBeVisible(); await hold(page, places.getByRole('button', { name: /^Archive/ })); } },
  { name: 's16-next-one', on: 'phone', go: async (page) => { await openRow(page, 'proof'); await page.locator('.next-row').scrollIntoViewIfNeeded(); } },
  { name: 's17-last-one', on: 'phone', go: async (page) => { await goTo(page, 'Snoozed'); await page.locator('.row[data-row] [data-main]').last().click(); await expect(page.locator('.next-row')).toContainText('That was the last one'); } },
  { name: 's18-task-with-a-way-back', go: async (page) => { await openRow(page, 'proof'); await button(page, isPhone(page) ? 'Task' : 'Make a task').first().click(); await page.getByLabel('Quote the mail').check(); } },
];
