/**
 * Goes the whole way of a person who starts Email on their own computer, on every system, with the real start command: from the first start to the last trace taken away.
 *   node scripts/try-own.ts [the `mail` folder of a clean clone]
 * Fetches the packages from the internet, as the first start does. Everything else is made up.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, resolve } from 'node:path';
import { Computer, later as versionsLater, letter, NOW, signIn, threads, until, windows, world, type Started } from './test/computer.ts';
import { Page } from '../test/help/server.ts';
import { readSettings } from './own/settings.ts';
import { standIn } from './test/github.ts';
import { Tab } from './test/tab.ts';

const SECOND = versionsLater(1), THIRD = versionsLater(2);
const began = Date.now(), must = (is: unknown, words: string) => { if (!is) throw new Error(`not so: ${words}`); console.log(`ok ${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s  ${words}`); };
const outside = await world(), { imap, smtp, deft } = outside, git = (folder: string, ...args: string[]) => execFileSync('git', ['-C', folder, '-c', 'user.name=Test', '-c', 'user.email=test@home.example', ...args], { stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 200_000_000 });
/** Without a folder: this code, in a folder with a space and other letters. */
const mail = process.argv[2] ? resolve(process.argv[2]) : (() => { const to = join(outside.path, 'é ू my program'); git(join(import.meta.dirname, '..', '..'), 'clone', '-q', '.', to); return join(to, 'mail'); })();
const clone = join(mail, '..'), change = (file: string, from: string | RegExp, to: string) => { const path = join(mail, file), before = readFileSync(path, 'utf8'), after = before.replace(from, to); if (after === before) throw new Error(`nothing to change in ${file}`); writeFileSync(path, after); };
const listen = (port: number, answer: Parameters<typeof createServer>[1] = (_, to) => to.end('another program')) => new Promise<Server>((done, fail) => { const one = createServer(answer).once('error', fail).listen(port, '127.0.0.1', () => done(one)); });
const LONG = 8 * 60_000, OPEN = /Open Email here: (http:\/\/127\.0\.0\.1:\d+)/, open: Started[] = [];
const quit = async (one: Started) => { one.type('q'); must(await one.ended === 0, 'typing q ends it, and all is well'); };

