/** Only on a check branch: the real download from GitHub, and the letter u with the real GitHub. The Deft and the mail server are made up. `node scripts/try-real.ts <tag or commit to begin with> <number that is to be had>` */
import { execFileSync } from 'node:child_process';
import { statSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Computer, letter, signIn, threads, until, windows, world } from './test/computer.ts';

const [, , from, number] = process.argv as [string, string, string, string], fixed = from === `refs/tags/mail-v${number}`, LONG = 8 * 60_000, OPEN = /Open Email here: (http:\/\/127\.0\.0\.1:\d+)/;
const began = Date.now(), must = (is: unknown, words: string) => { if (!is) throw new Error(`not so: ${words}`); console.log(`ok ${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s  ${words}`); };
const outside = await world(), folder = join(outside.path, 'Documents');
let last = '';
try {
  mkdirSync(folder);
  const answer = await fetch(`https://github.com/Maneek21/deft-email/archive/${from}.zip`);
  must(answer.ok, `GitHub gives the download of ${from}`);
  writeFileSync(join(folder, 'it.zip'), Buffer.from(await answer.arrayBuffer()));
  if (process.platform === 'linux') execFileSync('unzip', ['-q', 'it.zip'], { cwd: folder }); else execFileSync(windows ? 'C:\\Windows\\System32\\tar.exe' : 'tar', ['-xf', 'it.zip'], { cwd: folder });
  const name = readdirSync(folder).find((one) => one.startsWith('deft-email'))!, mail = join(folder, name, 'mail');
  must(readdirSync(mail).includes('package.json'), `the folder is called ${name}, and Email is in its folder mail`);
  outside.imap.add(letter('Paper samples', 'The three samples have arrived.'));

  const it = new Computer(outside, 'maya');
  let one = it.start(mail);
  try {
    await one.shows('What is the address of your Deft?', 60_000);
    one.type(outside.deft.url);
    const base = (await one.shows(OPEN, LONG))[1]!;
    must(true, `it has fetched its parts, and runs at ${base}`);
    if (fixed) must(await one.shows(`This is version ${number}.`), `the window says that it is version ${number}`);
    const page = await signIn(base), box = await page.ask('connect', { in: { kind: 'password', email: 'maya@home.example', password: 'made up', servers: outside.servers } });
    must(box.status === 200, 'a made-up mailbox is connected');
    await until(async () => (await threads(page)).length === 1, 'the mail did not come', 60_000);
    must((await page.ask('newDraft', { in: { key: crypto.randomUUID(), mode: 'new', mailbox: box.body.mailbox.id, to: [{ name: '', email: 'bea@lanternbooks.example' }], subject: 'Not finished yet', html: '<p>Dear Bea,</p>' } })).status === 200, 'a draft is begun');
    const draft = async () => ((await page.ask('drafts')).body.drafts as { subject: string; html: string }[] | undefined)?.some((x) => x.subject === 'Not finished yet' && x.html.includes('Dear Bea'));
    if (!fixed) {
      if (from === 'refs/tags/mail-v0.2.0') {
        must((await (await signIn(base, 'u_hanne')).ask('server')).body.version === '0.2.0', 'version 0.2.0 before update');
        must(await draft(), 'the draft is there before the update');
      }
      one.mark();
      one.type('u');
      await one.shows('The new version is in use.', LONG);
      await one.shows(OPEN, LONG);
      if (from === 'refs/tags/mail-v0.2.0') {
        const copies = readdirSync(it.places.before).filter(x => x.startsWith('version-') && !x.endsWith('.part'));
        must(copies.some(x => {
          const dir = join(it.places.before, x);
          return readdirSync(dir).some(y => {
            try { return statSync(join(dir,y,'workspace.db')).size > 0; } catch { return false; }
          });
        }), 'nonempty workspace copy retained from before the update');
      }
      must(await draft(), 'u brings the new version, she is still signed in, and the draft is there');
      // The window is still the old one until it ends. Whoever starts Email again, from the same old folder, has the new one.
      one.type('q');
      must(await one.ended === 0, 'q ends the old window');
      one = it.start(mail);
      await one.shows(`This is version ${number}.`, LONG);
      must(await draft(), `started again from the old folder: the window says ${number}, and the draft is there`);
    }
    const version = (await (await signIn(base, 'u_hanne')).ask('server')).body.version;
    must(version === number, `the server says that it is version ${number} (it says ${version})`);
    one.mark();
    one.type('u');
    await one.shows(`You have the newest version. It is ${number}.`, 90_000);
    must(await draft(), `u asks the real GitHub, and ${number} is the newest. The draft is there`);
    one.type('q');
    must(await one.ended === 0, 'q ends it');
    const again = it.start(mail);
    try { await again.shows(`This is version ${number}.`, LONG); must(await draft(), 'started once more: the same version, and the draft is there'); } finally { again.type('q'); await again.ended; last = again.said(); }
  } catch (error) { console.log(one.said()); throw error; } finally { one.type('q'); one.process.stdin!.end(); await one.ended; }
  console.log(`\nWhat the window said at the end:\n${last}`);
} finally { await outside.stop(); }
process.exit(0);

