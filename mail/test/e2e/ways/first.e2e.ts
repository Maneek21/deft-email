/** The first minutes: signing in, one's own mailbox with servers that nobody can guess, a password that is wrong, and the list with everything in it. Later the password changes, and at last the mailbox goes. */
import { fakeImap } from '../../../server/providers/imap/test/fake-imap.ts';
import { fakeSmtp } from '../../../server/providers/imap/test/fake-smtp.ts';
import { HOST } from '../../../server/providers/imap/test/rig.ts';
import { mime } from '../../../server/providers/fake/index.ts';
import { BEA, expect, MAYA, test, until, type Way } from './hands.ts';

const HOUR = 3_600_000, NAME = { name: 'Maya Lindqvist', email: MAYA };
type Letter = { subject: string; text: string; messageId: string; at: number; unread?: boolean };
type Servers = { imap: number; smtp: number; tls: 'tls' | 'starttls'; password: string; /** The small servers are told whether what is typed next is wrong. */ wrong(is: boolean): void; deliver(mail: Letter): void; change(password: string): Promise<void>; /** Whether the old password is tried again and again. */ tries(): number; /** How many lie there, without the drafts. */ mails(): number };
/** The servers of a provider nobody knows: small ones that do as they are told, or Dovecot and Postfix. */
async function servers(way: Way): Promise<Servers> {
  const { house } = way;
  if (house) {
    const box = house.box(MAYA, { sent: true });
    return { imap: house.servers.imap.port, smtp: house.servers.smtp.port, tls: 'tls', password: house.password, wrong: () => {}, deliver: (mail) => box.deliver({ ...mail, from: BEA, to: [NAME] }), change: (password) => house.change(MAYA, password), tries: () => 0, mails: () => box.mails().length };
  }
  const [imap, smtp] = await Promise.all([fakeImap(), fakeSmtp({ tls: 'starttls' })]);
  way.closes.push(imap.close, smtp.close);
  const no = 'NO [AUTHENTICATIONFAILED] Invalid credentials';
  return {
    imap: imap.port, smtp: smtp.port, tls: 'starttls', password: 'the right one', wrong: (is) => { imap.login = is ? no : null; }, deliver: ({ unread = true, ...mail }) => { imap.add(Buffer.from(mime({ ...mail, from: BEA, to: [NAME] })), { at: new Date(mail.at), flags: unread ? [] : ['\\Seen'] }); },
    change: async () => { imap.login = no; imap.cutAll(); }, tries: () => imap.heard.filter((line) => /LOGIN|AUTHENTICATE/.test(line)).length, mails: () => imap.letters.filter((one) => !one.labels.has('\\Draft')).length,
  };
}
const letters = (at: Servers) => { for (let i = 14; i >= 1; i--) at.deliver({ subject: `Paper samples ${i}`, text: `The grey one, sample ${i}.`, messageId: `sample-${i}@made-up.example`, at: Date.now() - i * HOUR, unread: i < 4 }); };
const password = (way: Way) => way.page.getByLabel('Password', { exact: true });
const enter = async (way: Way, button: string) => { if (way.hand === 'keys') await way.page.keyboard.press('Enter'); else await way.press(way.button(button)); };
/** From the empty page to the list. */
async function connect(way: Way, at: Servers, wrong = false): Promise<void> {
  const { page } = way;
  await way.fill(page.getByLabel('Email address'), MAYA);
  await enter(way, 'Continue');
  await expect(page.getByText('We do not know this mail provider.')).toBeVisible({ timeout: 15_000 });
  for (const [name, port] of [['Incoming mail (IMAP)', at.imap], ['Outgoing mail (SMTP)', at.smtp]] as const) {
    const door = page.getByRole('group', { name }), safe = door.getByLabel('Security');
    await way.fill(door.getByLabel('Server'), HOST);
    if (at.tls === 'starttls' && port === at.smtp) { if (way.hand === 'keys') { await way.reach(safe); await page.keyboard.type('START'); } else await safe.selectOption('starttls'); }
    await way.fill(door.getByLabel('Port'), String(port));
  }
  if (wrong) {
    await enter(way, 'Connect');
    await expect(page.getByRole('alert')).toContainText('Type the password for this mailbox.');
    at.wrong(true);
    await way.fill(password(way), 'not this one');
    await enter(way, 'Connect');
    // Real servers take their time with a no.
    await expect(page.getByRole('alert')).toContainText('did not accept this address and password', { timeout: 20_000 });
    // Everything else stays as it was typed, and the cursor is where it is put right.
    await expect(password(way)).toBeFocused();
    await expect(page.getByRole('group', { name: 'Incoming mail (IMAP)' }).getByLabel('Port')).toHaveValue(String(at.imap));
  }
  at.wrong(false);
  await way.fill(password(way), at.password);
  await enter(way, 'Connect');
  // The first mailbox needs no message: its mail comes in before one's eyes.
  // Whatever stops it is said on the page, and then here too.
  await until(async () => { const said = (await page.getByRole('alert').allTextContents()).join(' ').trim(); if (said) throw new Error(`it was not connected: ${said}`); return await way.row('Paper samples 1').count() > 0; }, 'the list did not come', 15_000);
}
const box = (way: Way) => way.one.store.mailbox(way.one.store.db.prepare('SELECT id FROM mailboxes').pluck().get() as string);

