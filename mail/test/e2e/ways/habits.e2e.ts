/** Waiting for an answer, saved replies, and whose name others see: walked on the real server, and read where the mail has gone. */
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { BEA, expect, IVO, MAYA, outgoing, test, until, type Way } from './hands.ts';

const PAPER = 'Paper samples for the spring book', PROOF = 'Proof of the cover', REMIND = 'Remind me if nobody answers', DAY = 86_400_000;
const chip = (way: Way) => way.page.locator('.wait-chip'), line = (way: Way) => way.page.locator('.remind-line');
const running = (way: Way) => way.one.store.db.prepare('SELECT count(*) FROM reminders WHERE since IS NOT NULL AND back_at IS NULL').pluck().get() as number;
/** While writing. */
const wish = async (way: Way, when: string) => { await way.press(way.button(REMIND, way.composer)); await way.choose(when); };
/** An answer to the paper samples, with a reminder in some days. It has gone at the end. */
const answered = async (way: Way, when = 'In three days') => {
  await way.open(PAPER); await way.write('reply'); await way.say('Which one is cooler?'); await wish(way, when);
  await expect(line(way)).toContainText('if nobody answers');
  await way.saved(); await way.send(); await way.gone(1);
  await expect(chip(way)).toContainText('Reminds you');
};
const theirs = (way: Way, more: Record<string, string> = {}) => way.maya.box.deliver({ from: BEA, subject: `Re: ${PAPER}`, text: 'Number 14.', answers: ['paper-1@made-up.example', outgoingId(way)], headers: more });
const outgoingId = (way: Way) => (way.one.store.db.prepare('SELECT message_id FROM outgoing ORDER BY rowid DESC LIMIT 1').pluck().get() as string).replace(/[<>]/g, '');
const time = async (way: Way, ms: number) => { way.later(ms); await way.page.waitForTimeout(50); };
/** The hour of a mail that waits, whatever time of the day it is now. A whole day later the person would be asked first. */
const itsHour = (way: Way, subject: string) => time(way, outgoing(way, subject)!.goes_at - way.one.now() + 60_000);

test('nobody answers: the thread comes back to the top of the inbox and says since when. Archived, it is over', async ({ way }) => {
  await answered(way);
  // The mail goes out of sight meanwhile, and what is waited for has a list of its own.
  await way.act('archive');
  await way.goTo('Waiting');
  await expect(way.row(PAPER)).toContainText('Reminds you');
  await expect(way.row(PAPER)).toContainText('Bea Oduya');
  await time(way, DAY);
  expect(running(way)).toBe(1);
  await time(way, 3 * DAY);
  await expect(way.page.getByText('You are not waiting for an answer')).toBeVisible();
  await way.goTo('Inbox');
  await expect(way.page.locator('.row').first()).toContainText('Nobody has answered since');
  await expect(way.page.locator('.row').first()).toContainText(PAPER);
  await way.open(PAPER);
  await expect(chip(way)).toContainText('Nobody has answered since');
  await way.act('star');
  await way.act('archive');
  await expect(way.row(PAPER)).toHaveCount(0);
  await way.undo();
  await expect(way.row(PAPER)).toContainText('Nobody has answered since');
  await way.open(PAPER);
  await way.act('archive');
  await expect(way.row(PAPER)).toHaveCount(0);
  // The mail lies in the archive already. What ends is the wait.
  await expect.poll(() => way.one.store.db.prepare('SELECT count(*) FROM reminders').pluck().get()).toBe(0);
});

test('somebody answers, and nothing happens. An automatic answer is none, and it says so', async ({ way }) => {
  await answered(way);
  theirs(way, { 'Auto-Submitted': 'auto-replied' });
  await expect(way.page.locator('.message')).toHaveCount(3);
  await expect(chip(way)).toContainText('Reminds you');
  await time(way, 4 * DAY);
  await expect(chip(way)).toContainText('Only an automatic reply since');
  await way.menu(REMIND);
  await way.choose('Next week');
  await expect(way.toasts).toContainText('If nobody answers, you are reminded');
  await expect(chip(way)).toContainText('Reminds you');
  // The page says it at once. The server has to know it before the answer comes.
  await until(() => running(way) === 1);
  theirs(way);
  await expect(way.page.locator('.message')).toHaveCount(4);
  await expect(chip(way)).toHaveCount(0);
  await time(way, 9 * DAY);
  await way.goTo('Inbox');
  await expect(way.row(PAPER)).toBeVisible();
  await expect(way.page.getByText('has answered since')).toHaveCount(0);
});

