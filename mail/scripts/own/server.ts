/** The processes of a version, seen from the window: its server, and short pieces of work with the data. */
import { fork, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, renameSync, rmSync, statSync } from 'node:fs';
import { createServer, connect } from 'node:net';
import { join } from 'node:path';
import { backupFolder } from './data.ts';
import { isHeld, nameOf, Stop, type Places } from './places.ts';
import type { Settings } from './settings.ts';
import type { Hears, Says, Status } from './serve.ts';
import type { Asked } from './task.ts';
import type { Version } from './versions.ts';

export const FIRST_PORT = 8790;
/** Why a version did not start. `kind` is what the server says about it. */
export class NotStarted extends Error { readonly kind: string; constructor(kind: string, text: string) { super(text); this.kind = kind; } }

const answers = (port: number) => new Promise<boolean>((done) => {
  const line = connect({ host: '127.0.0.1', port });
  const end = (yes: boolean) => { line.destroy(); done(yes); };
  line.once('connect', () => end(true)).once('error', () => end(false)).setTimeout(1000, () => end(false));
});
/** Free only when nobody answers there, and when it can be had: Windows keeps some for itself. */
const isFree = async (port: number) => !await answers(port) && new Promise<boolean>((done) => {
  const server = createServer().once('error', () => done(false)).listen(port, '127.0.0.1', () => server.close(() => done(true)));
});
/** `keep`: this one counts from now on, once a server has started there. `signOut`: somebody else has the address that the browser knew. */
export type Door = { port: number; keep: boolean; signOut: boolean };
/**
 * What was written in the browser belongs to the address, so the first one Email ever had is tried first, then the next, and the search ends at the one of the last time. A program that has just ended gets a moment to let go of that one.
 * When it cannot be had, any other one that Email had comes before a new one. One that nobody has, and that cannot be had all the same, may be free tomorrow: then another one is only for today.
 */
export async function chooseDoor({ port, ports }: Pick<Settings, 'port' | 'ports'>, patience = 3000): Promise<Door> {
  for (const one of ports) { if (one === port) break; if (await isFree(one)) return { port: one, keep: true, signOut: true }; }
  for (const end = Date.now() + patience; port !== null;) { if (await isFree(port)) return { port, keep: false, signOut: false }; if (Date.now() > end) break; await new Promise((done) => setTimeout(done, 300)); }
  const theirs = port !== null && await answers(port);
  for (const one of new Set([...ports, ...Array.from({ length: 200 }, (_, i) => FIRST_PORT + i)])) if (one !== port && await isFree(one)) return { port: one, keep: port === null || theirs, signOut: theirs };
  throw new Stop('Email found no free door (port) on this computer. Restart the computer, then start Email again.');
}
/** Email listens at this number and nowhere else. The name `localhost` can lead to another place, where somebody else may listen. */
export const addressOf = (port: number) => `http://127.0.0.1:${port}`;

/** A program that starts with the computer is told nothing of what stands in the profile of a terminal. So what was given once is remembered. */
export const microsoftOf = (settings: Pick<Settings, 'microsoft'>) => process.env.DEFT_EMAIL_MICROSOFT_ID?.trim() || settings.microsoft;
export const dataOf = (places: Pick<Places, 'data'>, deft: string) => join(places.data, nameOf(deft));
/** The folder for backups. The one on another disk is only made while that disk is there: otherwise it would silently lie on the wrong one. */
export function backupsOf(places: Pick<Places, 'backups'>, { backups, deft, id }: Pick<Settings, 'deft' | 'backups' | 'id'>): string {
  const folder = join(backups ?? places.backups, backupFolder(nameOf(deft!), id!));
  try { if (backups === null || existsSync(backups)) mkdirSync(folder, { recursive: true, mode: 0o700 }); } catch { /* The server says that it cannot write there. */ }
  return folder;
}
/**
 * What the version runs with. Its log is a file, so that the window stays calm. It does not belong to the window for the system: a window that is closed would take it along at once.
 * It hears of it over its line to us, and then finishes what it does. `alone`: it works with the data, so it holds the lock for that as long as it lives, and asks us whether it may begin.
 */
