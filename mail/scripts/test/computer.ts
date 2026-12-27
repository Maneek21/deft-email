/** Computers for tests: each has a person with folders of their own, and Email is started there as the person does it. The world outside is a made-up Deft and a made-up mail server. */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { certificates, freePort } from '../../server/providers/imap/test/rig.ts';
import { fakeImap } from '../../server/providers/imap/test/fake-imap.ts';
import { fakeSmtp } from '../../server/providers/imap/test/fake-smtp.ts';
import { agree, startFakeDeft } from '../../test/fake-deft/index.ts';
import { Page, until } from '../../test/help/server.ts';
import { homeFolder, placesIn, type Places } from '../own/places.ts';
import { readSettings, saveSettings } from '../own/settings.ts';
import { filesOf, numberOf, setReady, versionOf } from '../own/versions.ts';

export const windows = process.platform === 'win32';
/** What the made-up mail server can do: no labels, folders only. */
export const PLAIN = 'IMAP4rev1 UNSELECT IDLE NAMESPACE ID CHILDREN AUTH=PLAIN UIDPLUS ENABLE MOVE CONDSTORE ESEARCH SPECIAL-USE LIST-STATUS LIST-EXTENDED';
let count = 0;
export const letter = (subject: string, text: string, from = 'Ines Duarte <ines@northwind.example>') => Buffer.from([
  `Message-ID: <own-${++count}@northwind.example>`, `Date: ${new Date().toUTCString()}`, `From: ${from}`, 'To: Maya Lindqvist <maya@home.example>', `Subject: ${subject}`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', text, ''].join('\r\n'));

export type World = Awaited<ReturnType<typeof world>>;
export async function world() {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'deft-email-own-'))), deft = await startFakeDeft(), imap = await fakeImap(), smtp = await fakeSmtp(), ca = join(path, 'ca.crt');
  imap.can = PLAIN;
  // This machine may need an authority of its own to reach the packages.
  writeFileSync(ca, `${process.env.NODE_EXTRA_CA_CERTS ? `${readFileSync(process.env.NODE_EXTRA_CA_CERTS, 'utf8')}\n` : ''}${certificates().ca}`);
  const servers = { imap: { host: 'mail.example', port: imap.port, tls: 'tls' }, smtp: { host: 'mail.example', port: smtp.port, tls: 'tls' } } as const;
  return {
    path, deft, imap, smtp, servers,
    env: { NODE_EXTRA_CA_CERTS: ca, NODE_OPTIONS: `--import=${pathToFileURL(join(import.meta.dirname, 'names.mjs')).href}`, DEFT_EMAIL_PRIVATE_HOSTS: 'mail.example', BROWSER: 'none' },
    async stop() { await Promise.all([deft.stop(), imap.close(), smtp.close()]); rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); },
  };
}

/** What stands in the window, and a hand that types into it. */
export type Started = {
  said(): string; type(line: string): void; shows(words: string | RegExp, ms?: number): Promise<RegExpExecArray>; ended: Promise<number | null>; process: ChildProcess;
  /** Waits for each of these words after the ones before, and types the answer. */
  talk(...pairs: [string | RegExp, string][]): Promise<void>;
  /** Its end, when it has said something to read: on Windows the window waits for a key then. */
  read(): Promise<number | null>;
  /** Only what is said from now on counts for `shows`. */
  mark(): void;
};
export class Computer {
  readonly env: NodeJS.ProcessEnv; readonly places: Places; readonly user: string;
  constructor(world: Pick<World, 'path' | 'env'>, name: string, more: NodeJS.ProcessEnv = {}) {
    this.user = join(world.path, name);
    mkdirSync(this.user, { recursive: true });
    const own = { HOME: this.user, USERPROFILE: this.user, LOCALAPPDATA: join(this.user, 'AppData', 'Local'), APPDATA: join(this.user, 'AppData', 'Roaming'), XDG_DATA_HOME: undefined, XDG_CONFIG_HOME: undefined };
    this.env = { ...process.env, ...own, ...world.env, ...more };
    this.places = placesIn(homeFolder(this.env, process.platform, this.user));
  }
  /** As a double click does it on Windows, and the one line elsewhere. `mail` is the folder of the program. */
  start(mail: string, ...words: string[]): Started {
    const program = windows
      ? spawn('cmd.exe', ['/d', '/s', '/c', `""${join(mail, 'Start Email.cmd')}" ${words.join(' ')}"`], { env: this.env, windowsVerbatimArguments: true, stdio: ['pipe', 'pipe', 'pipe'] })
      : spawn('sh', [join(mail, 'start.sh'), ...words], { env: this.env, stdio: ['pipe', 'pipe', 'pipe'] });
    let said = '', from = 0, code: number | null | undefined;
    for (const pipe of [program.stdout, program.stderr]) pipe.setEncoding('utf8').on('data', (text: string) => { said += text; if (process.env.SHOW) process.stdout.write(text); });
    program.stdin.on('error', () => {});
    const ended = new Promise<number | null>((done) => program.once('close', (it) => { code = it; done(it); }));
    const it: Started = {
      said: () => said.slice(from), ended, process: program, mark: () => { from = said.length; },
      // A machine that is shared may stand still for half a minute.
      async talk(...pairs) { for (const [words, answer] of pairs) { await it.shows(words, 80_000); it.mark(); it.type(answer); } },
      type: (line) => { program.stdin.write(`${line}\n`); },
      read: () => { program.stdin.end('\n'); return ended; },
      // Lines are broken for people. Here they are read as they were meant.
      shows: (words, ms = 45_000) => until(() => {
        const plain = said.slice(from).replace(/\s+/g, ' '), found = typeof words === 'string' ? (plain.includes(words) ? /^/.exec('') : null) : words.exec(plain);
        if (!found && code !== undefined) throw new Error(`the window closed with ${code} and never said: ${words}\n${said}`);
        return found;
      }, `the window did not say: ${words}`, ms).catch((error: Error) => { throw new Error(`${error.message}\n--- it said:\n${said}`); }),
    };
    return it;
  }
}