test('on a thread where the last mail is mine: a reminder, another time for it, its end, and each of them taken back', async ({ way }) => {
  await way.open(PROOF); await way.write('reply'); await way.say('Monday at 11:00 is good.'); await way.saved(); await way.send(); await way.gone(1);
  await expect(chip(way)).toHaveCount(0);
  // Where the last word is theirs there is nothing to wait for.
  await way.open(PAPER);
  await way.menu('More');
  await expect(way.page.getByRole('menuitem', { name: 'Print' })).toBeVisible();
  await expect(way.page.getByRole('menuitem', { name: REMIND })).toHaveCount(0);
  await way.page.keyboard.press('Escape');
  await way.open(PROOF);
  await way.menu(REMIND);
  await way.choose('Tomorrow morning');
  await expect(chip(way)).toContainText('Reminds you');
  const first = await chip(way).innerText();
  await way.goTo('Waiting');
  await way.open(PROOF);
  await way.press(chip(way));
  if (way.hand === 'keys') await way.reach(way.page.locator('#pick-time'));
  await way.page.locator('#pick-time').fill('2031-05-06T10:30');
  await way.choose(/^Remind me$/);
  await expect(chip(way)).toContainText('May 6, 2031');
  await way.undo();
  await expect(chip(way)).toHaveText(first);
  await way.press(chip(way));
  await way.choose('Do not remind me');
  await expect(way.toasts).toContainText('You are not reminded any more.');
  await expect(way.row(PROOF)).toHaveCount(0);
  await way.undo();
  if (way.touch) await way.list();
  await expect(way.row(PROOF)).toBeVisible();
  await expect.poll(() => running(way)).toBe(1);
});

test('a mail that is taken back or waits for its hour has no running reminder. It begins when the mail has gone', async ({ way }) => {
  await way.open(PAPER); await way.write('reply'); await way.say('Which one?'); await wish(way, 'Tomorrow morning');
  await expect(line(way)).toHaveText('Reminds you the day after it goes, if nobody answers.');
  await way.saved(); await way.send();
  await expect(way.toasts).toContainText(/Sending in \d s/);
  await way.undo();
  await expect(way.editor).toContainText('Which one?');
  await expect(line(way)).toContainText('the day after it goes');
  expect(running(way)).toBe(0);
  // Another time, taken away, and chosen once more.
  await way.press(way.button('Do not remind me', way.composer));
  await expect(line(way)).toHaveCount(0);
  await wish(way, 'Next week');
  await expect(line(way)).toContainText('a week after it goes');
  await way.saved();
  if (way.hand === 'keys') await way.page.keyboard.press('ControlOrMeta+Shift+Enter'); else await way.press(way.button('Send later', way.composer));
  await way.choose(/^Tomorrow morning/);
  await expect(way.last).toContainText('Goes out tomorrow');
  await until(() => way.one.store.db.prepare('SELECT 1 FROM reminders WHERE since IS NULL').get(), 'the wish did not come');
  expect(running(way)).toBe(0);
  await itsHour(way, `Re: ${PAPER}`);
  await until(() => way.went.length === 1, 'the mail did not leave');
  await until(() => running(way) === 1, 'the reminder did not begin');
  const { since, until: then } = way.one.store.db.prepare('SELECT since, until FROM reminders').get() as { since: number; until: number };
  expect(then - since).toBeGreaterThan(6 * DAY);
  await expect(chip(way)).toContainText('Reminds you');
});