test.describe('nobody has been here before', () => {
  test.use({ begin: { signedIn: false, boxes: false } });
  test('sign in, connect with servers typed by hand and a wrong password first, and read in the filled list', async ({ way }) => {
    test.setTimeout(60_000);
    const { page } = way, at = await servers(way);
    letters(at);
    await page.goto(way.url);
    await way.press(way.button('Sign in with Deft'));
    await way.allow();
    await expect(page.getByRole('heading', { name: 'Bring in your mail' })).toBeVisible();
    await way.fill(page.getByLabel('Email address'), 'maya at the studio');
    await enter(way, 'Continue');
    await expect(page.getByRole('alert')).toContainText('That does not look like an email address.');
    await connect(way, at, true);
    await expect(page.locator('.row[data-row]').first()).toContainText('Paper samples 1');
    await until(() => box(way)?.health.state === 'live', 'the mailbox did not fill');
    // Every mail once, the newest first, and the three that nobody has read are counted.
    const { threads } = (await way.caller.ask('threads', { in: { where: 'inbox', limit: 200 } })).body as { threads: { subject: string; unread: number | boolean }[] };
    expect(threads.map((one) => one.subject)).toEqual(Array.from({ length: 14 }, (_, i) => `Paper samples ${i + 1}`));
    expect(threads.filter((one) => one.unread).length).toBe(3);
    await way.open('Paper samples 3');
    await expect(way.words('The grey one, sample 3.')).toBeVisible();
    expect(at.mails()).toBe(14);
    expect(way.one.store.db.prepare('SELECT count(*) FROM mailboxes').pluck().get()).toBe(1);
  });
});

test.describe('later', () => {
  test.use({ begin: { boxes: false, ends: false } });
  test('the password changes at the provider: it is said once, one signs in again, and nothing is missing; then the mailbox is taken out of Email', async ({ way }) => {
    test.setTimeout(60_000);
    const { page } = way, at = await servers(way);
    letters(at);
    await expect(page.getByRole('heading', { name: 'Bring in your mail' })).toBeVisible();
    await connect(way, at);
    await until(() => box(way)?.health.state === 'live', 'the mailbox did not fill');
    await way.open('Paper samples 2');
    await way.write('reply');
    await way.say('Number 14, please.');
    await way.saved();
    await way.list();
    await at.change('a new one');
    // A line that breaks is made again later and later while the server is off. The clock looks once a minute, and here it does now.
    way.one.deps.inside.emit('check', box(way)!.id);
    await until(() => box(way)?.health.state === 'signed-out', 'nobody saw that the password is another one', 20_000);
    const notice = page.locator('.notice', { hasText: 'is signed out.' }), tries = at.tries();
    if (way.hand !== 'touch') await page.keyboard.press('Escape');
    await expect(notice).toBeVisible();
    at.deliver({ subject: 'After the change', text: 'Here again.', messageId: 'after@made-up.example', at: Date.now() });
    way.one.clock.ahead += HOUR;
    way.one.deps.inside.emit('check', box(way)!.id);
    await page.waitForTimeout(400);
    expect(at.tries()).toBe(tries);
    await way.press(notice.getByRole('button', { name: 'Sign in again' }));
    await expect(password(way)).toBeVisible();
    at.wrong(false);
    await way.fill(password(way), 'a new one');
    await enter(way, 'Sign in');
    await expect(notice).toHaveCount(0);
    await expect(way.row('After the change')).toBeVisible({ timeout: 15_000 });
    await way.open('Paper samples 2');
    await way.press(way.touch ? way.button('Go on') : way.button('Go on with your reply'));
    await expect(way.editor).toHaveText('Number 14, please.');
    await way.press(way.button('Close, keep as draft', way.composer));

    // What the page asks about this mailbox in the moment in which it goes finds nothing any more.
    way.watch.quietly(/^(GET \/api\/threads|POST \/api\/threads\/read) 404$/);
    // Taken out of Email. It says what is lost with it, and at the provider nothing changes.
    const there = at.mails();
    await way.settings();
    const mine = page.locator('.set-box', { hasText: MAYA });
    if (!await mine.getByRole('button', { name: 'Disconnect this mailbox' }).isVisible()) await way.press(mine.getByRole('button', { name: new RegExp(MAYA) }));
    await way.press(mine.getByRole('button', { name: 'Disconnect this mailbox' }));
    await way.press(mine.getByRole('button', { name: 'Disconnect', exact: true }));
    await expect(mine.getByRole('alert')).toContainText('Disconnect it all the same?');
    await way.press(mine.getByRole('button', { name: 'Disconnect', exact: true }));
    await expect(way.toasts).toContainText('Your mail is still with your mail provider.');
    // Said once, whichever of the answer and the stream comes first.
    await expect(way.toasts.getByText('is disconnected.')).toHaveCount(1);
    await expect.poll(() => way.one.store.db.prepare('SELECT count(*) FROM mailboxes').pluck().get()).toBe(0);
    expect(await page.content()).not.toContain('Paper samples');
    expect(at.mails()).toBe(there);
  });
});