/** The folder of this code. */
export const root = join(import.meta.dirname, '..', '..');
/** The number of this version, and that of one that comes `by` versions later. */
export const NOW = numberOf(root)!, later = (by: number) => { const [first, second, third] = NOW.split('.').map(Number) as [number, number, number]; return `${first}.${second}.${third + by}`; };
/** Gives a version another number. */
export const numbered = (number: string) => (put: (file: string, from: string | RegExp, to: string) => void) => put('package.json', `"version": "${NOW}"`, `"version": "${number}"`);
/**
 * A version of this code as `prepare` makes it, with the packages that lie here already. So a test needs neither the internet nor a minute.
 * `change` makes another version of it. Its folder can be started too. `built`: what `npm run build` made here is taken as it is.
 */
export async function putTogether(world: Pick<World, 'path'>, { name = 'made', change = () => {}, built = false }: { name?: string; change?: (put: (file: string, from: string | RegExp, to: string) => void) => void; built?: boolean } = {}): Promise<string> {
  const made = join(world.path, name);
  for (const file of [...filesOf(root), 'start.sh', 'Start Email.cmd']) { mkdirSync(dirname(join(made, file)), { recursive: true }); copyFileSync(join(root, file), join(made, file)); }
  change((file, from, to) => { const path = join(made, file), before = readFileSync(path, 'utf8'), after = before.replace(from, to); if (after === before) throw new Error(`nothing to change in ${file}`); writeFileSync(path, after); });
  symlinkSync(join(root, 'node_modules'), join(made, 'node_modules'), 'junction');
  if (built) symlinkSync(join(root, 'dist'), join(made, 'dist'), 'junction'); else execFileSync(process.execPath, [join(made, 'scripts', 'build.ts')], { stdio: 'pipe' });
  await setReady({ stamp: '', folder: made });
  return made;
}
/** Puts such a version in its place on a computer, under its own name or another one. */
export function install(it: Computer, made: string, stamp = versionOf(made, it.places).stamp): string {
  mkdirSync(it.places.versions, { recursive: true });
  symlinkSync(made, join(it.places.versions, stamp), 'junction');
  return stamp;
}
/** A computer where that version is in use, with a door that no other test takes meanwhile. `new`: it was never started, and knows neither its Deft nor its door. */
export async function computerWith(world: World, made: string, name: string, is: 'used' | 'new' = 'used', more: NodeJS.ProcessEnv = {}): Promise<Computer> {
  const it = new Computer(world, name, more), version = install(it, made), port = await freePort();
  await saveSettings(it.places, { ...readSettings(it.places), version, ...(is === 'used' ? { deft: world.deft.url, port, ports: [port] } : {}) });
  return it;
}

/** The way through the sign-in, as the page goes it. */
export async function signIn(base: string, person = 'u_maya', page = new Page(base), known = base): Promise<Page> {
  const begun = await page.ask('signInStart', { in: { way: 'page', browser: page.browser } });
  if (begun.status !== 200) throw new Error(`the sign-in did not begin: ${JSON.stringify(begun.body)}`);
  const back = await agree(begun.body.url, person);
  if (back.origin !== known) throw new Error(`Deft sent the browser to ${back.origin}, not to ${known}`);
  const done = await page.ask('signInFinish', { in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: page.browser } });
  if (done.status !== 200) throw new Error(`the sign-in did not finish: ${JSON.stringify(done.body)}`);
  page.session = done.body.session;
  page.server = (await page.ask('me')).body.server;
  return page;
}
export const threads = async (page: Page, where = 'inbox') => (await page.ask('threads', { in: { where } })).body.threads as { id: string; subject: string; version: number; notes: number; links: number }[];
export { until };
