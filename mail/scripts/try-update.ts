/**
 * Only on a check branch: an update with data in it, and the way back as the guide says it, on a person's own computer. The Deft and the mail server are made up, the downloads are GitHub's.
 * `node scripts/try-update.ts <tag or commit to begin with> <commit to go to>`. This code is that of the version to go to.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Page } from '../test/help/server.ts';
import { Computer, letter, NOW, signIn, until, windows, world } from './test/computer.ts';

const [, , from, target] = process.argv as [string, string, string, string], LONG = 8 * 60_000, OPEN = /Open Email here: (http:\/\/127\.0\.0\.1:\d+)/, SAME = process.env.SAME_FORM === '1';
const began = Date.now(), must = (is: unknown, words: string) => { if (!is) throw new Error(`not so: ${words}`); console.log(`ok ${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s  ${words}`); };
const same = (is: unknown, was: unknown, words: string) => { if (!isDeepStrictEqual(is, was)) throw new Error(`not so: ${words}\nwas ${JSON.stringify(was, null, 1)}\nis  ${JSON.stringify(is, null, 1)}`); must(true, words); };
const outside = await world(), folder = join(outside.path, 'Documents');

/** The version one has, fetched and unpacked as the guide says. Says where its folder `mail` is. */
async function fetched(into: string): Promise<string> {
  const to = join(folder, into);
  mkdirSync(to, { recursive: true });
  const answer = await fetch(`https://github.com/Maneek21/deft-email/archive/${from}.zip`);
  must(answer.ok, `GitHub gives the download of ${from}`);
  writeFileSync(join(to, 'it.zip'), Buffer.from(await answer.arrayBuffer()));
  if (process.platform === 'linux') execFileSync('unzip', ['-q', 'it.zip'], { cwd: to }); else execFileSync(windows ? 'C:\\Windows\\System32\\tar.exe' : 'tar', ['-xf', 'it.zip'], { cwd: to });
  return join(to, readdirSync(to).find((one) => one.startsWith('deft-email'))!, 'mail');
}
const ok = async (page: Page, name: Parameters<Page['ask']>[0], how: object = {}) => { const { status, body } = await page.ask(name, how as never); if (status !== 200) throw new Error(`${name} answered ${status}: ${JSON.stringify(body)}`); return body; };
/** Everything of hers that is nowhere else than in Email, and what stands in the list. */
async function all(page: Page, box: string) {
  const { drafts } = await ok(page, 'drafts'), places: Record<string, unknown> = {};
  for (const where of ['inbox', 'snoozed', 'sent', 'archive']) {
    const { threads } = await ok(page, 'threads', { in: { where } });
    places[where] = await Promise.all(threads.map(async (one: { id: string; subject: string; starred: boolean; unread: boolean; snoozedUntil: number | null; notes: number }) => ({ subject: one.subject, starred: one.starred, unread: one.unread, until: one.snoozedUntil, notes: one.notes ? (await ok(page, 'notes', { params: { id: one.id } })).notes.map((note: { text: string }) => note.text) : [] })));
    (places[where] as { subject: string }[]).sort((a, b) => a.subject.localeCompare(b.subject));
  }
  return {
    drafts: drafts.map((one: { subject: string; html: string; to: { email: string }[]; files: { name: string; size: number }[] }) => ({ subject: one.subject, html: one.html, to: one.to.map((it) => it.email), files: one.files.map(({ name, size }) => [name, size]) })).sort((a: { subject: string }, b: { subject: string }) => a.subject.localeCompare(b.subject)),
    waits: (await ok(page, 'outgoing')).outgoing.map((one: { subject: string; state: string; at: number }) => [one.subject, one.state]),
    rules: (await ok(page, 'rules', { params: { id: box }, in: { since: 0 } })).rules.map((one: { when: unknown; then: unknown }) => [one.when, one.then]),
    replies: (await ok(page, 'replies')).replies.map((one: { name: string; html: string }) => [one.name, one.html]),
    settings: (await ok(page, 'me')).settings, places,
  };
}
const line = (words: string) => console.log(`\n── ${words}`);