try {
  for (const [subject, text] of [['Paper samples', 'The three samples have arrived.'], ['Can we move Thursday?', 'Would 14:00 work instead?'], ['Holiday plan', 'Please write down your days off.']] as const) imap.add(letter(subject, text));

  // ── The first start ───────────────────────────────────────────
  // Whatever runs on this machine: the first door is taken.
  const other = await listen(8790).catch(() => null), maya = new Computer(outside, 'Maya é ू Lindqvist'), start = (...words: string[]) => { const one = maya.start(mail, ...words); open.push(one); return one; };
  let window = start();
  const setup = (await window.shows(/open this one yourself: (\S+)/, 30_000))[1]!;
  must((await (await fetch(setup)).text()).includes('Where is your Deft?'), 'the first page asks for the Deft, while everything is still being fetched');
  const tab = await new Tab(setup).enter(), tell = async (address: string) => (await tab.ask('give', { address })).wrong as string | null;
  must(await new Tab(setup).enter().then(() => false, () => true), 'and the address the browser was started with works only once');
  const twice = start();
  must(await twice.ended === 0 && /running already|just starting/.test(twice.said()), 'a second start in the middle of the first starts nothing');
  must((await tell(`localhost:${(other?.address() as AddressInfo | undefined)?.port ?? 1}`))?.includes(other ? 'is not Deft' : 'does not answer'), 'an address where no Deft is, is not kept');
  must(await tell(`${deft.url.replace('http://', '')}/inbox?x=1`) === null, 'the address of the Deft is taken as somebody copies it, without http and with a path');
  let base = (await window.shows(OPEN, LONG))[1]!;
  must(!other || base !== 'http://127.0.0.1:8790', `another program has the first door, so Email took another one (${base})`);
  must((await tab.ask('state')).url === base, 'the page that waits goes on to the mail');
  must((await (await fetch(base)).text()).includes('<div id="root">'), 'the page of the client is there');

  let page = await signIn(base);
  must((await page.ask('me')).body.person.name === 'Maya Lindqvist', 'she signs in at her Deft and comes back to her own computer');
  const connected = await page.ask('connect', { in: { kind: 'password', email: 'maya@home.example', password: 'a made-up password', servers: outside.servers } });
  must(connected.status === 200, `the made-up mailbox is connected${connected.status === 200 ? '' : `: ${JSON.stringify(connected.body)}`}`);
  await until(async () => (await threads(page)).length === 3, 'the mail did not come', 60_000);
  const [one] = (await threads(page)).filter((it) => it.subject === 'Paper samples'), read = await page.ask('thread', { params: { id: one!.id } });
  must(read.body.messages[0].text.includes('samples have arrived'), 'she reads a mail');

  // ── The key ───────────────────────────────────────────────────
  const about = await new Tab((await window.shows(/it is about your key: (\S+)/))[1]!).enter(), key = readFileSync(maya.places.key, 'utf8').trim(), downloads = join(maya.user, 'Downloads');
  must((await about.ask('about')).path === maya.places.key, 'after the first mailbox a page tells where the key lies');
  mkdirSync(downloads);
  const copy = (await about.ask('copy')).path as string;
  must(copy.startsWith(downloads) && readFileSync(copy, 'utf8').trim() === key, 'and our own program puts a copy of it into her folder for downloads');
  must((await about.ask('go')).url === base && await about.ask('about').then(() => false, () => true), 'from there she goes to her mail, and the page is over');
  const asked = start('key');
  must(await asked.read() === 0 && asked.said().includes(maya.places.key) && !asked.said().includes(key), 'asked for the key, the window says where it lies and does not print it');
  if (!windows) must([maya.places.home, maya.places.key, copy].every((path) => (statSync(path).mode & 0o077) === 0), 'nobody else on this computer can read it');
  must(!maya.places.home.startsWith(clone), 'nothing of hers lies in the folder of the program');
  must(git(clone, 'status', '--porcelain').toString() === '', 'and that folder is as it was');

  // ── What cannot be fetched again ──────────────────────────────
  const { id: mailbox } = connected.body.mailbox, ask = async (name: Parameters<Page['ask']>[0], asking: Parameters<Page['ask']>[1]) => { const it = await page.ask(name, asking); if (it.status !== 200) throw new Error(`${name}: ${JSON.stringify(it.body)}`); return it.body; };
  const [snoozed] = (await threads(page)).filter((it) => it.subject === 'Holiday plan'), morning = Date.now() + 86_400_000;
  await ask('act', { in: { id: randomUUID(), threads: [{ id: snoozed!.id, seen: snoozed!.version }], do: 'snooze', until: morning } });
  await ask('addNote', { params: { id: one!.id }, in: { key: randomUUID(), text: 'The grey one is too warm.', mentions: [] } });
  await ask('makeTask', { params: { id: one!.id }, in: { key: randomUUID(), title: 'Ask for a cooler grey', text: '', project: 'pr_site', who: null, due: null } });
  const draft = await ask('newDraft', { in: { key: randomUUID(), mode: 'new', mailbox, to: [{ name: '', email: 'bea@lanternbooks.example' }], subject: 'With a file', html: '<p>Here it is.</p>' } });
  await ask('addFile', { params: { id: draft.id }, body: new TextEncoder().encode('the words in the file'), headers: { 'Content-Type': 'text/plain', 'X-File-Name': 'notes.txt' } });
  const later = await ask('newDraft', { in: { key: randomUUID(), mode: 'new', mailbox, to: [{ name: '', email: 'tomas@papermill.example' }], subject: 'Tomorrow morning', html: '<p>Good morning.</p>' } });
  await ask('send', { params: { id: later.id }, in: { revision: later.revision, key: randomUUID(), at: morning } });
  const everything = async (it: Page) => {
    const at = async (where: string) => (await threads(it, where)).map((row) => row.subject), [row] = (await threads(it)).filter((they) => they.subject === 'Paper samples');
    const { drafts } = (await it.ask('drafts')).body, file = drafts.find((they: { subject: string }) => they.subject === 'With a file'), { outgoing } = (await it.ask('outgoing')).body;
    const { save } = (await it.ask('draftFile', { params: { id: file.id, file: file.files[0].id } })).body;
    return { snoozed: await at('snoozed'), notes: row?.notes, links: row?.links, file: await (await fetch(it.base + save)).text(), waits: outgoing.find((they: { subject: string }) => they.subject === 'Tomorrow morning')?.state };
  };
  must(JSON.stringify(await everything(page)) === JSON.stringify({ snoozed: ['Holiday plan'], notes: 1, links: 1, file: 'the words in the file', waits: 'scheduled' }), 'she snoozes, writes a note, makes a task, keeps a draft with a file, and one mail waits for tomorrow');

  // ── Stop, and start again ─────────────────────────────────────
  await quit(window);
  must(await fetch(base).then(() => false, () => true), 'nothing answers any more');
  window = start();
  must((await window.shows(OPEN, 60_000))[1] === base, 'the next start is at the same address');
  must((await page.ask('me')).status === 200 && (await threads(page)).length === 2, 'she is still signed in, and all is there');
  imap.add(letter('A new one', 'It has just arrived.'));
  await until(async () => (await threads(page)).some((it) => it.subject === 'A new one'), 'new mail did not come', 70_000);
  must(!window.said().includes('about your key'), 'new mail comes in, and the word about the key is not said again');
  const again = start();
  must(await again.ended === 0 && again.said().includes(base) && (await page.ask('me')).status === 200, 'a second start says where it runs, and starts nothing');

  // ── Backup on a disk, and another computer ────────────────────
  const disk = mkdtempSync(join(outside.path, 'a disk '));
  window.type('b');
  await window.shows('type its folder');
  window.type(`"${disk}"`);
  await window.shows(/Email backup.*The newest: \d/, 60_000);
  const lies = join(disk, 'Email backup', readdirSync(join(disk, 'Email backup'))[0]!);
  must(readdirSync(lies).some((name) => name.endsWith('.backup')), 'the backup lies on the disk she named');
  const usb = join(outside.path, 'stick'), kept = join(usb, 'deft-email-key.txt');
  mkdirSync(usb);
  writeFileSync(kept, readFileSync(copy));

  // ── A new version, brought by the window ──────────────────────
  change('package.json', `"version": "${NOW}"`, `"version": "${SECOND}"`);
  git(clone, 'commit', '-qam', 'the next version');
  const packed = git(clone, 'archive', '--format=tar.gz', `--prefix=deft-email-mail-v${SECOND}/`, 'HEAD');
  git(clone, 'reset', '-q', '--hard', 'HEAD~1');
  // Beside it lie what a person must never get: a lower version, and one of the earlier app.
  const github = await standIn();
  github.tags = { [`mail-v${SECOND}`]: packed, 'mail-v0.0.0': null, 'v1.9.0-preview.35': null };
  await quit(window);
  Object.assign(maya.env, github.env, { NODE_OPTIONS: `${maya.env.NODE_OPTIONS}${github.env.NODE_OPTIONS}` });
  const newPlace = new Computer(outside, 'a new computer'), moving = newPlace.start(mail);
  open.push(moving);
  // As the guide has it: when the browser asks for the Deft, she goes to the window instead and types r, long before Email is put together.
  await moving.shows(/open this one yourself/, 30_000);
  await moving.talk([/^/, 'r'], ['pull the folder into this window', windows ? disk : disk.replace(/ /g, '\\ ')], ['Bring it back?', 'yes']);
  await moving.shows('pull the file (deft-email-key.txt) into this window', 80_000);
  must(!existsSync(newPlace.places.data) && !moving.said().includes('Open Email here'), 'on a new computer r asks all its questions at once, while Email is still being put together');
  window = start('update');
  await window.shows('The new version is in use', LONG);
  must((await window.shows(OPEN))[1] === base && (await page.ask('me')).status === 200, 'the new version is fetched, takes the place of the old one, and all is there');
  // Both of these computers are this one, with one set of doors. So the new one gets its last answer only now: before, it could take her door while her Email was changing.
  await moving.talk(['pull the file (deft-email-key.txt) into this window', kept]);
  await moving.shows('That is all Email has to know.');
  const versionNow = async () => { const hanne = await signIn(base, 'u_hanne'); return (await hanne.ask('server')).body.version; };
  must(await versionNow() === SECOND, 'it is really the new one');
  must(github.asked.length === 2 && github.asked[1]!.endsWith(`/refs/tags/mail-v${SECOND}`), 'the tags were asked for, and then the folder of the newest version and nothing else');
  must(readdirSync(maya.places.before).some((name) => name.startsWith('version-')), 'a copy of the data from before was kept');
  await quit(window);

  // ── The other computer, while that went on ────────────────────
  await moving.shows('Your mail is back', LONG);
  const there = await signIn((await moving.shows(OPEN, 60_000))[1]!);
  await moving.shows('Type a letter, then press Enter:');
  await until(async () => (await threads(there)).length >= 3 && (await threads(there, 'snoozed')).length === 1, 'the mail did not come', 60_000);
  must(JSON.stringify(await everything(there)) === JSON.stringify({ snoozed: ['Holiday plan'], notes: 1, links: 1, file: 'the words in the file', waits: 'on-hold' }), 'on a new computer, with the backup and the key, everything is there. What waited is on hold and did not go');
  must(smtp.taken.length === 0, 'no mail went out by itself on either of them');
  await quit(moving);

  // ── The old folder, and versions that do not start ────────────
  window = start();
  await window.shows(OPEN, 60_000);
  must(await versionNow() === SECOND && !window.said().includes('This is a new version'), 'started from the old folder, it goes on with the new version');
  await quit(window);
  change('server/store/workspace.ts', /`\];\s*$/, "`, 'CREATE TABLE from_tomorrow (id TEXT) STRICT'];\n");
  change('server/main.ts', 'let stopped: Promise<void> | undefined;', "if (port) throw new Error('this version is broken');\n    let stopped: Promise<void> | undefined;");
  change('server/main.ts', 'const server = await', 'const { port } = config, server = await');
  window = start();
  await window.shows('did not start, so Email went back', LONG);
  await window.shows(/What was written since then is kept in this folder: .*not-used-/);
  await window.shows(OPEN, 60_000);
  page = await signIn(base);
  must(await versionNow() === SECOND, 'a version that changes the form of the data and then does not start: Email goes back to the one before, with the copy from before');
  must((await everything(page)).waits === 'on-hold' && (await everything(page)).file === 'the words in the file' && smtp.taken.length === 0, 'and all is there. Nobody knows what that version did, so the mail for tomorrow is on hold');
  await quit(window);

  git(clone, 'checkout', '-q', '.');
  change('package.json', `"version": "${NOW}"`, `"version": "${THIRD}"`);
  window = start();
  await window.shows('The new version is in use', LONG);
  await window.shows(OPEN, 60_000);
  must(await versionNow() === THIRD && (await page.ask('me')).status === 200, 'a good version that is unpacked over the old folder is taken with the same start');
  await quit(window);

  // ── A virus scanner damages a file ────────────────────────────
  const eaten = join(maya.places.versions, readSettings(maya.places).version!, 'dist', 'server', 'main.js'), size = statSync(eaten).size;
  writeFileSync(eaten, ' '.repeat(size));
  window = start();
  await window.shows('A part of Email is gone or damaged.', 60_000);
  await window.shows(OPEN, LONG);
  must((await page.ask('me')).status === 200 && statSync(eaten).size === size && readFileSync(eaten, 'utf8').includes('start'), 'a file of the version in use is damaged: it is put together again, and all is there');
  await quit(window);

  // ── Taking it away ────────────────────────────────────────────
  const less = start('remove', '--keep-data');
  await less.shows('Type yes');
  less.type('yes');
  await less.shows('Done.', 60_000);
  must(await less.read() === 0 && !existsSync(maya.places.versions) && !existsSync(maya.places.cache) && existsSync(maya.places.key) && existsSync(maya.places.data), 'the program is taken away, and her data stays');
  const no = start('remove');
  await no.shows('Type yes');
  no.type('');
  await no.shows('Nothing was removed.');
  must(await no.read() === 0 && existsSync(maya.places.data), 'nothing is removed without a yes');
  // The program is not here any more, so this start puts it together again and finds her data. Then it is all taken away from its window.
  const all = start();
  await all.shows(OPEN, LONG);
  must((await page.ask('me')).status === 200 && (await everything(page)).waits === 'on-hold', 'after a new start with the data that stayed, all is there');
  all.type('x');
  await all.shows('Type 1 to remove everything');
  all.type('1');
  await all.shows('Type yes');
  all.type('yes');
  await all.shows(`Put it into the bin: ${mail}`.replace(/\s+/g, ' '));
  const last = await all.read(), left = existsSync(maya.places.home) ? readdirSync(maya.places.home) : [];
  must(last === 0 && !left.length, `everything is taken away${last || left.length ? ` (it ended with ${last}, and left ${left.join(', ')})` : ''}`);
  must(readdirSync(lies).length > 0, 'the backup on the disk stays');
  github.close(); other?.close();
} catch (error) {
  for (const one of open) console.log(`--- a window:\n${one.said()}`);
  for (const name of ['Maya é ू Lindqvist', 'a new computer']) { const { places } = new Computer(outside, name); if (existsSync(places.log)) console.log(`--- the log of ${name}:\n${readFileSync(places.log, 'utf8').slice(-8000)}`); }
  throw error;
} finally {
  await Promise.race([Promise.all(open.map((one) => { if (one.process.exitCode === null) one.type('q'); one.process.stdin?.end(); return one.ended; })), new Promise((done) => setTimeout(done, 15_000).unref())]);
  await outside.stop().catch((error: unknown) => console.log(`something still holds the folder: ${(error as Error).message}`));
}
console.log(`With Node ${process.versions.node} on ${process.platform}, all of it took ${Math.round((Date.now() - began) / 1000)} seconds.`);
process.exit(0);
