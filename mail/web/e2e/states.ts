import { expect, type Page } from '@playwright/test';
import { isPhone, open, openRow, row, turn } from './page.ts';
import { AGENT_STATES } from './agent-states.ts';
import { DEFT_STATES } from './deft-states.ts';
import { DEFTY_STATES } from './defty-states.ts';
import { DEVICE_STATES } from './device-states.ts';
import { command } from './hand.ts';
import { MORE_STATES } from './more-states.ts';
import { HABIT_STATES } from './habit-states.ts';
import { RULE_STATES } from './rule-states.ts';
import { SECOND_STATES } from './second-states.ts';
import { WHOSE_STATES } from './whose-states.ts';
import { SIGNED_OUT_STATES } from './signed-out-states.ts';
import { WRITE_STATES } from './write-states.ts';

export type State = {
  name: string; query?: string; on?: 'desk' | 'phone'; size?: { width: number; height: number }; go?: (page: Page) => Promise<void>;
  /** Its own way in, in place of the address of the stand-in: `theme` is `light`, `dark` or `system`. */
  by?: (page: Page, site: string, theme: string) => Promise<void>;
  /** The browser itself says something about it, such as a file that did not come. */
  noisy?: true;
};
const press = (...keys: string[]) => async (page: Page) => { for (const key of keys) await page.keyboard.press(key); };
const thread = (id: string, then?: (page: Page) => Promise<void>) => async (page: Page) => { await openRow(page, id); await then?.(page); };
const more = (name: string) => async (page: Page) => { await page.getByRole('button', { name: 'More', exact: true }).last().click(); await page.getByRole('menuitem', { name }).click(); };

const task = async (page: Page) => { await page.getByRole('button', { name: isPhone(page) ? 'Task' : 'Make a task' }).first().click(); await expect(page.getByRole('dialog', { name: 'New task' })).toBeVisible(); };
/** A task, two pages and a file came out of it. One page was deleted in Deft since. */
const linked = async (page: Page) => {
  await task(page); await page.getByRole('button', { name: 'Create task' }).click(); await expect(page.locator('a.chip')).toHaveCount(1);
  for (const [title, audience] of [['What we agreed', 'me'], ['Paper for reports', 'team']] as const) { if (isPhone(page)) await more('Save to Knowledge')(page); else await page.keyboard.press('Shift+S'); await page.locator('#save-title').fill(title); await page.getByLabel('Who reads it').selectOption(audience); await page.locator('.dialog button[type=submit]').click(); await expect(page.locator('a.chip', { hasText: title })).toBeVisible(); }
  await page.evaluate(() => { const [link] = (window.standIn as unknown as { links: { id: string; title: string }[] }).links.filter((one) => one.title === 'What we agreed'); window.standIn.turn('stands', link!.id, 'gone'); });
  await expect(page.locator('.gone-chip')).toBeVisible();
};

