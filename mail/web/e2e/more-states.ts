/** States beside the usual way: odd mail, empty places, waiting, messages, menus, what is broken, and the page inside of Deft. */
import { expect, type Page } from '@playwright/test';
import { command, composer, editor, file, fresh, openSettings, paste, reply, send, stop, toasts } from './hand.ts';
import { bring, FORTY, wait } from './odd-mail.ts';
import { DAY, heard, isPhone, openRow, row, settled, turn } from './page.ts';
import type { State } from './states.ts';

type Go = (page: Page) => Promise<void>;
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
/** One of the odd mails, open. */
const odd = (id: string, then?: Go): Go => async (page) => { await bring(page, id); await openRow(page, id); await then?.(page); };
const more = async (page: Page, name: string) => { await button(page, 'More').last().click(); await page.getByRole('menuitem', { name }).click(); };
/** The server has answered what was done to a thread. What it refuses later is the last of these. */
const reached = async (page: Page, what: string) => { await expect.poll(async () => (await heard(page)).some((one) => one.body?.do === what)).toBe(true); await settled(page); };
/** Nothing is in any place. */
const nothing = (page: Page) => page.evaluate(() => { const world = window.standIn as unknown as Record<'threads' | 'drafts' | 'outgoing', Map<string, unknown>> & { tell: (event: unknown) => void }; for (const id of world.drafts.keys()) world.tell({ is: 'draft-gone', id }); for (const id of world.outgoing.keys()) world.tell({ is: 'outgoing-gone', id }); world.threads.clear(); world.drafts.clear(); world.outgoing.clear(); });
const emptyPlace = (name: string): Go => async (page) => { await nothing(page); if (isPhone(page)) { await button(page, 'Places').click(); if (/Archive|Spam|Bin|All mail/.test(name)) await button(page, 'More').click(); await page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${name}`) }).click(); } else { await command(page, name); await page.keyboard.press('Enter'); } await expect(page.locator('.empty')).toBeVisible(); };
const swipe = (by: number): Go => async (page) => {
  const box = (await row(page, 'lead').boundingBox())!, y = box.y + box.height / 2, x = by > 0 ? 40 : 350;
  await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 8; i++) await page.mouse.move(x + (by * i) / 8, y);
};
const breaks = (what: string, then: Go): Go => async (page) => { await page.route(`**/assets/${what}-*.js*`, (route) => route.abort()); await page.reload(); await expect(page.locator('.row[data-row]').first()).toBeVisible(); await then(page); };
const people = async (page: Page, many: string) => { const field = page.getByRole('combobox', { name: 'To' }); await field.fill(many); await field.press('Enter'); };
const chosen: Go = async (page) => { if (isPhone(page)) { await row(page, 'po').locator('[data-main]').click({ delay: 600 }); await row(page, 'lead').locator('[data-main]').click(); } else { for (const id of ['po', 'lead']) await row(page, id).locator('[data-main]').click({ modifiers: ['Control'] }); } await expect(page.locator('.chosen-bar')).toContainText('2'); };
const menuOf = async (page: Page) => { if (isPhone(page)) await button(page, 'Places').click(); await button(page, /more options/).click(); await expect(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible(); };
const inDeft = (query: string, then?: (page: Page) => Promise<void>): Pick<State, 'by' | 'go'> => ({
  by: async (page, site, theme) => { await page.clock.install({ time: DAY }); await page.goto(`${site.replace('127.0.0.1', 'localhost')}/e2e/deft.html?email=${encodeURIComponent(site)}&${query}&more=${encodeURIComponent(`theme=${theme}`)}`); },
  ...(then ? { go: then } : {}),
});
const frame = (page: Page) => page.frameLocator('iframe[title="Email"]');
/** The made-up Deft around it says something, or shows somebody else. */
const deft = (page: Page, what: (it: { say(words: object): void; turn(next: object): void }) => void) => page.evaluate(`(${String(what)})(window)`);
const LETTER = Array.from({ length: 14 }, (_, i) => `Point ${i + 1}: the paper, the colours and the day it goes to the printer. We said all of this on the phone, and I write it down so that nobody has to look for it later.`).join('\n\n');

export const MORE_STATES: State[] = [
  // ── Mail that no list was drawn for ─────────────────────────────
  { name: '140-odd-list', go: async (page) => { await bring(page); } },
  { name: '141-no-name', go: odd('odd-no-name') },
  { name: '142-one-word', go: odd('odd-word') },
  { name: '143-forty-people', go: odd('odd-forty') },
  { name: '144-forty-people-all', go: odd('odd-forty', async (page) => { await button(page, /All addresses/).click(); }) },
  { name: '145-right-to-left', go: odd('odd-arabic') },
  { name: '146-japanese', go: odd('odd-japanese') },
  { name: '147-newsletter-of-4000-lines', go: odd('odd-newsletter') },
  { name: '148-one-picture', go: odd('odd-picture') },
  { name: '149-one-picture-shown', go: odd('odd-picture', async (page) => { await button(page, 'Show pictures').click(); await page.waitForTimeout(300); }) },
  { name: '150-eleven-files', go: odd('odd-files') },
  { name: '151-long-words', go: odd('odd-long') },
  { name: '152-nothing-in-it', go: async (page) => { await bring(page, 'odd-empty'); await page.evaluate(() => { location.hash = '#/t/odd-empty'; }); await expect(page.getByText('This mail has no text.')).toBeVisible(); } },
  { name: '153-invitation-of-days', go: odd('odd-invite-days') },
  { name: '154-invitation-cancelled', go: odd('odd-invite-off') },
  { name: '155-copies', go: odd('odd-copies', async (page) => { await button(page, /All addresses/).click(); }) },
  { name: '156-could-not-be-read', go: async (page) => { await turn(page, 'stopReading', 'lead'); await row(page, 'lead').locator('[data-main]').click(); await expect(page.getByRole('note')).toBeVisible(); } },
  { name: '157-answer-forty', go: odd('odd-forty', async (page) => { if (isPhone(page)) await more(page, 'Reply all'); else await button(page, 'Reply all').click(); await expect(composer(page)).toBeVisible(); }) },
  { name: '158-answer-right-to-left', go: odd('odd-arabic', async (page) => { await button(page, 'Reply').click(); await editor(page).fill('مرحبا ليلى، يوم الخميس مناسب جدا. إلى اللقاء!'); }) },

  // ── Empty, and still on its way ─────────────────────────────────
  { name: '160-empty-starred', go: emptyPlace('Starred') }, { name: '161-empty-drafts', go: emptyPlace('Drafts') }, { name: '162-empty-scheduled', on: 'desk', go: emptyPlace('Scheduled') }, { name: '163-empty-sent', on: 'desk', go: emptyPlace('Sent') }, { name: '164-empty-bin', on: 'desk', go: emptyPlace('Bin') }, { name: '165-empty-archive', on: 'desk', go: emptyPlace('Archive') },
  { name: '166-empty-group', go: async (page) => { await page.evaluate(() => { const world = window.standIn as unknown as { threads: Map<string, { group: string; messages: { place: string }[] }>; changed: (all: unknown[]) => void }, all = [...world.threads.values()].filter((one) => one.group !== 'rest' && one.messages.some((mail) => mail.place === 'inbox')); for (const one of all) for (const mail of one.messages) mail.place = 'archive'; world.changed(all); }); await expect(page.getByText('Nothing needs you right now.')).toBeVisible(); } },
  { name: '167-groups-closed', go: async (page) => { for (const name of [/^Needs you/, /^Waiting on others/]) await page.locator('.group').getByRole('button', { name }).click(); } },
  { name: '168-first-list-waits', query: 'slow=60000', go: async (page) => { await expect(page.locator('.skeletons').first()).toBeAttached(); await page.waitForTimeout(600); } },
  { name: '169-thread-waits', go: async (page) => { await wait(page); await page.evaluate(() => { location.hash = '#/t/arch4'; }); await expect(page.locator('.thread-wait')).toBeVisible(); await page.waitForTimeout(300); } },
  { name: '170-details-wait', go: async (page) => { await openRow(page, 'ravi'); await wait(page); if (isPhone(page)) await button(page, 'Back to the list').click(); await row(page, 'proof').locator('[data-main]').click(); if (isPhone(page)) await button(page, 'Show details').click(); await page.waitForTimeout(300); } },
  { name: '171-search-waits', go: async (page) => { await wait(page); if (isPhone(page)) await button(page, 'Search').click(); else await page.keyboard.press('/'); await page.keyboard.type('zeppelin'); await page.waitForTimeout(500); } },
  { name: '172-more-rows-wait', query: 'rows=5000', go: async (page) => { await wait(page); await page.locator('.rows').evaluate((el) => { el.scrollTop = 1e6; }); await page.waitForTimeout(400); } },
  { name: '173-thread-still-comes', go: async (page) => { await page.evaluate(() => { const world = window.standIn as unknown as { threads: Map<string, { messages: unknown[]; version: number }>; fetch: typeof fetch }, real = world.fetch; world.fetch = async (url, init) => { const answer = await real(url, init); if (!/\/threads\/(lead|read)$/.test(String(url)) || !answer.ok) return answer; const said = await answer.json() as { messages?: unknown[]; threads?: { id: string; messages: unknown[] }[] }; if (said.messages) said.messages = []; for (const one of said.threads ?? []) if (one.id === 'lead') one.messages = []; return Response.json(said); }; }); await row(page, 'lead').locator('[data-main]').click(); await page.waitForTimeout(400); } },
  { name: '174-file-waits', go: async (page) => { await openRow(page, 'proof'); await wait(page); await button(page, /report-proof/).click(); await expect(page.locator('.files-stage')).toBeVisible(); } },
  { name: '175-people-wait', go: async (page) => { await openSettings(page); await wait(page); const box = page.locator('.set-box').nth(1); await box.getByRole('button').first().click(); await page.getByRole('group', { name: 'People' }).getByRole('button').click(); await expect(page.getByRole('dialog')).toBeVisible(); } },

  // ── The list under a hand ───────────────────────────────────────
  { name: '180-swipe-right', on: 'phone', go: swipe(90) }, { name: '181-swipe-right-far', on: 'phone', go: swipe(190) }, { name: '182-swipe-left-far', on: 'phone', go: swipe(-190) },
  { name: '183-chosen-snooze', go: async (page) => { await chosen(page); await button(page, 'Snooze').first().click(); await expect(page.getByRole('dialog')).toBeVisible(); } },
  { name: '184-chosen-label', go: async (page) => { await chosen(page); await button(page, 'Label').first().click(); await expect(page.getByRole('menu')).toBeVisible(); } },
  { name: '185-new-label', go: async (page) => { await openRow(page, 'proof'); if (isPhone(page)) await more(page, 'Label'); else await page.keyboard.press('l'); await page.getByRole('menuitem', { name: 'New label' }).click(); await expect(page.getByRole('dialog', { name: 'New label' })).toBeVisible(); } },
  { name: '186-label-refused', go: async (page) => { await openRow(page, 'proof'); if (isPhone(page)) await more(page, 'Label'); else await page.keyboard.press('l'); await page.getByRole('menuitem', { name: 'New label' }).click(); await page.evaluate(() => { window.standIn.refuseNext = { text: 'There is a label with this name already.', fix: 'Choose another name.', of: 'makeLabel' }; }); await page.getByRole('textbox', { name: 'Name' }).fill('Clients'); await page.keyboard.press('Enter'); await expect(page.getByRole('alert')).toBeVisible(); } },
  { name: '187-name-of-a-button', on: 'desk', go: async (page) => { /* A list that still finds its place scrolls, and that takes the name away until the mouse moves again. */ await expect(async () => { await page.mouse.move(2, 2); await button(page, 'Snoozed, 2').hover(); await expect(page.locator('.tooltip')).toBeVisible({ timeout: 1500 }); }).toPass({ timeout: 12_000 }); } },
  { name: '188-every-notice', go: async (page) => { await turn(page, 'mailboxOut', 'accounts'); await turn(page, 'trouble', 'hello'); await turn(page, 'cannotSend', 'ines'); await expect(page.locator('.notice')).toHaveCount(3); } },
  { name: '189-group-floats', go: async (page) => { await page.locator('.rows').evaluate((el) => { el.scrollTop = 260; }); await expect(page.locator('.group-float')).toBeVisible(); } },

  // ── Menus, windows, questions ───────────────────────────────────
  { name: '190-person-menu', go: menuOf },
  { name: '191-sign-out-nothing-lost', go: async (page) => { await menuOf(page); await page.getByRole('menuitem', { name: 'Sign out' }).click(); await expect(page.getByRole('dialog', { name: /Sign out/ })).toBeVisible(); } },
  { name: '192-commands-nothing', on: 'desk', go: async (page) => { await command(page, 'zeppelin'); await expect(page.locator('.palette-row')).toHaveText('Search all mail for “zeppelin”'); } },
  { name: '193-time-that-is-not-there', go: async (page) => { await openRow(page, 'proof'); await button(page, 'Snooze').last().click(); await page.getByLabel('Another time').fill('2027-03-28T02:30'); await expect(page.locator('.pick-time [role=status]')).not.toBeEmpty(); } },
  { name: '194-leave-on-their-page', go: odd('odd-newsletter', async (page) => { await button(page, 'Unsubscribe').click(); await expect(page.getByRole('dialog')).toBeVisible(); }) },
  { name: '195-file-no-preview', go: odd('odd-files', async (page) => { await button(page, /photos.zip/).click(); await expect(page.locator('.no-preview')).toBeVisible(); }) },
  { name: '196-file-with-long-name', go: odd('odd-files', async (page) => { await button(page, /Fire safety/).click(); await expect(page.locator('.no-preview')).toBeVisible(); }) },
  { name: '197-file-gone', go: async (page) => { await openRow(page, 'proof'); await page.evaluate(() => { const real = window.standIn.fetch; window.standIn.fetch = async (url, init) => (/\/files\//.test(String(url)) ? Response.json({ error: { code: 'no-file', text: 'This file is not in the mail.', fix: 'Open the mail again.' } }, { status: 404 }) : real(url, init)); }); await button(page, /report-proof/).click(); await expect(page.locator('.files-stage [role=alert]')).toBeVisible(); } },
  { name: '198-event-of-days', go: odd('odd-invite-days', async (page) => { await button(page, 'Put it in my calendar').click(); await expect(page.getByRole('dialog')).toBeVisible(); }) },
  { name: '199-page-for-the-team', go: async (page) => { await openRow(page, 'home'); if (isPhone(page)) await more(page, 'Save to Knowledge'); else await page.keyboard.press('Shift+S'); await page.getByLabel('Who reads it').selectOption('team'); } },
  { name: '200-saving-in-deft', go: async (page) => { await openRow(page, 'proof'); await button(page, isPhone(page) ? 'Task' : 'Make a task').first().click(); await wait(page); await button(page, /^Create task/).click(); await expect(page.getByText('Saving in Deft')).toBeVisible(); } },
  { name: '201-notes-of-the-team', go: async (page) => { await openRow(page, 'po'); if (isPhone(page)) await button(page, 'Show details').click(); await page.locator('#team-note').fill('Tomás, can you send the new copy? I am at the printer until 2.'); } },

  // ── Messages that come and go ───────────────────────────────────
  { name: '210-sent', go: async (page) => { await reply(page); await page.keyboard.type('Dear Mr. Stone, Thursday suits me.'); await send(page); await expect(toasts(page)).toContainText('Sending in'); await page.clock.fastForward(11_000); await expect(toasts(page)).toContainText('Sent.'); } },
  { name: '211-two-messages', go: async (page) => { await openRow(page, 'proof'); await reached(page, 'read'); await button(page, 'Star').first().click(); await reached(page, 'star'); await turn(page, 'refuse', 'proof'); await expect(button(page, 'Star').first()).toBeVisible(); await button(page, 'Star').first().click(); await expect(page.locator('.toast')).toHaveCount(2); } },
  { name: '212-blocked', go: async (page) => { await openRow(page, 'ravi'); await more(page, 'Block Ravi Anand'); await expect(toasts(page)).toContainText('goes to the bin'); } },
  { name: '213-many-moved', go: async (page) => { await chosen(page); await page.locator('.chosen-bar').getByRole('button', { name: 'Archive' }).click(); await expect(toasts(page)).toContainText('2 threads'); } },
  { name: '214-kept-as-draft', go: async (page) => { await fresh(page); await people(page, 'felix@northgatecycles.example'); await page.getByLabel('Subject').fill('Monday'); await button(page, 'Close, keep as draft').click(); await expect(toasts(page)).toContainText('Drafts'); } },
  { name: '215-says-yes', go: async (page) => { await openRow(page, 'walk'); await page.getByRole('region', { name: 'Invitation' }).getByRole('button', { name: 'Yes' }).click(); await expect(toasts(page)).toContainText('You said yes'); } },

  // ── Writing ─────────────────────────────────────────────────────
  { name: '220-blind-copies', go: async (page) => { await fresh(page); await button(page, 'Cc').click(); await button(page, 'Bcc').click(); await expect(page.getByRole('combobox', { name: 'Bcc' })).toBeFocused(); } },
  { name: '221-kind-of-answer', go: async (page) => { await openRow(page, 'home'); await button(page, 'Reply').click(); await expect(editor(page)).toBeFocused(); await composer(page).getByRole('button', { name: 'Reply', exact: true }).click(); await expect(page.getByRole('menu')).toBeVisible(); } },
  { name: '222-more-tools', on: 'phone', go: async (page) => { await reply(page); await button(page, 'More tools').click(); await expect(page.getByRole('menu')).toBeVisible(); } },
  { name: '223-forty-chips', go: async (page) => { await fresh(page); await people(page, FORTY.map((one) => `${one.name} <${one.email}>`).join(', ')); await expect(page.locator('.to-chip')).toHaveCount(40); await editor(page).click(); } },
  { name: '224-nobody', go: async (page) => { await fresh(page); await editor(page).click(); await page.keyboard.type('Hello'); await send(page); await expect(stop(page)).toBeVisible(); } },
  { name: '225-no-subject', go: async (page) => { await fresh(page); await people(page, 'felix@northgatecycles.example'); await editor(page).click(); await page.keyboard.type('Hello'); await send(page); await expect(stop(page)).toContainText('subject'); } },
  { name: '226-more-than-fifty', go: async (page) => { await fresh(page); await people(page, Array.from({ length: 60 }, (_, i) => `reader${i + 1}@longharbourtrust.example`).join(', ')); await page.getByLabel('Subject').fill('Winter letter'); await editor(page).click(); await page.keyboard.type('Dear readers'); await send(page); await expect(stop(page)).toContainText('60 people'); } },
  { name: '227-long-letter', go: async (page) => { await reply(page); await paste(page, { text: LETTER }); await expect(editor(page)).toContainText('Point 14'); } },
  { name: '228-picture-in-the-text', go: async (page) => { await reply(page); await page.keyboard.type('Like this:'); await page.getByLabel('Pictures for the text').setInputFiles([{ name: 'sketch.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64') }]); await expect(editor(page).locator('img')).toBeVisible(); await page.waitForTimeout(300); } },
  { name: '229-colleague-answers-too', query: 'state=writing', go: async (page) => { await openRow(page, 'po'); await expect(page.getByText('writing a reply')).toBeVisible(); await button(page, 'Reply').click(); await editor(page).fill('Here is the new copy.'); await send(page); await expect(stop(page)).toContainText('Tomás'); } },
  { name: '230-eleven-attached', go: async (page) => { await reply(page); await page.getByLabel('Files to attach').setInputFiles(Array.from({ length: 11 }, (_, i) => file(i === 3 ? 'Fire safety report of the whole building, second version.pdf' : `Plan ${i + 1}.pdf`))); await expect(page.locator('.attached .chip')).toHaveCount(11); await page.waitForTimeout(400); } },
  { name: '231-drop-a-file', on: 'desk', go: async (page) => { await reply(page); await page.keyboard.type('The plan comes with this.'); await composer(page).evaluate((el) => { const data = new DataTransfer(); data.items.add(new File(['x'], 'plan.pdf')); el.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: data })); }); await expect(page.locator('.drop')).toBeVisible(); } },
  { name: '232-copy-not-filed', go: async (page) => { await turn(page, 'onItsWay', 'ravi', { state: 'accepted', copy: 'failed' }); await openRow(page, 'ravi'); await expect(page.locator('.delivery')).toBeVisible(); } },
  { name: '233-sending-now', go: async (page) => { await turn(page, 'onItsWay', 'ravi', { state: 'sending' }); await openRow(page, 'ravi'); await expect(page.locator('.delivery')).toBeVisible(); } },

  // ── Coming in, and the settings ─────────────────────────────────
  { name: '240-looks-up', query: 'state=first-run', go: async (page) => { await page.getByLabel('Email address').fill('ines@saltmarsh.example'); await wait(page); await page.keyboard.press('Enter'); await expect(page.locator('[aria-busy=true]').first()).toBeVisible(); } },
  { name: '241-signs-in', query: 'state=first-run', go: async (page) => { await page.getByLabel('Email address').fill('ines@saltmarsh.example'); await page.keyboard.press('Enter'); await page.getByLabel('Password', { exact: true }).fill('right'); await wait(page); await page.keyboard.press('Enter'); await expect(button(page, 'Cancel')).toBeVisible(); } },
  { name: '242-no-address', query: 'state=first-run', go: async (page) => { await page.getByLabel('Email address').fill('ines at home'); await page.keyboard.press('Enter'); await expect(page.getByRole('alert')).toContainText('email address'); } },
  { name: '243-comes-back', go: async (page) => { await page.evaluate(() => { localStorage.setItem('deft-email:connecting', JSON.stringify({ browser: 'x'.repeat(30), state: 'abc', at: Date.now(), provider: 'Gmail', again: null })); }); await page.goto('/stand-in.html?slow=1500&code=1&state=abc'); await expect(page.getByRole('status').filter({ hasText: 'Gmail' })).toBeVisible(); } },
  { name: '244-another-mailbox', go: async (page) => { await openSettings(page); await button(page, 'Connect a mailbox').click(); await expect(page.getByLabel('Email address')).toBeFocused(); } },
  { name: '245-goes-to-deft', query: 'state=signed-out', go: async (page) => { await expect(button(page, /Sign in with Deft/)).toBeVisible(); await wait(page); await button(page, /Sign in with Deft/).click(); await expect(page.locator('[aria-busy=true]')).toBeVisible(); } },
  { name: '246-deft-does-not-answer', query: 'state=signed-out', go: async (page) => { await expect(button(page, /Sign in with Deft/)).toBeVisible(); await turn(page, 'offline', true); await button(page, /Sign in with Deft/).click(); await expect(page.getByRole('alert')).toBeVisible(); } },
  { name: '247-settings-below', go: async (page) => { await openSettings(page); await page.locator('#set-you').scrollIntoViewIfNeeded(); } },
  { name: '248-somebody-blocked', go: async (page) => { await openRow(page, 'ravi'); await more(page, 'Block Ravi Anand'); await expect(toasts(page)).toContainText('goes to the bin'); if (isPhone(page)) await button(page, 'Back to the list').click(); await openSettings(page); const box = page.locator('.set-box').first(); await box.getByRole('button').first().click(); await button(page, 'Show them').first().click(); await expect(box.getByRole('button', { name: /^Unblock/ })).toBeVisible(); await box.getByRole('button', { name: /^Unblock/ }).scrollIntoViewIfNeeded(); } },
  { name: '249-signature-link', go: async (page) => { await openSettings(page); const box = page.locator('.set-box').first(); await box.getByRole('button').first().click(); await box.getByRole('textbox', { name: 'Signature' }).click(); await box.getByRole('button', { name: 'Link' }).click(); await expect(page.getByRole('textbox', { name: /address/i }).last()).toBeVisible(); } },
  { name: '250-one-mailbox-in-settings', go: async (page) => { await page.evaluate(() => { const world = window.standIn as unknown as { boxes: { id: string }[]; tell: (event: unknown) => void }; for (const { id } of world.boxes.splice(1)) world.tell({ is: 'mailbox-gone', id }); }); await expect(page.locator('.toast').first()).toBeVisible(); await page.clock.fastForward(9000); await expect(page.locator('.toast')).toHaveCount(0); await openSettings(page); } },

  // ── What is broken, and the page inside of Deft ─────────────────
  { name: '260-part-missing', noisy: true, go: breaks('Thread', async (page) => { await row(page, 'proof').locator('[data-main]').click(); await expect(page.getByRole('alert').first()).toBeVisible(); }) },
  { name: '261-window-missing', noisy: true, go: breaks('Overlays', async (page) => { await openRow(page, 'proof'); if (isPhone(page)) await button(page, 'Task').click(); else await page.keyboard.press('t'); await expect(page.getByRole('alertdialog')).toBeVisible(); }) },
  { name: '262-search-broken', go: async (page) => { await page.evaluate(() => { const real = window.standIn.fetch; window.standIn.fetch = async (url, init) => (/\/search/.test(String(url)) ? Response.json({ error: { code: 'broken', text: 'The search does not work right now.', fix: 'Try it again in a moment.' } }, { status: 500 }) : real(url, init)); }); if (isPhone(page)) await button(page, 'Search').click(); else await page.keyboard.press('/'); await page.keyboard.type('zeppelin'); await expect(page.locator('.empty [role=alert]')).toBeVisible(); } },
  { name: '270-in-deft', size: { width: 1440, height: 900 }, on: 'desk', ...inDeft('', async (page) => { await frame(page).locator('.row[data-row="home"] [data-main]').click(); await expect(frame(page).locator('.message').first()).toBeVisible(); }) },
  { name: '271-in-deft-on-a-phone', on: 'phone', ...inDeft('', async (page) => { await expect(frame(page).locator('.row[data-row="proof"]')).toBeVisible(); }) },
  { name: '272-in-deft-nobody-answers', ...inDeft('silent', async (page) => { await expect(frame(page).getByText('Opening your mail')).toBeVisible(); await page.clock.runFor(12_000); await expect(frame(page).getByRole('heading', { name: 'Deft does not answer' })).toBeVisible({ timeout: 15_000 }); }) },
  { name: '273-in-deft-signed-out', ...inDeft('', async (page) => { await expect(frame(page).locator('.row[data-row="proof"]')).toBeVisible(); await deft(page, (it) => it.say({ say: 'out' })); await expect(frame(page).getByText('You are signed out of Deft')).toBeVisible(); }) },
  { name: '274-in-deft-places', on: 'desk', ...inDeft('', async (page) => { await frame(page).getByRole('button', { name: /places and mailboxes/ }).click(); await expect(frame(page).getByRole('dialog')).toBeVisible(); }) },
  { name: '275-in-deft-sign-in', ...inDeft('', async (page) => { await expect(frame(page).locator('.row[data-row="proof"]')).toBeVisible(); await deft(page, (it) => it.turn({ person: 'tomas' })); await expect(frame(page).getByRole('link', { name: 'Sign in' })).toBeVisible(); }) },
  { name: '276-in-deft-dark', size: { width: 1440, height: 900 }, on: 'desk', ...inDeft('', async (page) => { await expect(frame(page).locator('.row[data-row="proof"]')).toBeVisible(); await deft(page, (it) => it.turn({ look: 'dark' })); await expect(frame(page).locator('html')).toHaveClass('dark'); }) },
];

