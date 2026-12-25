/** Writing, from the first letter to the mail in Sent. What truly left is read at the made-up provider, word for word. */
import type { Locator } from '@playwright/test';
import { BEA, expect, IVO, MAYA, OSCAR, outgoing, SEEDS, test, until, type Way } from './hands.ts';

const PAPER = 'Paper samples for the spring book', PROOF = 'Proof of the cover';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
/** The words of a mail as they left, out of its parts. */
const parts = (wire: string) => [...wire.matchAll(/\r\n\r\n([A-Za-z0-9+/=\r\n]{8,}?)\r\n(?=--|$)/g)].map(([, one]) => Buffer.from(one!, 'base64').toString('utf8')).join('\n') + wire.replace(/=\r\n/g, '');
const field = (way: Way, name: string): Locator => way.page.getByRole('combobox', { name, exact: true });
/** People, as one types them: a comma ends each. */
async function to(way: Way, line: 'To' | 'Cc' | 'Bcc', ...emails: string[]): Promise<void> {
  if (!await field(way, line).count()) await way.press(way.button(line, way.composer));
  if (!await field(way, line).evaluate((el) => el === document.activeElement)) { if (way.hand === 'keys') await way.reach(field(way, line)); else await way.press(field(way, line)); }
  for (const one of emails) await way.page.keyboard.type(`${one},`);
  for (const one of emails) await expect(way.composer.locator('.to-chip', { hasText: new RegExp(`${one.split('@')[0]}|${SEEDS.find((it) => it.from?.email === one)?.from?.name ?? one}`, 'i') })).toBeVisible();
}
const subject = async (way: Way, text: string) => way.fill(way.page.getByLabel('Subject'), text);

test('a new mail to several people, with Cc and Bcc: each gets it once, and nobody sees who else got it blind', async ({ way }) => {
  await way.write('new');
  await to(way, 'To', BEA.email);
  await to(way, 'Cc', OSCAR.email);
  await to(way, 'Bcc', IVO.email);
  await subject(way, 'Plan for the week');
  await way.say('Hi all,\n\nWe meet on Tuesday.');
  await way.saved();
  await way.send();
  await expect(way.toasts).toContainText(/Sending in \d s/);
  expect(way.went).toEqual([]);
  const [mail] = await way.gone(1);
  expect(mail!.to.sort()).toEqual([BEA.email, IVO.email, OSCAR.email]);
  expect(way.wire()).toMatch(new RegExp(`^To: .*${BEA.email}`, 'm'));
  expect(way.wire()).toMatch(new RegExp(`^Cc: .*${OSCAR.email}`, 'm'));
  expect(way.wire()).not.toContain(IVO.email);
  await expect(way.toasts).toContainText('Sent.');
  await way.goTo('Sent');
  await expect(way.row('Plan for the week')).toBeVisible();
  await way.open('Plan for the week');
  await expect(way.words('We meet on Tuesday.')).toBeVisible();
  await way.goTo('Drafts');
  await expect(way.page.locator('.row')).toHaveCount(0);
});

test('reply, and reply to all: the right people, the thread, and the older mail under it', async ({ way }) => {
  way.maya.box.deliver({ from: BEA, to: [{ name: 'Maya Lindqvist', email: MAYA }, OSCAR], cc: [IVO], subject: 'Who comes on Friday?', text: 'I count four of us.', messageId: 'friday-1@made-up.example' });
  await way.open(PAPER);
  await way.write('reply');
  await way.say('Number 14 is cooler.');
  await way.saved();
  await way.send();
  await expect(way.last).toContainText('Goes out in a moment');
  await way.gone(1);
  expect([way.went[0]!.to, /^In-Reply-To: <paper-1@made-up.example>\r$/m.test(way.wire()), parts(way.wire()).includes('The grey one comes out a little warm.')]).toEqual([[BEA.email], true, true]);
  await expect(way.page.locator('.message')).toHaveCount(2);
  await way.open('Who comes on Friday?');
  await way.write('all');
  await way.say('I come too.');
  await way.saved();
  await way.send();
  await way.gone(2);
  expect(way.went[1]!.to.sort()).toEqual([BEA.email, IVO.email, OSCAR.email]);
  expect(way.wire()).toMatch(new RegExp(`^Cc: .*${IVO.email}`, 'm'));
});

