/** Looking for a mail: with every word the search knows, in one mailbox and in all, with a provider that takes its time, and for what is not there. */
import { BEA, expect, HELLO, IVO, MAYA, OSCAR, SEEDS, test, until, type Way } from './hands.ts';

const DAY = 86_400_000, day = (back: number) => new Date(Date.now() - back * DAY).toISOString().slice(0, 10);
const PLAN = Buffer.from(['Message-ID: <plan-1@made-up.example>', `From: Oscar Lind <${OSCAR.email}>`, `To: ${MAYA}`, `Cc: Ivo Marsh <${IVO.email}>`, 'Subject: Floor plan', `Date: ${new Date(Date.now() - 20 * DAY).toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '', '--b', 'Content-Type: text/plain', '', 'The spring plan is in the file.', '--b', 'Content-Type: application/pdf; name="Rooms.pdf"', 'Content-Disposition: attachment; filename="Rooms.pdf"', 'Content-Transfer-Encoding: base64', '', 'JVBERi0xLjQ=', '--b--', ''].join('\r\n'));
const field = (way: Way) => way.page.getByRole('searchbox', { name: 'Search mail' }), line = (way: Way) => way.page.locator('.search-line');
async function look(way: Way, text: string): Promise<void> {
  if (!await field(way).count() || !await field(way).evaluate((el) => el === document.activeElement)) { if (way.hand === 'keys') await way.page.keyboard.press('/'); else if (way.touch && !await field(way).count()) await way.press(way.button('Search')); else await way.press(field(way)); }
  await way.page.keyboard.press('ControlOrMeta+a');
  await way.page.keyboard.type(text);
}
const found = (way: Way) => way.page.$$eval('.rows .row[data-row] .row-subject', (all) => all.map((one) => { const own = one.cloneNode(true) as Element; own.querySelector('.row-snippet')?.remove(); return own.textContent!.trim(); }).sort());

test('every word the search knows finds what it says, and the same without a line', async ({ way }) => {
  test.setTimeout(90_000);
  const { maya, hello } = way;
  maya.box.deliver({ raw: PLAN, at: Date.now() - 20 * DAY, unread: false });
  maya.box.deliver({ from: BEA, subject: 'Old spring colours', text: 'From last year.', messageId: 'old-1@made-up.example', at: Date.now() - 25 * DAY, place: 'archive', unread: false });
  maya.box.deliver({ from: IVO, subject: 'Win a spring boat', text: 'Click here.', messageId: 'junk-1@made-up.example', place: 'spam' });
  maya.box.deliver({ from: OSCAR, subject: 'Printed matter', text: 'All printed.', messageId: 'label-1@made-up.example', labels: ['print'], starred: true, unread: false });
  hello.box.deliver({ from: BEA, to: [{ name: '', email: HELLO }], subject: 'Client list', text: 'The list you wanted.', messageId: 'folder-1@made-up.example', place: 'archive', labels: ['clients'], unread: false });
  await until(() => ['plan', 'old', 'junk', 'label'].every((one) => way.one.store.mail(maya.id).byMessageId(`${one}-1@made-up.example`).length) && way.one.store.mail(hello.id).byMessageId('folder-1@made-up.example').length);
  const PAPER = 'Paper samples for the spring book', PROOF = 'Proof of the cover', LUNCH = 'Lunch on Thursday', WALLS = 'Colours of the walls', INVOICE = 'Invoice 2041', SHOP = 'A question about your workshop', HOURS = 'Opening hours in January', FLOOR = 'Floor plan', OLD = 'Old spring colours', JUNK = 'Win a spring boat', PRINTED = 'Printed matter', CLIENTS = 'Client list';
  const cases: [string, string[]][] = [
    ['from:oscar', [PROOF, INVOICE, FLOOR, PRINTED]], ['from:"Ivo Marsh"', [LUNCH, SHOP]], [`to:${HELLO}`, [SHOP, HOURS, CLIENTS]], ['cc:ivo', [FLOOR]], ['subject:invoice', [INVOICE]], ['has:file', [FLOOR]],
    ['is:unread from:oscar', [PROOF]], ['is:read from:oscar', [INVOICE, FLOOR, PRINTED]], ['is:starred', [PRINTED]], ['in:archive', [OLD, CLIENTS]], ['in:spam', [JUNK]], ['in:inbox colours', [WALLS]], ['label:print', [PRINTED]], ['in:clients', [CLIENTS]],
    [`before:${day(22)}`, [OLD]], [`after:${day(22)} before:${day(10)}`, [FLOOR]], ['older_than:3w', [OLD]], ['newer_than:2w spring', [PAPER]], ['"spring book"', [PAPER]], ['spring -book', [FLOOR, OLD]], ['spring in:anywhere', [PAPER, FLOOR, OLD, JUNK]],
  ];
  for (const [words, wanted] of cases) {
    await look(way, words);
    await expect.poll(() => found(way), words).toEqual([...wanted].sort());
    await expect(line(way)).toContainText(`${wanted.length} thread${wanted.length === 1 ? '' : 's'} found`);
  }
  // The texts are on this device by now, and it answers in the same words by itself.
  await until(() => way.page.evaluate(async () => { const [one] = await indexedDB.databases(), db = await new Promise<IDBDatabase>((go) => { const ask = indexedDB.open(one!.name!); ask.onsuccess = () => go(ask.result); }), n = await new Promise<number>((go) => { const ask = db.transaction('threads').objectStore('threads').count(); ask.onsuccess = () => go(ask.result); }); db.close(); return n >= 9; }), 'the texts did not come');
  await way.page.context().setOffline(true);
  for (const [words, wanted] of cases) {
    await look(way, words);
    await expect(line(way)).toContainText('on this device');
    // Of mail that nobody has opened outside of the inbox the text is not here, and it is said what could not be looked for.
    if (!/^(to|cc):/.test(words)) await expect.poll(() => found(way), `${words}, without a line`).toEqual([...wanted].sort());
  }
  await way.page.context().setOffline(false);
  await expect(line(way)).not.toContainText('on this device', { timeout: 20_000 });
});

test('in one mailbox first, then in all of them, and the hit opens at its words', async ({ way }) => {
  const { page } = way, { name } = way.one.store.mailbox(way.maya.id)!;
  await way.list();
  if (way.hand === 'keys') await page.keyboard.press('2'); else if (way.touch) { await way.press(way.button(/change mailbox/)); await way.choose(name); } else { await way.press(way.button('All places, mailboxes and labels')); await way.press(page.getByRole('dialog', { name: 'Places', exact: true }).getByRole('button', { name, exact: true })); }
  await expect(way.row('A question about your workshop')).toHaveCount(0);
  await look(way, 'saturday');
  await expect(line(way)).toContainText(`Nothing found in ${name}`);
  await expect(page.getByRole('heading', { name: 'Nothing found' })).toBeVisible();
  await way.press(way.button('Look in all mailboxes'));
  await expect(line(way)).toContainText('1 thread found');
  if (way.hand === 'keys') await page.keyboard.press('Enter'); else await way.press(way.row('A question about your workshop').locator('[data-main]'));
  await expect(way.words('Is there still a place on Saturday?')).toBeVisible();
  await way.list();
  // The way out of the search is the list one came from.
  if (way.hand === 'keys') { await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); } else await way.press(way.button('Close search'));
  await expect(way.row(SEEDS[0]!.subject!)).toBeVisible();
});

test('a mailbox still fills and its provider takes its time: that is said, the hit comes in by itself, and what nobody has is not found', async ({ way }) => {
  const old = way.one.connect('u_maya', 'archive@studio.example', { style: 'folders' });
  for (let i = 0; i < 700; i++) old.box.deliver({ from: OSCAR, subject: `Order ${i}`, text: i === 690 ? 'The walrus poster is ready.' : 'Printed and packed.', messageId: `order-${i}@made-up.example`, at: Date.now() - (700 - i) * 0 - i * 3_600_000 - DAY, unread: false });
  old.box.behaviour.slowMs = 700;
  way.one.deps.inside.emit('mailbox', old.id);
  await until(() => (way.one.store.mail(old.id).refs().length > 0), 'nothing came', 20_000);
  await way.load();
  await look(way, 'walrus');
  await expect(line(way)).toContainText('Still looking at your mail provider');
  await expect(way.page.getByRole('heading', { name: 'Nothing here yet' })).toBeVisible();
  await expect(way.row('Order 690')).toBeVisible({ timeout: 15_000 });
  await expect(line(way)).not.toContainText('Still looking', { timeout: 15_000 });
  await look(way, 'unicorn');
  await expect(way.page.getByRole('heading', { name: 'Nothing found' })).toBeVisible({ timeout: 25_000 });
  old.box.behaviour.slowMs = 0;
  await way.one.live(old.id, 20_000);
});