/** Every state a person can come to. Pictures and the accessibility check both walk through them. */
export const STATES: State[] = [
  { name: '01-inbox' },
  { name: '02-thread', go: thread('proof') },
  { name: '03-thread-long', go: thread('home') },
  { name: '04-thread-unfolded', on: 'desk', go: thread('home', press(';')) },
  { name: '05-quoted', go: thread('home', async (page) => { await page.getByRole('button', { name: 'Show quoted text' }).click(); await page.getByRole('button', { name: 'Hide quoted text' }).evaluate((el) => el.scrollIntoView({ block: 'center' })); }) },
  { name: '06-invitation', go: thread('walk') },
  { name: '07-invitation-answered', go: thread('walk', async (page) => { await page.getByRole('button', { name: 'Maybe' }).click(); }) },
  { name: '08-mail-with-looks', go: thread('gutter') },
  { name: '09-pictures-shown', go: thread('gutter', async (page) => { await page.getByRole('button', { name: 'Show pictures' }).click(); await page.waitForTimeout(300); }) },
  { name: '10-own-picture', go: thread('lena') },
  { name: '11-sender-warning', go: thread('bank') },
  { name: '12-leave-list', go: thread('gutter', async (page) => { await page.getByRole('button', { name: 'Unsubscribe' }).click(); }) },
  { name: '13-file', go: thread('home', async (page) => { await page.locator('.folded button').last().click(); await page.getByRole('button', { name: /homepage-round-3/ }).click(); await expect(page.locator('.files-stage img')).toBeVisible(); }) },
  { name: '14-not-sent', go: thread('labels') },
  { name: '15-chosen', go: async (page) => { if (isPhone(page)) { await row(page, 'po').locator('[data-main]').click({ delay: 600 }); await row(page, 'lead').locator('[data-main]').click(); } else await press('j', 'x', 'Shift+J', 'Shift+J')(page); await expect(page.locator('.chosen-bar p')).toBeVisible(); } },
  { name: '16-row-hover', on: 'desk', go: async (page) => { await row(page, 'lead').hover(); } },
  { name: '17-snooze', go: thread('proof', async (page) => { await page.getByRole('button', { name: 'Snooze' }).last().click(); }) },
  { name: '18-move', on: 'desk', go: thread('proof', press('v')) },
  { name: '19-label', on: 'desk', go: thread('proof', press('l')) },
  { name: '20-more', go: thread('proof', async (page) => { await page.getByRole('button', { name: 'More', exact: true }).last().click(); }) },
  { name: '21-undo', go: async (page) => { if (isPhone(page)) { await openRow(page, 'proof'); await page.getByRole('button', { name: 'Archive' }).click(); } else await press('j', 'e')(page); await expect(page.locator('.toast')).toBeVisible(); } },
  { name: '22-task', go: thread('home', async (page) => { await page.getByRole('button', { name: isPhone(page) ? 'Task' : 'Make a task' }).first().click(); }) },
  { name: '22b-throw-away', go: thread('home', async (page) => { await page.getByRole('button', { name: isPhone(page) ? 'Task' : 'Make a task' }).first().click(); await page.locator('#task-title').fill('Ask for a cooler grey'); await page.keyboard.press('Escape'); await expect(page.getByRole('dialog', { name: 'Throw it away?' })).toBeVisible(); }) },
  { name: '23-save', go: thread('home', async (page) => { if (isPhone(page)) await more('Save to Knowledge')(page); else await press('Shift+S')(page); }) },
  { name: '24-commands', on: 'desk', go: async (page) => { await command(page, ''); } },
  { name: '25-commands-typed', on: 'desk', go: async (page) => { await command(page, 'in'); } },
  { name: '26-keyboard-map', on: 'desk', go: async (page) => { await press('?')(page); await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible(); } },
  { name: '27-details', on: 'phone', go: thread('home', async (page) => { await page.getByRole('button', { name: 'Show details' }).click(); await expect(page.getByText('messages from them')).toBeVisible(); }) },
  { name: '28-places', go: async (page) => { if (isPhone(page)) await page.getByRole('button', { name: 'Places' }).click(); else await page.getByRole('button', { name: /places and mailboxes/ }).click(); await expect(page.getByRole('dialog')).toBeVisible(); } },
  { name: '28b-labels', go: async (page) => { await page.getByRole('button', { name: isPhone(page) ? 'Places' : /places and mailboxes/ }).click(); await page.getByRole('button', { name: 'Change labels and folders' }).click(); await page.getByRole('button', { name: 'Delete Print' }).click(); await page.getByRole('button', { name: 'Rename Family' }).click(); await expect(page.getByLabel('New name for Family')).toBeFocused(); } },
  { name: '29-mailboxes', on: 'phone', go: async (page) => { await page.getByRole('button', { name: /change mailbox/ }).click(); await expect(page.getByRole('menu')).toBeVisible(); } },
  { name: '30-one-mailbox', on: 'desk', go: press('3') },
  { name: '31-menu-wide', on: 'desk', size: { width: 1440, height: 900 }, go: async (page) => { await page.getByRole('button', { name: 'Wide menu' }).click(); await openRow(page, 'home'); } },
  { name: '32-label-list', on: 'desk', size: { width: 1440, height: 900 }, go: async (page) => { await page.getByRole('button', { name: 'Wide menu' }).click(); await page.getByRole('button', { name: /^Clients/ }).click(); } },
  { name: '33-snoozed', go: async (page) => { if (isPhone(page)) { await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('button', { name: /^Snoozed/ }).click(); } else await press('g', 'b')(page); await expect(row(page, 'snooze1')).toBeVisible(); } },
  { name: '34-drafts', on: 'desk', go: press('g', 'd') },
  { name: '35-scheduled', on: 'desk', go: async (page) => { await page.getByRole('button', { name: /^Scheduled/ }).click(); } },
  { name: '36-nothing-here', on: 'desk', go: async (page) => { await press('g', 'b')(page); await expect(row(page, 'snooze1')).toBeVisible(); await press('Control+a', 'e')(page); await expect(page.getByText('Nothing in Snoozed')).toBeVisible(); } },
  { name: '37-long-list', query: 'rows=5000', go: async (page) => { await page.locator('.rows').evaluate((el) => { el.scrollTop = 9000; }); await page.waitForTimeout(300); } },
  { name: '38-offline', go: async (page) => { await turn(page, 'offline', true); await expect(page.getByText('You are offline.').or(page.getByText('Email does not answer.'))).toBeVisible(); } },
  { name: '39-mailbox-signed-out', query: 'state=expired' },
  { name: '40-mailbox-trouble', on: 'desk', query: 'state=trouble' },
  { name: '41-first-fill', query: 'state=filling&steps=5', go: async (page) => { await expect(page.getByText('Newest first')).toBeVisible(); await page.waitForTimeout(1500); } },
  { name: '42-empty', query: 'state=empty', go: async (page) => { await expect(page.getByText('Your inbox is empty')).toBeVisible(); } },
  { name: '43-new-mail', go: async (page) => { await page.locator('.rows').evaluate((el) => { el.scrollTop = 300; }); await page.waitForTimeout(100); await turn(page, 'arrive'); await expect(page.getByRole('button', { name: '1 new' })).toBeVisible(); } },
  { name: '44-colleague-writes', query: 'state=writing', go: thread('po', async (page) => { await expect(page.getByText('writing a reply')).toBeVisible(); }) },
  { name: '45-refused-change', go: async (page) => { await page.evaluate(() => { window.standIn.refuseNext = { text: 'Accounts is read only for you.', fix: 'Ask Tomás for more.' }; }); if (isPhone(page)) { await openRow(page, 'po'); await page.getByRole('button', { name: 'Archive' }).click(); } else await press('j', 'e')(page); await expect(page.getByText('Accounts is read only')).toBeVisible(); } },
  { name: '46-restored', go: async (page) => { await turn(page, 'offline', true); await page.waitForTimeout(150); await page.evaluate(() => document.querySelector<HTMLElement>('.row[data-row="po"] [data-main]')!.click()); await page.waitForTimeout(200); if (isPhone(page)) await page.getByRole('button', { name: 'Archive' }).click(); else await page.keyboard.press('e'); await turn(page, 'restore'); await turn(page, 'offline', false); await expect(page.getByText('brought back from a backup')).toBeVisible({ timeout: 40_000 }); } },
  { name: '47-text-not-here', go: async (page) => { await turn(page, 'offline', true); await page.evaluate(() => { location.hash = '#/t/arch4'; }); await expect(page.getByText('is not on this device')).toBeVisible(); } },
  { name: '49-sign-in', query: 'state=signed-out', go: async (page) => { await expect(page.getByRole('button', { name: 'Sign in with Deft' })).toBeVisible(); } },
  { name: '50-session-ended', go: async (page) => { await page.waitForTimeout(300); await turn(page, 'signOutAll', 'ended'); await expect(page.getByText('Welcome back, Ines')).toBeVisible(); } },
  { name: '51-refused-by-deft', go: async (page) => { await page.waitForTimeout(300); await turn(page, 'signOutAll', 'refused'); await expect(page.getByText('You cannot use Email here any more')).toBeVisible(); } },
  { name: '52-sign-out', on: 'desk', go: async (page) => { await turn(page, 'offline', true); await page.waitForTimeout(150); await press('j', 'e')(page); await page.getByRole('button', { name: /more options/ }).click(); await page.getByRole('menuitem', { name: 'Sign out' }).click(); } },
  { name: '52b-sign-out-note', go: thread('proof', async (page) => {
    if (isPhone(page)) await page.getByRole('button', { name: 'Show details' }).click();
    await page.getByRole('textbox', { name: 'Private note' }).fill('He always pays late.');
    if (isPhone(page)) { await page.getByRole('button', { name: 'Close', exact: true }).click(); await page.getByRole('button', { name: 'Back to the list' }).click(); await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'More options' }).click(); } else await page.getByRole('button', { name: /more options/ }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click(); await expect(page.getByRole('dialog').getByRole('alert')).toContainText('private note');
  }) },
  { name: '53-one-column', on: 'desk', size: { width: 760, height: 800 }, go: thread('home') },
  { name: '54-small-phone', on: 'phone', size: { width: 320, height: 640 }, go: thread('home') },
  { name: '56-task-quoted', go: thread('home', async (page) => { await task(page); await page.getByLabel('Quote the mail').check(); }) },
  { name: '57-task-without-deft', query: 'away', go: thread('home', async (page) => { await task(page); await expect(page.getByText('Deft cannot be reached right now.')).toBeVisible(); }) },
  { name: '58-event', go: thread('walk', async (page) => { await page.getByRole('button', { name: 'Put it in my calendar' }).click(); }) },
  { name: '59-event-asks', query: 'asks', go: thread('proof', async (page) => { await more('Make an event')(page); await expect(page.getByText('To put events in your calendar')).toBeVisible(); }) },
  { name: '60-file-asks', query: 'asks', go: thread('proof', async (page) => { await page.getByRole('button', { name: /report-proof/ }).click(); await page.getByRole('button', { name: 'Save to Drive' }).click(); await expect(page.getByText('To save files')).toBeVisible(); }) },
  { name: '61-links', go: thread('proof', async (page) => { await linked(page); if (isPhone(page)) await page.getByRole('button', { name: 'Show details' }).click(); }) },
  { name: '55-small-phone-list', on: 'phone', size: { width: 320, height: 640 } },
  ...WRITE_STATES, ...HABIT_STATES, ...RULE_STATES, ...WHOSE_STATES, ...AGENT_STATES, ...DEFT_STATES, ...DEFTY_STATES, ...MORE_STATES, ...DEVICE_STATES, ...SECOND_STATES, ...SIGNED_OUT_STATES,
];
/** Brings a page into this state. */
export async function enter(state: State, page: Page, site: string, theme: string): Promise<void> {
  if (state.size) await page.setViewportSize(state.size);
  if (state.by) await state.by(page, site, theme); else await open(page, `theme=${theme}&${state.query ?? ''}`);
  await state.go?.(page);
  // The parts beside the list come a moment after it, and so do the rows for what is written.
  await expect(page.locator('.reader:empty, .rail > .skeleton, .rows > :only-child')).toHaveCount(0);
}
export const fits = (state: State, phone: boolean) => !state.on || (state.on === 'phone') === phone;