test('a mail is passed on with its file, and the file is the very same', async ({ way }) => {
  const bytes = Buffer.from('%PDF-1.4 the proof, page by page');
  way.maya.box.deliver({ raw: Buffer.from(['Message-ID: <file-1@made-up.example>', `From: Oscar Lind <${OSCAR.email}>`, `To: ${MAYA}`, 'Subject: The proof as a file', `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain', '', 'Here it is.', '--b', 'Content-Type: application/pdf; name="Proof.pdf"', 'Content-Disposition: attachment; filename="Proof.pdf"', 'Content-Transfer-Encoding: base64', '', bytes.toString('base64'), '--b--', ''].join('\r\n')) });
  await way.open('The proof as a file');
  await way.write('forward');
  await expect(way.page.getByLabel('Subject')).toHaveValue('Fwd: The proof as a file');
  await expect(way.page.getByRole('list', { name: 'Files of this mail' })).toContainText('Proof.pdf');
  await to(way, 'To', IVO.email);
  await way.say('Please look at page two.');
  await way.saved();
  await way.send();
  await way.gone(1);
  expect(way.went[0]!.to).toEqual([IVO.email]);
  expect(way.wire().replace(/\r\n/g, '')).toContain(bytes.toString('base64'));
  expect(parts(way.wire())).toContain('Here it is.');
});

test('files by drag, by paste and by the button, and a picture in the text: each is in the mail once', async ({ way }) => {
  const { page } = way, files = page.getByRole('list', { name: 'Files of this mail' });
  await way.open(PROOF);
  await way.write('reply');
  await way.say('Here is the plan, attached.');
  // The button, as one chooses files.
  const chooser = page.waitForEvent('filechooser');
  await way.press(way.button('Attach files', way.composer));
  await (await chooser).setFiles([{ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 plan') }]);
  await expect(files).toContainText('plan.pdf');
  // Out of the clipboard, into the text.
  await way.say(' ');
  await page.evaluate((data) => {
    const give = new DataTransfer();
    give.items.add(new File([Uint8Array.from(atob(data), (one) => one.charCodeAt(0))], 'sketch.png', { type: 'image/png' }));
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: give, bubbles: true, cancelable: true }));
  }, PNG.toString('base64'));
  await expect(way.editor.locator('img')).toHaveCount(1);
  // Dropped on the mail.
  await way.composer.evaluate((el) => { const give = new DataTransfer(); give.items.add(new File(['room one, room two'], 'rooms.txt', { type: 'text/plain' })); for (const kind of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(kind, { dataTransfer: give, bubbles: true, cancelable: true })); });
  await expect(files).toContainText('rooms.txt');
  await expect(files.locator('.up-going')).toHaveCount(0);
  await way.saved();
  await way.send();
  await way.gone(1);
  const wire = way.wire();
  expect(['plan.pdf', 'rooms.txt', 'sketch.png'].map((name) => wire.match(new RegExp(`filename="?${name}`, 'g'))?.length)).toEqual([1, 1, 1]);
  const [, cid] = /^Content-ID: <(.+?)>/im.exec(wire)!;
  expect(parts(wire)).toContain(`cid:${cid}`);
  // And it stands in the thread as it was written.
  await expect(way.last.locator('.mail-frame').contentFrame().locator('img')).toBeVisible();
});

test('a signature is seen under the words, can be left out, and another address sends the mail', async ({ way }) => {
  way.one.store.changeMailbox(way.maya.id, { signature: '<p>Maya Lindqvist<br>Studio</p>', sendAs: [{ name: 'Maya Lindqvist', email: MAYA, from: 'provider' }, { name: 'Maya at the press', email: 'press@studio.example', from: 'provider' }] });
  await way.load();
  await way.write('new');
  await expect(way.composer.getByRole('group', { name: 'Your signature' })).toContainText('Studio');
  await to(way, 'To', BEA.email);
  await subject(way, 'With my name');
  await way.say('Hello Bea.');
  await way.saved();
  await way.send();
  await way.gone(1);
  expect(parts(way.wire())).toContain('Maya Lindqvist<br>Studio');
  expect(way.wire()).toMatch(new RegExp(`^From: .*${MAYA}`, 'm'));
  await way.list();
  await way.write('new');
  await to(way, 'To', BEA.email);
  const from = way.page.getByLabel('From');
  if (way.hand === 'keys') { await way.reach(from); await way.page.keyboard.type('press@'); } else await from.selectOption({ label: 'press@studio.example' });
  await expect(from).toHaveValue(/press@studio\.example$/);
  await subject(way, 'From the press');
  await way.press(way.button('Leave the signature out', way.composer));
  await way.say('Hello Bea, once more.');
  await way.saved();
  await way.send();
  await way.gone(2);
  expect(way.wire()).toMatch(/^From: .*press@studio\.example/m);
  expect(parts(way.wire())).not.toContain('Studio</p>');
});

test('sent later: it stands in Scheduled, its hour is changed, and it goes then and not before', async ({ way }) => {
  const { page } = way;
  await way.open(PAPER);
  await way.write('reply');
  await way.say('I send you a sheet.');
  await way.saved();
  if (way.hand === 'keys') await page.keyboard.press('ControlOrMeta+Shift+Enter'); else await way.press(way.button('Send later', way.composer));
  await way.choose(/^Tomorrow morning/);
  await expect(way.toasts).toContainText('Goes out tomorrow, 8:00 AM.');
  const first = outgoing(way, `Re: ${PAPER}`)!;
  expect(first.state).toBe('scheduled');
  await way.goTo('Scheduled');
  const row = page.locator('.row', { hasText: PAPER });
  await expect(row).toContainText(/tomorrow, 8:00 AM/i);
  await way.openWritten(PAPER);
  await way.press(way.button('Change the time', page.locator('main')));
  // Another hour, typed by hand.
  const time = page.getByLabel('Another time'), day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10), at = Date.parse(`${day}T09:30:00+01:00`) + (new Date(`${day}T12:00:00Z`).toLocaleString('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit' }) === '14' ? -3_600_000 : 0);
  await time.fill(`${day}T09:30`);
  await way.press(page.locator('.menu').getByRole('button', { name: 'Change', exact: true }));
  await until(() => { const now = outgoing(way, `Re: ${PAPER}`)!; return now.id !== first.id && now.state === 'scheduled' && now.goes_at === at; }, 'the hour was not changed');
  const { goes_at: hour } = outgoing(way, `Re: ${PAPER}`)!;
  way.later(first.goes_at - way.one.now() + 60_000);
  await page.waitForTimeout(400);
  expect(way.went).toEqual([]);
  way.later(hour - way.one.now() + 1000);
  await until(() => way.went.length === 1, 'it did not go at its hour');
});

test('a mail that is taken back never leaves, and every word of it is there; sent now it goes at once', async ({ way }) => {
  await way.open(PAPER);
  await way.write('reply');
  await way.say('Number 14 is cooler than this one.');
  await way.saved();
  await way.send();
  await expect(way.toasts).toContainText(/Sending in \d s/);
  await way.undo();
  await expect(way.editor).toHaveText('Number 14 is cooler than this one.');
  await expect(way.editor).toBeFocused();
  way.later(60_000);
  await way.page.waitForTimeout(400);
  expect(way.went).toEqual([]);
  await way.say(' Or not.');
  await way.saved();
  if (way.hand === 'keys') await way.page.keyboard.press('ControlOrMeta+Shift+Enter'); else await way.press(way.button('Send later', way.composer));
  await way.choose(/^Tomorrow morning/);
  await until(() => outgoing(way, `Re: ${PAPER}`)!.state === 'scheduled');
  await way.press(way.button('Send now', way.page.locator('main')));
  await way.gone(1);
  expect(parts(way.wire())).toContain('Number 14 is cooler than this one. Or not.');
});

test('one draft in two tabs: it goes on in both, nothing is written over, and it is sent once', async ({ way }) => {
  await way.write('new');
  await to(way, 'To', BEA.email);
  await subject(way, 'Two tabs');
  await way.say('From the first.');
  await way.saved();
  const second = way.in(await way.page.context().newPage());
  await second.load();
  await second.goTo('Drafts');
  await second.openWritten('Two tabs');
  await expect(second.editor).toHaveText('From the first.');
  await second.say(' From the second.');
  await second.saved();
  // The first one shows it too, and goes on from there.
  await expect(way.editor).toHaveText('From the first. From the second.');
  await way.page.bringToFront();
  await way.say(' And the first again.');
  await way.saved();
  await expect(second.editor).toHaveText('From the first. From the second. And the first again.');
  await way.send();
  await expect(second.toasts).toContainText('This draft was sent from another place.');
  await way.gone(1);
  expect(parts(way.wire())).toContain('From the first. From the second. And the first again.');
  await second.page.close();
});

test('the browser is closed in the middle of a sentence, and every letter is there afterwards', async ({ way }) => {
  const { page } = way;
  await way.open(PAPER);
  await way.write('reply');
  await way.page.keyboard.type('Dear Bea, the grey one is');
  // No moment to save: the tab goes as it is.
  const context = page.context();
  await page.close();
  const next = way.in(await context.newPage());
  await next.load();
  await next.open(PAPER);
  await next.press(next.touch ? next.button('Go on') : next.button('Go on with your reply'));
  await expect(next.editor).toHaveText('Dear Bea, the grey one is');
  await next.say(' too warm.');
  await next.saved();
  await next.send();
  await next.gone(1);
  expect(parts(next.wire())).toContain('Dear Bea, the grey one is too warm.');
});
