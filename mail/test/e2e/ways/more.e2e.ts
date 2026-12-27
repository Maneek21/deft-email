/** The rest of a day: two mailboxes in one list, invitations, lists one leaves, somebody one blocks, pictures, the original and paper. */
import { readFileSync } from 'node:fs';
import { doors } from '../../../server/send/answers.ts';
import { BEA, expect, HELLO, IVO, MAYA, OSCAR, outgoing, test, until, type Way } from './hands.ts';

const SOFIA = { name: 'Sofia Lindgren', email: 's.lindgren@tidewatermuseum.example' }, NEWS = { name: 'Plain Numbers', email: 'letters@plainnumbers.example' };
const invite = (way: Way) => way.page.getByRole('region', { name: 'Invitation' }), dialog = (way: Way) => way.page.getByRole('dialog');
const head = (id: string, from: { name: string; email: string }, subject: string, ...more: string[]) => [`Message-ID: <${id}@made-up.example>`, `From: ${from.name} <${from.email}>`, `To: ${MAYA}`, `Subject: ${subject}`, `Date: ${new Date().toUTCString()}`, 'MIME-Version: 1.0', ...more];
const mail = (...lines: string[]) => Buffer.from(lines.join('\r\n'));
/** The next Wednesday, ten to eleven in the morning, UTC. */
const WEDNESDAY = (() => { const day = new Date(Date.now() + ((3 - new Date().getUTCDay() + 7) % 7 || 7) * 86_400_000).toISOString().slice(0, 10).replace(/-/g, ''); return [`${day}T100000Z`, `${day}T110000Z`] as const; })();
const invitation = mail(...head('walk-1', SOFIA, 'A walk through the new rooms', 'Content-Type: multipart/mixed; boundary="b"'), '', '--b', 'Content-Type: text/plain', '', 'Do you come along?', '--b', 'Content-Type: text/calendar; charset=utf-8; method=REQUEST', '',
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Made up//EN', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:walk@made-up.example', `DTSTAMP:${WEDNESDAY[0]}`, `DTSTART:${WEDNESDAY[0]}`, `DTEND:${WEDNESDAY[1]}`, 'SUMMARY:A walk through the new rooms', 'LOCATION:Main entrance', `ORGANIZER;CN=${SOFIA.name}:mailto:${SOFIA.email}`, `ATTENDEE;CN=Maya Lindqvist;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${MAYA}`, 'END:VEVENT', 'END:VCALENDAR', '--b--', '');
/** What an answer to an invitation says, out of its calendar part. */
const says = (wire: Uint8Array) => /PARTSTAT=([A-Z]+)/.exec(Buffer.from(wire).toString().replace(/\r\n[ \t]/g, '') + [...Buffer.from(wire).toString().matchAll(/\r\n\r\n([A-Za-z0-9+/=\r\n]{20,}?)\r\n--/g)].map(([, one]) => Buffer.from(one!, 'base64').toString().replace(/\r\n[ \t]/g, '')).join('\n'))?.[1];

test('two mailboxes in one list: each mail says where it is, and an answer goes out from there', async ({ way }) => {
  const { page } = way;
  await expect(page.locator('.row[data-row]')).toHaveCount(7);
  way.hello.box.deliver({ from: IVO, to: [{ name: '', email: HELLO }], subject: 'Two places on Saturday', text: 'Could we be two?', messageId: 'two-1@made-up.example' });
  await expect(way.row('Two places on Saturday')).toBeVisible();
  await way.open('Two places on Saturday');
  await way.write('reply');
  await way.say('Yes, there is room.');
  await way.saved();
  await way.send();
  await way.gone(1);
  expect([way.hello.box.went.length, way.maya.box.went.length]).toEqual([1, 0]);
  expect(way.wire()).toMatch(new RegExp(`^From: .*${HELLO}`, 'm'));
  await way.lies('two-1@made-up.example', 'inbox');
});

test('an invitation: yes, then maybe, then no, then yes again; each goes as one mail, and one that is changed in time never leaves', async ({ way }) => {
  way.maya.box.deliver({ raw: invitation });
  await way.open('A walk through the new rooms');
  await expect(invite(way)).toContainText('Main entrance');
  const press = (name: 'Yes' | 'Maybe' | 'No') => way.press(invite(way).getByRole('button', { name, exact: true })), on = (name: string) => expect(invite(way).getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
  let n = 0;
  for (const [name, word] of [['Yes', 'ACCEPTED'], ['Maybe', 'TENTATIVE'], ['No', 'DECLINED']] as const) {
    await press(name);
    await expect(way.toasts).toContainText(`You said ${name.toLowerCase()}. The mail to Sofia goes`);
    await on(name);
    const went = await way.gone(++n);
    expect([went.length, went.at(-1)!.to, says(went.at(-1)!.wire)]).toEqual([n, [SOFIA.email], word]);
  }
  // Two in a row: only the last one counts.
  await press('Maybe');
  await expect(way.toasts).toContainText('You said maybe.');
  await press('Yes');
  await expect(way.toasts).toContainText('You said yes.');
  await on('Yes');
  await until(() => (way.one.store.db.prepare("SELECT count(*) FROM outgoing WHERE closed_at IS NULL AND state = 'held'").pluck().get() as number) === 1);
  const went = await way.gone(4);
  way.later(60_000);
  await way.page.waitForTimeout(200);
  expect([went.length, says(went.at(-1)!.wire)]).toEqual([4, 'ACCEPTED']);
  await way.load();
  await way.open('A walk through the new rooms');
  await on('Yes');
});

test('leaving a list by one press', async ({ way }) => {
  const asked: string[] = [], real = doors.pressOut;
  doors.pressOut = async (address) => { asked.push(address); return { done: true }; };
  try {
    way.maya.box.deliver({ raw: mail(...head('list-1', NEWS, 'Numbers of the week', 'List-Id: <plain.numbers.example>', 'List-Unsubscribe: <https://plainnumbers.example/leave?u=1>', 'List-Unsubscribe-Post: List-Unsubscribe=One-Click', 'Content-Type: text/plain'), '', 'Seven.', '') });
    await way.open('Numbers of the week');
    await way.press(way.button('Unsubscribe'));
    await expect(dialog(way)).toContainText('Email tells plainnumbers.example that you want to leave.');
    expect(asked).toEqual([]);
    await way.press(dialog(way).getByRole('button', { name: 'Unsubscribe' }));
    await expect(way.toasts).toContainText('You have left this list.');
    expect([asked, way.went]).toEqual([['https://plainnumbers.example/leave?u=1'], []]);
  } finally { doors.pressOut = real; }
});

test('leaving a list by mail, once taken back and once for good', async ({ way }) => {
  way.maya.box.deliver({ raw: mail(...head('list-2', NEWS, 'Letters of the week', 'List-Id: <letters.example>', 'List-Unsubscribe: <mailto:stop@plainnumbers.example?subject=leave>', 'Content-Type: text/plain'), '', 'A to K.', '') });
  await way.open('Letters of the week');
  const leave = async () => { await way.press(way.button('Unsubscribe')); await expect(dialog(way)).toContainText('A mail goes from you to stop@plainnumbers.example.'); await way.press(dialog(way).getByRole('button', { name: 'Unsubscribe' })); await expect(way.toasts).toContainText('You leave this list. The mail to stop@plainnumbers.example goes'); };
  await leave();
  await way.undo();
  await expect(way.toasts).toContainText('Not sent.');
  way.later(60_000);
  await way.page.waitForTimeout(200);
  expect(way.went).toEqual([]);
  await leave();
  await way.gone(1);
  expect([way.went[0]!.to, /^Subject: leave\r$/m.test(way.wire())]).toEqual([['stop@plainnumbers.example'], true]);
});

test('leaving a list on its page: it opens only when the person says so, beside the mail', async ({ way }) => {
  way.maya.box.deliver({ raw: mail(...head('list-3', NEWS, 'Festival news', 'List-Id: <festival.example>', 'List-Unsubscribe: <https://northlightfestival.example/stop>', 'Content-Type: text/plain'), '', 'In June.', '') });
  await way.page.context().route('https://northlightfestival.example/**', (route) => route.fulfill({ body: 'You are off the list.' }));
  await way.open('Festival news');
  await way.press(way.button('Unsubscribe'));
  await expect(dialog(way)).toContainText('You can only leave this list on its own page');
  const page = way.page.context().waitForEvent('page');
  await way.press(dialog(way).getByRole('link', { name: 'Open the page' }));
  const other = await page;
  await expect(other.getByText('You are off the list.')).toBeVisible();
  expect(await other.evaluate(() => [document.referrer, window.opener])).toEqual(['', null]);
  await other.close();
  await expect(dialog(way)).toHaveCount(0);
  expect(way.went).toEqual([]);
});

test('somebody is blocked and their mail goes to the bin; let in again it comes to the inbox', async ({ way }) => {
  const more = (n: number) => { way.maya.box.deliver({ from: OSCAR, subject: `Another offer ${n}`, text: 'Cheaper than ever.', messageId: `offer-${n}@made-up.example` }); };
  await way.open('Proof of the cover');
  await way.more(/^Block Oscar Lind/);
  await expect(way.toasts).toContainText(`${OSCAR.email} is blocked. New mail from there goes to the bin.`);
  more(1);
  await way.lies('offer-1@made-up.example', 'bin');
  await expect(way.row('Another offer 1')).toHaveCount(0);
  await way.undo();
  await until(() => !(way.one.store.db.prepare('SELECT count(*) FROM blocked').pluck().get() as number), 'the undo was not told');
  more(2);
  await way.lies('offer-2@made-up.example', 'inbox');
  await way.list();
  await expect(way.row('Another offer 2')).toBeVisible();
  // Once more, and later it is taken back in the settings.
  await way.open('Another offer 2');
  await way.more(/^Block Oscar Lind/);
  await until(() => way.one.store.db.prepare('SELECT count(*) FROM blocked').pluck().get() === 1);
  await way.settings();
  const box = way.page.locator('.set-box', { hasText: MAYA });
  await way.press(box.getByRole('button', { name: new RegExp(MAYA) }));
  await way.press(box.getByRole('button', { name: 'Show them' }));
  await way.press(box.getByRole('button', { name: `Unblock ${OSCAR.email}` }));
  await expect(box).toContainText('Nobody is blocked.');
  more(3);
  await way.lies('offer-3@made-up.example', 'inbox');
});

test('pictures from outside come for one mail when asked, and always from a sender one trusts, until that is taken back', async ({ way }) => {
  const letter = (n: number, from = NEWS) => way.maya.box.deliver({ from, subject: `Picture letter ${n}`, text: 'Look.', html: `<p>Look.</p><img src="${way.outside.url}/letter-${n}.png" alt="Letter ${n}">`, messageId: `picture-${n}@made-up.example` });
  const picture = (n: number) => way.page.locator('.mail-frame').last().contentFrame().getByAltText(`Letter ${n}`), shown = (n: number) => expect(picture(n)).toHaveAttribute('src', /./), hidden = (n: number) => expect(picture(n)).not.toHaveAttribute('src', /./);
  /** So many senders are written down on this device. Nobody loads the page anew sooner than that. */
  const known = (n: number) => expect.poll(() => way.page.evaluate(async () => { const [one] = await indexedDB.databases(), db = await new Promise<IDBDatabase>((go) => { const ask = indexedDB.open(one!.name!); ask.onsuccess = () => go(ask.result); }), all = await new Promise<string[] | undefined>((go) => { const ask = db.transaction('about').objectStore('about').get('shows'); ask.onsuccess = () => go(ask.result as string[] | undefined); }); db.close(); return all?.length ?? 0; })).toBe(n);
  letter(1); letter(2); letter(3); letter(4, BEA);
  await way.open('Picture letter 1');
  await hidden(1);
  expect(way.outside.asked).toEqual([]);
  await way.press(way.button('Show pictures'));
  await shown(1);
  // Only this mail, and only this once.
  await way.open('Picture letter 2');
  await hidden(2);
  await way.press(way.button('Always from Plain Numbers'));
  await shown(2);
  await known(1);
  await way.load();
  await way.open('Picture letter 3');
  await shown(3);
  await expect(way.button('Show pictures')).toHaveCount(0);
  await way.open('Picture letter 4');
  await hidden(4);
  expect(way.outside.asked).toEqual(['/letter-1.png', '/letter-2.png', '/letter-3.png']);
  await way.open('Picture letter 3');
  await way.press(way.page.locator('.message-to').getByRole('button'));
  await way.press(way.button('Ask me again'));
  await expect(way.button('Show pictures')).toBeVisible();
  await known(0);
  await way.load();
  await way.open('Picture letter 2');
  await hidden(2);
});

test('the original is saved as it came, and a thread goes on paper with all of its messages', async ({ way }) => {
  const { page } = way;
  way.maya.box.deliver({ from: BEA, subject: 'Re: Paper samples for the spring book', text: 'And the blue one.', messageId: 'paper-2@made-up.example', answers: ['paper-1@made-up.example'] });
  await until(() => way.one.store.mail(way.maya.id).byMessageId('paper-2@made-up.example').length);
  await way.open('Paper samples for the spring book');
  await expect(page.locator('.message')).toHaveCount(2);
  const file = page.waitForEvent('download');
  await way.more('Save the original');
  const saved = await file;
  expect(saved.suggestedFilename()).toMatch(/\.eml$/);
  expect(readFileSync(await saved.path()).equals(Buffer.from(way.at('paper-2@made-up.example').raw))).toBe(true);
  await page.evaluate(() => {
    const real = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!;
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { get(this: HTMLIFrameElement) { const view = (real.get as () => Window | null).call(this); if (view && this.className === 'print-frame') view.print = () => { Object.assign(window, { printed: [...view.document.querySelectorAll('section > div')].map((one) => one.shadowRoot!.textContent) }); }; return view; } });
  });
  await way.more('Print');
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: string[] }).printed)).toEqual([expect.stringContaining('The grey one comes out a little warm.'), expect.stringContaining('And the blue one.')]);
  expect(outgoing(way, 'Re: Paper samples for the spring book')).toBeUndefined();
});