function begin(places: Places, version: Version, script: string, args: string[], { alone, env = {} }: { alone: boolean; env?: Record<string, string> }): ChildProcess {
  if (existsSync(places.log) && statSync(places.log).size > 2_000_000) { const old = `${places.log}.old`; try { rmSync(old, { force: true }); renameSync(places.log, old); } catch (error) { if (!isHeld(error)) throw error; } }
  const log = openSync(places.log, 'a', 0o600);
  let child: ChildProcess;
  // What this computer trusts, Email trusts: the browser does the same. Many a virus scanner looks into the lines to mail servers.
  try { child = fork(join(version.folder, 'scripts', 'own', script), args, { cwd: version.folder, env: { ...process.env, ...env, ...(alone ? { DEFT_EMAIL_LOCK: places.busy } : {}) }, execArgv: ['--use-system-ca', '--disable-warning=ExperimentalWarning'], stdio: ['ignore', log, log, 'ipc'], detached: true }); }
  finally { closeSync(log); }
  child.on('message', (said: Says) => { if (said.is === 'may-i') tell(child, stopped.has(child) ? 'stop' : 'go'); });
  return child;
}
/** One that was told to stop before it could listen hears it again when it asks. */
const stopped = new WeakSet<ChildProcess>();
const tell = (child: ChildProcess, what: Hears) => { if (what === 'stop') stopped.add(child); if (child.connected) child.send(what, () => {}); };
/** Comes when a process has ended and everything it said was heard. Its last words can come in after its end. */
const overWith = (child: ChildProcess) => new Promise<number | null>((done) => { child.once('error', () => { if (child.pid === undefined) done(null); }).once('exit', (code) => { const heard = () => setImmediate(done, code); if (child.connected) child.once('disconnect', heard); else heard(); }); });

/** A server from the moment it is begun. */
export type Serving = {
  url: string; version: Version;
  /** Comes when it can be used, and says why when it cannot. */
  ready: Promise<void>;
  /** Makes a backup now and says how it stands. */
  backup(): Promise<Status>;
  /** Lets it finish what is under way, then ends it. */
  stop(): Promise<void>;
  /** Comes when it has ended, by itself or not. */
  ended: Promise<void>;
};
const MINUTE = 60_000;
export function serve(places: Places, version: Version, settings: Readonly<Settings>, port: number, onMailbox: () => void, waitMs = 2 * MINUTE): Serving {
  const url = addressOf(port), child = begin(places, version, 'serve.ts', [], { alone: true, env: {
    DEFT_URL: settings.deft!, DEFT_API_URL: settings.api ?? '', DEFT_EMAIL_URL: url, DEFT_EMAIL_PORT: String(port), DEFT_EMAIL_HOST: '127.0.0.1',
    DEFT_EMAIL_DATA: dataOf(places, settings.deft!), DEFT_EMAIL_KEY_FILE: places.key, DEFT_EMAIL_KEY: '', DEFT_EMAIL_BACKUPS: backupsOf(places, settings), DEFT_EMAIL_MICROSOFT_ID: microsoftOf(settings) ?? '',
  } });
  const over = overWith(child), ended = over.then(() => {}), asked: ((status: Status) => void)[] = [];
  // A disk that comes back gets its folder.
  const disk = setInterval(() => backupsOf(places, settings), MINUTE).unref();
  void over.then(() => clearInterval(disk));
  const ready = new Promise<void>((done, fail) => {
    let why: NotStarted | null = null;
    const late = setTimeout(() => { child.kill('SIGKILL'); fail(new NotStarted('other', 'It took too long.')); }, waitMs);
    child.on('message', (said: Says) => {
      if (said.is === 'ready') { clearTimeout(late); done(); } else if (said.is === 'cannot') why = new NotStarted(said.kind, said.text); else if (said.is === 'mailbox') setImmediate(onMailbox); else if (said.is === 'backup') for (const one of asked.splice(0)) one(said.status);
    });
    child.once('error', (error) => { clearTimeout(late); fail(new NotStarted('other', error.message)); });
    void over.then((code) => { clearTimeout(late); fail(why ?? new NotStarted('other', `It ended with ${code}.`)); });
  });
  ready.catch(() => {});
  return {
    url, version, ended, ready,
    async stop() {
      tell(child, 'stop');
      // The server gives a mail that is leaving some seconds, and ends itself after 20 at the latest. Whoever does not is ended.
      const enough = setTimeout(() => child.kill('SIGKILL'), 23_000);
      await ended;
      clearTimeout(enough);
    },
    backup: () => { backupsOf(places, settings); return Promise.race([new Promise<Status>((done) => { asked.push(done); tell(child, 'backup'); }), ended.then(() => { throw new Stop('Email is not running.'); })]); },
  };
}

/** A short piece of work that did not come to its end. `code`: what the system said, when it was the system. */
export class NotDone extends Error { readonly code: string; constructor(text: string, code: string) { super(text); this.code = code; } }
/** One short piece of work with the store of a version. What only looks can be done beside a server. For anything else it must be stopped. */
export function task<K extends keyof Asked>(places: Places, version: Version, what: K, ...args: Parameters<Asked[K]>): Promise<Awaited<ReturnType<Asked[K]>>> {
  const child = begin(places, version, 'task.ts', [what, ...args], { alone: !['about', 'fits', 'opens'].includes(what) });
  let said: { is: 'done'; answer: Awaited<ReturnType<Asked[K]>> } | { is: 'failed'; text: string; code: string } | undefined;
  child.on('message', (one: NonNullable<typeof said> | { is: 'may-i' }) => { if (one.is !== 'may-i') said = one; });
  // Only when it has ended has it let go of every file.
  return overWith(child).then((code) => { if (said?.is === 'done') return said.answer; throw new NotDone(said?.text ?? `${what} ended with ${code}`, said?.code ?? ''); });
}
