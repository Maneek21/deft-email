/** Asking Defty about the open thread: the panel before the first press, while Defty writes, with each kind of answer and each no, and beside a reply. */
import { expect, type Page } from '@playwright/test';
import { google } from './agent-states.ts';
import { composer, reply } from './hand.ts';
import { isPhone, openRow, turn } from './page.ts';
import type { State } from './states.ts';

type Defty = Window['standIn']['defty'];
export const panel = (page: Page) => page.getByRole('region', { name: 'Defty' });
/** What the made-up Deft and its AI do next. */
export const say = (page: Page, how: Partial<Defty>) => page.evaluate((how) => { Object.assign(window.standIn.defty, how); }, how);
export const asked = (page: Page) => page.evaluate(() => window.standIn.defty.asked);
export const ask = async (page: Page, thread = 'home') => { await openRow(page, thread); await page.getByRole('button', { name: 'Ask Defty' }).click(); await expect(panel(page)).toContainText('text goes to'); return panel(page); };
const press = async (page: Page, name: string, text = '') => { if (text) await panel(page).getByLabel('What should Defty do?').fill(text); await panel(page).getByRole('button', { name, exact: true }).click(); };
/** The words of each no, as the server has them (server/deft/defty.ts). */
export const NOES = {
  off: { status: 409, code: 'defty-off', text: 'Asking Defty is switched off in your workspace.', fix: 'An owner or admin can turn it on in Deft, in Settings > AI.' },
  'no-provider': { status: 409, code: 'defty-off', text: 'Your workspace has no AI provider that Defty can use.', fix: 'An owner or admin can add one in Deft, in Settings > AI.' },
  guest: { status: 403, code: 'defty-guest', text: 'Guests can not ask Defty.', fix: 'Ask a member of the workspace to do it.' },
  busy: { status: 409, code: 'defty-busy', text: 'Defty is still at work on your last question.', fix: 'Try again in a minute.' },
  day: { status: 409, code: 'defty-day', text: 'You have asked Defty as often as one person can in one day.', fix: 'You can ask again tomorrow.', at: Date.parse('2026-12-09T00:00:00+01:00') },
  refused: { status: 409, code: 'defty-provider', text: "Your workspace's AI provider refused the question (402).", fix: 'Its credit may be used up. Tell an owner or admin of your workspace.' },
  silent: { status: 409, code: 'defty-silent', text: "Your workspace's AI took too long or could not be reached.", fix: 'Try again in a few minutes.' },
  lost: { status: 502, code: 'defty-lost', text: 'The answer was lost, and it may have cost something.', fix: 'Ask again?' },
  needs: { status: 403, code: 'needs-defty', text: 'Deft must first allow Email to ask Defty.', fix: 'Give the permission in Deft, then try again.' },
} as const;
const state = (name: string, go: (page: Page) => Promise<void>, more: Partial<State> = {}): State => ({ name: `y${name}`, query: 'defty', go, ...more });

export const DEFTY_STATES: State[] = [
  state('01-defty', async (page) => { await ask(page); }),
  state('02-defty-one-message', async (page) => { await ask(page, 'lead'); }),
  state('03-defty-asks-first', async (page) => { await ask(page); await expect(panel(page)).toContainText('one more permission'); }, { query: 'defty&asks' }),
  state('04-defty-google', async (page) => { await google(page); await ask(page); await expect(panel(page)).toContainText('From 1 February 2027'); }),
  state('05-defty-writes', async (page) => { await say(page, { hold: true }); await ask(page); await press(page, 'Draft a reply', 'Say yes, and propose Friday'); await expect(panel(page).getByRole('button', { name: 'Stop' })).toBeVisible(); }),
  state('06-defty-agreed', async (page) => { await ask(page); await press(page, 'What was agreed?'); await expect(panel(page)).toContainText('Check it in the mail.'); }),
  state('07-defty-answers', async (page) => { await say(page, { says: 'She wrote that the paint costs 400, and that she needs it by Friday.', notes: ['Read 12 of 40 messages.', "Some words in Ana's mail may be hidden from you. Defty read them too."] }); await ask(page); await press(page, 'Ask', 'What does it cost?'); await expect(panel(page)).toContainText('Read 12 of 40 messages.'); }),
  state('08-defty-draft', async (page) => { await ask(page); await press(page, 'Draft a reply', 'Say yes'); await expect(composer(page)).toContainText('Written by Defty. Read it before you send it.'); }),
  state('09-defty-draft-notes', async (page) => { await say(page, { notes: ['Read 12 of 40 messages.', "Only the first part of Ana's mail was read."] }); await ask(page); await press(page, 'Draft a reply'); await expect(panel(page)).toContainText('Your draft is below.'); await expect(composer(page)).toBeVisible(); }),
  state('10-defty-beside-a-reply', async (page) => {
    await reply(page, 'home'); await page.keyboard.type('Dear Amara, I will look at it');
    // On a phone the editor has the whole screen, and it is put away to get to the button.
    if (isPhone(page)) { await page.getByRole('button', { name: 'Close, keep as draft' }).click(); }
    await page.getByRole('button', { name: 'Ask Defty' }).click(); await press(page, 'Draft a reply'); await expect(panel(page).getByRole('button', { name: 'Put it into my reply' })).toBeVisible();
  }),
  state('11-defty-newer-mail', async (page) => { await say(page, { newer: 'Ana' }); await ask(page); await press(page, 'Draft a reply'); await expect(panel(page)).toContainText('latest mail'); }),
  state('12-defty-offline', async (page) => { await ask(page); await turn(page, 'offline', true); await page.evaluate(() => dispatchEvent(new Event('offline'))); await expect(panel(page)).toContainText('Defty needs a connection.'); }),
  state('13-defty-moved', async (page) => { await ask(page); await say(page, { place: { provider: 'another address your workspace chose', to: 'place-2' } }); await press(page, 'What was agreed?'); await expect(panel(page)).toContainText('goes to another address your workspace chose.'); }),
  ...Object.entries(NOES).map(([name, no], i) => state(`${20 + i}-defty-no-${name}`, async (page) => { await say(page, { no: { ...no } }); await ask(page); await press(page, 'Draft a reply'); await expect(panel(page).getByRole('alert')).toContainText(no.text); })),
];