/** The replies of Maya, as the server has them. */
const names = (way: Way) => way.one.store.db.prepare('SELECT name FROM replies ORDER BY mailbox IS NOT NULL, place').pluck().all() as string[];
test('a text is kept with a name, and called with a button, with Ctrl K and with a slash', async ({ way }) => {
  const { page } = way, { keyboard } = page;
  await way.open(PAPER); await way.write('reply');
  await keyboard.type('Hi {first name},\nthank you, that is ');
  await keyboard.press('ControlOrMeta+b'); await keyboard.type('good'); await keyboard.press('ControlOrMeta+b');
  await keyboard.type('.');
  await way.tool('Saved replies');
  await expect(page.getByText('You have no saved replies yet.')).toBeVisible();
  await way.choose('Save as reply');
  await expect(page.getByRole('dialog', { name: 'Save as reply' })).toBeVisible();
  await expect(page.locator('.dialog input')).toBeFocused();
  await keyboard.type('Thank you'); await keyboard.press('Enter');
  await expect(way.toasts).toContainText('Saved as “Thank you”.');
  // Now of what is marked only.
  await way.say('\nWe are open from 9 to 5.');
  await keyboard.press('Shift+Home');
  await way.tool('Saved replies');
  await way.choose('Save as reply');
  await expect(page.locator('.reply-glance')).toHaveText('We are open from 9 to 5.');
  await keyboard.type('Opening hours'); await keyboard.press('Enter');
  await expect.poll(() => names(way)).toEqual(['Thank you', 'Opening hours']);

  // With a slash, in an answer to somebody whose name is known.
  await way.press(way.button('Delete this draft', way.composer));
  await way.open(PROOF); await way.write('reply');
  await keyboard.type('/tha');
  await expect(page.getByRole('option')).toHaveText(/^Thank you/);
  if (way.hand === 'keys') await keyboard.press('Enter'); else await way.press(page.getByRole('option'));
  await expect(way.editor).toHaveText('Hi Oscar,thank you, that is good.');
  await expect(way.editor.locator('b')).toHaveText('good');
  // In the middle of a line it is only a slash.
  await keyboard.type(' And/or');
  await expect(page.getByRole('listbox', { name: 'Saved replies' })).toHaveCount(0);
  // Escape puts the list away and leaves the letters.
  await keyboard.press('Enter'); await keyboard.type('/op');
  await expect(page.getByRole('option')).toHaveCount(1);
  await keyboard.press('Escape');
  await expect(page.getByRole('option')).toHaveCount(0);
  await expect(way.editor).toContainText('/op');
  await expect(way.editor).toBeFocused();
  await keyboard.press('Shift+Home'); await keyboard.press('Delete');
  // With the button, or with Ctrl K where there is a keyboard.
  if (way.touch) { await way.tool('Saved replies'); await way.choose('Opening hours'); }
  else { await keyboard.press('ControlOrMeta+k'); await expect(page.getByRole('combobox', { name: 'Search commands and mail' })).toBeFocused(); await keyboard.type('opening'); await keyboard.press('Enter'); }
  await expect(way.editor).toContainText('We are open from 9 to 5.');
  await expect(way.editor).toBeFocused();
  // It sends nothing and leaves the people alone.
  expect(way.went).toEqual([]);
  await expect(way.composer.locator('.who-line')).toContainText('Oscar Lind');
  await way.saved(); await way.send(); await way.gone(1);
  expect(way.went[0]!.to).toEqual(['oscar@harbourprint.example']);
});

test('in the settings each is changed, sorted and deleted, and each of that is taken back', async ({ way }) => {
  const { page } = way, { ask } = { ask: way.caller.ask.bind(way.caller) }, reply = (name: string) => page.locator('.kept-reply', { hasText: name });
  for (const name of ['One', 'Two', 'Three']) await ask('newReply', { in: { key: randomUUID(), name, html: `<div>Words of ${name}</div>`, mailbox: null } });
  await way.settings();
  await expect(page.locator('.kept-reply strong')).toHaveText(['One', 'Two', 'Three']);
  await way.press(way.button('Move Three up'));
  await expect(page.locator('.kept-reply strong')).toHaveText(['One', 'Three', 'Two']);
  await way.press(way.toasts.getByRole('button', { name: 'Undo' }).last());
  await expect(page.locator('.kept-reply strong')).toHaveText(['One', 'Two', 'Three']);
  await way.press(way.button('Delete Two'));
  await expect(reply('Two')).toHaveCount(0);
  await way.press(way.toasts.getByRole('button', { name: 'Undo' }).last());
  await expect(page.locator('.kept-reply strong')).toHaveText(['One', 'Two', 'Three']);
  await way.press(way.button('Change One'));
  await way.fill(page.getByRole('textbox', { name: 'Name', exact: true }), 'The first');
  await way.fill(page.getByRole('textbox', { name: 'Text' }), 'Other words');
  await way.press(way.button('Save', page.locator('.kept-form')));
  await expect(reply('The first')).toContainText('Other words');
  await way.press(way.toasts.getByRole('button', { name: 'Undo' }).last());
  await expect(reply('One')).toContainText('Words of One');
  await expect.poll(() => names(way)).toEqual(['One', 'Two', 'Three']);
  // One that was made here is there after a reload.
  await way.press(way.button('New saved reply'));
  await way.fill(page.getByRole('textbox', { name: 'Name', exact: true }), 'Four');
  await way.fill(page.getByRole('textbox', { name: 'Text' }), 'Hi {first name}');
  await way.press(way.button('Save', page.locator('.kept-form')));
  await expect(reply('Four')).toContainText('Hi {first name}');
  await way.load();
  await way.settings();
  await expect(page.locator('.kept-reply strong')).toHaveText(['One', 'Two', 'Three', 'Four']);
});