try {
  mkdirSync(folder);
  const mail = await fetched('first'), was = (JSON.parse(readFileSync(join(mail, 'package.json'), 'utf8')) as { version: string }).version;
  for (const [subject, text] of [['Paper samples', 'The three samples have arrived.'], ['Invoice 14', 'It is attached.'], ['Lunch on Friday', 'At one?'], ['Old news', 'Nothing new.']] as const) outside.imap.add(letter(subject, text));
  const it = new Computer(outside, 'maya', { DEFT_EMAIL_UPDATE: `https://codeload.github.com/Maneek21/deft-email/tar.gz/${target}` });

  line(`${from}, which calls itself ${was}, with data in it`);
  let one = it.start(mail);
  try {
    await one.shows('What is the address of your Deft?', 60_000);
    one.type(outside.deft.url);
    const base = (await one.shows(OPEN, LONG))[1]!;
    await one.shows(`This is version ${was}.`);
    must(true, `the window says that it is version ${was}`);
    const page = await signIn(base), box = (await ok(page, 'connect', { in: { kind: 'password', email: 'maya@home.example', password: 'made up', servers: outside.servers } })).mailbox.id as string;
    const list = async () => (await ok(page, 'threads', { in: { where: 'inbox' } })).threads as { id: string; subject: string; version: number }[];
    await until(async () => (await list()).length === 4, 'the mail did not come', 60_000);
    const of = async (subject: string) => (await list()).find((x) => x.subject === subject)!, key = () => crypto.randomUUID();
    const act = async (subject: string, what: object) => { const { id, version } = await of(subject); await ok(page, 'act', { in: { id: key(), threads: [{ id, seen: version }], ...what } }); };

    const first = await ok(page, 'newDraft', { in: { key: key(), mode: 'new', mailbox: box, to: [{ name: 'Bea Oduya', email: 'bea@lanternbooks.example' }], subject: 'Not finished yet', html: '<p>Dear Bea,</p>' } });
    await ok(page, 'saveDraft', { params: { id: first.id }, in: { revision: first.revision, html: '<p>Dear Bea,</p><p>the grey is too warm, and</p>' } });
    const answer = await ok(page, 'thread', { params: { id: (await of('Paper samples')).id } });
    await ok(page, 'newDraft', { in: { key: key(), mode: 'reply', mailbox: box, answers: answer.messages.at(-1).id, html: '<p>Thank you, all three are here.</p>' } });
    const later = await ok(page, 'newDraft', { in: { key: key(), mode: 'new', mailbox: box, to: [{ name: '', email: 'oscar@harbourprint.example' }], subject: 'For next week', html: '<p>See you on Monday.</p>' } });
    await ok(page, 'send', { params: { id: later.id }, in: { key: key(), revision: later.revision, at: Date.now() + 5 * 86_400_000 } });
    await ok(page, 'addNote', { params: { id: (await of('Invoice 14')).id }, in: { key: key(), text: 'Ask for the number of the order first.', mentions: [] } });
    await ok(page, 'newReply', { in: { key: key(), name: 'Thanks', html: '<p>Thank you, I look at it today.</p>', mailbox: null } });
    await ok(page, 'settings', { in: { undoSeconds: 17, theme: 'dark' } });
    await ok(page, 'newRule', { params: { id: box }, in: { key: key(), when: { from: { domain: 'lanternbooks.example' } }, then: { star: true } } });
    await act('Old news', { do: 'star', star: true });
    await act('Lunch on Friday', { do: 'snooze', until: Date.now() + 3 * 86_400_000 });
    const before = await all(page, box);
    console.log(JSON.stringify(before, null, 1));
    must(before.drafts.length >= 2 && before.waits.length === 1 && before.replies.length === 1 && before.rules.length === 1, 'two drafts, a mail that waits for next week, a note, a snooze, a star, a rule, a saved reply and settings are there');

    line(`u brings ${target.slice(0, 8)}, which calls itself ${NOW}`);
    await one.talk([/^/, 'b'], [/The newest: \d.*type its folder/, '']);
    const backups = join(it.places.backups, readdirSync(it.places.backups)[0]!), backup = join(backups, readdirSync(backups).filter((name) => name.endsWith('.backup')).sort().at(-1)!);
    must(existsSync(backup), 'a backup was made just before');
    one.mark();
    one.type('u');
    await one.shows('The new version is in use.', LONG);
    await one.shows(`This is version ${NOW}.`, LONG);
    same(await all(page, box), before, 'she is still signed in, and everything is there after the update, letter for letter');
    await ok(page, 'newDraft', { in: { key: key(), mode: 'new', mailbox: box, to: [], subject: 'Written later', html: '<p>With the new one.</p>' } });
    const after = await all(page, box);

    line('The way back, as the guide says it: the version from before is fetched, x, 2, yes');
    const again = await fetched('second');
    one.mark();
    await one.talk([/^/, 'x'], ['or 2 to remove the program and keep your data', '2'], ['Type yes to go on', 'yes']);
    await one.shows('Your data is still here');
    const copy = /right before the last update:\s*\n\s+(\S[^\n]*workspace\.db)/.exec(one.said().replaceAll('\r', ''))?.[1]?.trim();
    await one.read();
    must(copy && existsSync(copy), `the window says where the data from right before the update lies: ${copy}`);
    one = it.start(again);
    if (SAME) { await one.shows(`This is version ${was}.`, LONG); same(await all(page, box), after, `${from} opens it at once, with everything`); }
    else {
      await one.shows('Your mail was last opened by a newer version of Email. Type u to fetch the newest version. Your data stays as it is.', LONG);
      must(true, `${from} says that a newer version has opened the data, and leaves it alone`);
      const back = async (path: string, which: string) => {
        one.mark();
        await one.talk([/^/, 'r'], ['type its folder', path], ['Bring it back?', 'yes']);
        await one.shows('Your mail is back as it was on', LONG);
        await one.shows(OPEN, LONG);
        await signIn(base, 'u_maya', page);
        // The mail is fetched anew, and what waited is on hold: she decides.
        await until(async () => (await list()).length >= 3, 'the mail did not come again', 90_000);
        await until(async () => isDeepStrictEqual((await all(page, box)).places, before.places), 'the places are not as they were', 60_000).catch(async (error: Error) => { throw new Error(`${error.message}\nwas ${JSON.stringify(before.places)}\nis  ${JSON.stringify((await all(page, box)).places)}`); });
        const now = await all(page, box);
        console.log(`     what waits now: ${JSON.stringify(now.waits)}`);
        same({ ...now, waits: null }, { ...before, waits: null }, `${which} brings it back: ${from} opens it, and all is as it was right before the update`);
        must(now.waits.length === 1, 'the mail that waited is there, and nobody has sent it');
      };
      await back(copy!, 'the copy that Email made by itself');
      await back(backup, 'the backup made with b');
    }

    line('And forward once more');
    const last = await all(page, box);
    one.mark();
    one.type('u');
    await one.shows('The new version is in use.', LONG);
    await one.shows(`This is version ${NOW}.`, LONG);
    same(await all(page, box), last, 'the update a second time: everything is there');
    must(outside.smtp.taken.length === 0, 'in all of this no mail went out');
    one.type('q');
    must(await one.ended === 0, 'q ends it');
  } catch (error) { console.log(`--- the window:\n${one.said().slice(-4000)}`); throw error; } finally { one.type('q'); one.process.stdin!.end(); await one.ended; }
} finally { await outside.stop(); }
process.exit(0);