/** Hanne, in a browser of her own, with the same hand. */
async function hanne(way: Way): Promise<Way> {
  const context = await way.page.context().browser()!.newContext({ viewport: way.page.viewportSize(), hasTouch: way.touch, isMobile: way.touch, timezoneId: 'Europe/Berlin', locale: 'en-US', reducedMotion: 'reduce' }), her = await way.one.signIn('u_hanne');
  await way.watch.on(context);
  await context.addInitScript((kept) => { if (window === top && location.protocol === 'http:') localStorage.setItem('deft-email:session', JSON.stringify(kept)); }, { session: her.session, until: Date.now() + 90 * DAY, who: null, name: '' });
  const page: Page = await context.newPage(), other = way.in(page);
  await page.goto(way.url);
  return other;
}
const from = (way: Way) => /^From: (.*)\r$/m.exec(way.wire())![1]!;
test('in a shared mailbox others see the name that was chosen, and the team sees who has sent it', async ({ way }) => {
  test.setTimeout(60_000);
  const { one, page } = way;
  one.connect('u_hanne', 'hanne@studio.example').box.deliver({ subject: 'A mail for Hanne', text: 'Only for her.' });
  one.share(way.hello.id, 'u_hanne', 'reply');
  await way.load();
  await way.settings();
  await way.press(page.locator('.set-box-head', { hasText: 'Hello' }));
  const others = page.getByRole('group', { name: 'Name that others see' });
  await way.press(others.getByRole('radio', { name: 'Whoever sends it' }));
  await expect(others).toContainText('they see “Maya Lindqvist”');
  await expect.poll(() => one.store.mailbox(way.hello.id)!.names).toBe('writer');

  // A text for everybody who sends from there.
  await way.press(way.button('New saved reply'));
  await way.fill(page.getByRole('textbox', { name: 'Name', exact: true }), 'A place');
  await page.getByLabel('Who can use it').selectOption({ label: 'Everybody who sends from Hello' });
  await way.fill(page.getByRole('textbox', { name: 'Text' }), 'Hi {first name}, there is a place.');
  await way.press(way.button('Save', page.locator('.kept-form')));
  await expect(page.locator('.kept-reply')).toContainText('A place');

  const her = await hanne(way);
  await her.open('A question about your workshop');
  await her.write('reply');
  await expect(her.composer.locator('.who-line')).toContainText('from hello@ as Hanne Vik');
  await her.page.keyboard.type('/');
  await expect(her.page.getByRole('option')).toHaveText(/^A place/);
  if (her.hand === 'keys') await her.page.keyboard.press('Enter'); else await her.press(her.page.getByRole('option'));
  await expect(her.editor).toHaveText('Hi Ivo, there is a place.');
  await her.press(her.composer.locator('.who-line'));
  await expect(her.composer.locator('.from-name')).toHaveText('Others see Hanne Vik');
  await her.saved(); await her.send();
  await way.gone(1);
  expect(from(way)).toBe('Hanne Vik <hello@studio.example>');
  expect(way.went[0]!.to).toEqual([IVO.email]);
  await expect(her.last).toContainText('Sent by you');
  await expect(way.page.getByText('Sent by')).toHaveCount(0);
  await way.load();
  await way.open('A question about your workshop');
  await expect(way.last).toContainText('Sent by Hanne');
  expect(way.wire()).not.toMatch(/Sent by/);

  // One name for the mailbox, and a mail that waits for its hour goes with the name it was pressed with.
  await her.open('Opening hours in January');
  await her.write('reply'); await her.say('We are.'); await her.saved();
  if (her.hand === 'keys') await her.page.keyboard.press('ControlOrMeta+Shift+Enter'); else await her.press(her.button('Send later', her.composer));
  await her.choose(/^Tomorrow morning/);
  await until(() => outgoing(way, 'Re: Opening hours in January')?.state === 'scheduled', 'it does not wait');
  await way.settings();
  await way.press(page.locator('.set-box-head', { hasText: 'Hello' }));
  await way.press(others.getByRole('radio', { name: 'Hello' }));
  await expect(others).toContainText('they see “Hello”');
  await itsHour(way, 'Re: Opening hours in January');
  await until(() => way.went.length === 2, 'the mail did not leave');
  expect(from(way)).toBe('Hanne Vik <hello@studio.example>');
  await her.open('A question about your workshop');
  await her.write('reply'); await her.say('Do bring a coat.'); await her.saved();
  await expect(her.composer.locator('.who-line')).toContainText('from hello@ as Hello');
  await her.send();
  await way.gone(3);
  expect(from(way)).toBe('Hello <hello@studio.example>');
  // Her own replies and her own settings: what Maya keeps for all she can only use.
  await her.settings();
  await expect(her.page.locator('.kept-reply')).toContainText('A place');
  await expect(her.button('Change A place')).toHaveCount(0);
  await her.page.context().close();
  expect(MAYA).toBeTruthy();
});
