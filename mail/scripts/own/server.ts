/** The server of a version, seen from the window: starting it, asking it things, ending it. */
import { fork, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, renameSync, rmSync, statSync } from 'node:fs';
import { createServer, connect } from 'node:net';
import { join } from 'node:path';
import { isHeld, nameOf, Stop, type Places, type Settings } from './places.ts';
import type { Hears, Says, Status } from './serve.ts';
import type { Version } from './versions.ts';

export const FIRST_PORT = 8790;
/** Why a version did not start. `kind` is what the server says about it. */
export class NotStarted extends Error { readonly kind: string; constructor(kind: string, text: string) { super(text); this.kind = kind; } }

const answers = (host: string, port: number) => new Promise<boolean>((done) => {
  const line = connect({ host, port });
  const end = (yes: boolean) => { line.destroy(); done(yes); };
  line.once('connect', () => end(true)).once('error', () => end(false)).setTimeout(1000, () => end(false));
});
/** Free only when nobody answers there, also not under the other name of this computer that a browser tries first. */
const isFree = async (port: number) => !(await Promise.all([answers('127.0.0.1', port), answers('::1', port)])).some(Boolean) && new Promise<boolean>((done) => {
  const server = createServer().once('error', () => done(false)).listen(port, '127.0.0.1', () => server.close(() => done(true)));
});
/** The port of the last time, as long as nobody else has it: the browser keeps what belongs to it. A program that has just ended gets a moment to let go. */
export async function choosePort(kept: number | null, patience = 3000): Promise<number> {
  for (const end = Date.now() + (kept ? patience : 0); kept;) { if (await isFree(kept)) return kept; if (Date.now() > end) break; await new Promise((done) => setTimeout(done, 300)); }
  for (let port = FIRST_PORT; port < FIRST_PORT + 200; port++) if (port !== kept && await isFree(port)) return port;
  throw new Stop('Email found no free door (port) on this computer. Restart the computer, then start Email again.');
}
export const addressOf = (port: number) => `http://localhost:${port}`;

export const dataOf = (places: Places, deft: string) => join(places.data, nameOf(deft));
/** The folder for backups. The one on another disk is only made while that disk is there: otherwise it would silently lie on the wrong one. */
export function backupsOf(places: Places, settings: Pick<Settings, 'deft' | 'backups'>): string {
  const folder = join(settings.backups ?? places.backups, nameOf(settings.deft!));
  if (settings.backups === null || existsSync(settings.backups)) mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}
/**
 * What the version runs with. Its log is a file, so that the window stays calm. It does not belong to the window for the system: a window that is closed would take it along at once.
 * It hears of it over its line to us, and then finishes what it does.
 */
function begin(places: Places, version: Version, script: string, args: string[], env: Record<string, string> = {}): ChildProcess {
  if (existsSync(places.log) && statSync(places.log).size > 2_000_000) { const old = `${places.log}.old`; try { rmSync(old, { force: true }); renameSync(places.log, old); } catch (error) { if (!isHeld(error)) throw error; } }
  const log = openSync(places.log, 'a', 0o600);
  // What this computer trusts, Email trusts: the browser does the same. Many a virus scanner looks into the lines to mail servers.
  try { return fork(join(version.folder, 'scripts', 'own', script), args, { cwd: version.folder, env: { ...process.env, ...env }, execArgv: ['--use-system-ca', '--disable-warning=ExperimentalWarning'], stdio: ['ignore', log, log, 'ipc'], detached: true }); }
  finally { closeSync(log); }
}

/** Comes when a process has ended and everything it said was heard. Its last words can come in after its end. */
const overWith = (child: ChildProcess) => new Promise<number | null>((done) => { child.once('exit', (code) => { const heard = () => setImmediate(done, code); if (child.connected) child.once('disconnect', heard); else heard(); }); });

export type Serving = {
  url: string; version: Version;
  /** Makes a backup now and says how it stands. */
  backup(): Promise<Status>;
  /** Lets it finish what is under way, then ends it. */
  stop(): Promise<void>;
  /** Comes when it has ended, by itself or not. */
  ended: Promise<void>;
};
export async function serve(places: Places, version: Version, settings: Settings, port: number, onMailbox: () => void, waitMs = 120_000): Promise<Serving> {
  const url = addressOf(port), child = begin(places, version, 'serve.ts', [], {
    DEFT_URL: settings.deft!, DEFT_API_URL: settings.api ?? '', DEFT_EMAIL_URL: url, DEFT_EMAIL_PORT: String(port), DEFT_EMAIL_HOST: '127.0.0.1',
    DEFT_EMAIL_DATA: dataOf(places, settings.deft!), DEFT_EMAIL_KEY_FILE: places.key, DEFT_EMAIL_KEY: '', DEFT_EMAIL_BACKUPS: backupsOf(places, settings),
  });
  const over = overWith(child), ended = over.then(() => {}), asked: ((status: Status) => void)[] = [];
  const tell = (what: Hears) => { if (child.connected) child.send(what, () => {}); };
  const stop = async () => {
    tell('stop');
    // The server gives a mail that is leaving some seconds. Whoever does not end after that is ended.
    const enough = setTimeout(() => child.kill('SIGKILL'), 20_000);
    await ended;
    clearTimeout(enough);
  };
  await new Promise<void>((done, fail) => {
    let why: NotStarted | null = null;
    const late = setTimeout(() => { child.kill('SIGKILL'); fail(new NotStarted('other', 'It took too long.')); }, waitMs);
    child.on('message', (said: Says) => {
      if (said.is === 'ready') { clearTimeout(late); done(); } else if (said.is === 'cannot') why = new NotStarted(said.kind, said.text); else if (said.is === 'mailbox') onMailbox(); else if (said.is === 'backup') for (const one of asked.splice(0)) one(said.status);
    });
    child.once('error', (error) => { clearTimeout(late); fail(new NotStarted('other', error.message)); });
    void over.then((code) => { clearTimeout(late); fail(why ?? new NotStarted('other', `It ended with ${code}.`)); });
  });
  return {
    url, version, ended, stop,
    backup: () => Promise.race([new Promise<Status>((done) => { asked.push(done); tell('backup'); }), ended.then(() => { throw new Stop('Email is not running.'); })]),
  };
}
/** A file that something holds for a moment is no reason to give up. */
export async function serveSurely(...given: Parameters<typeof serve>): Promise<Serving> {
  for (let round = 0; ; round++) {
    try { return await serve(...given); }
    catch (error) { if (!(error instanceof NotStarted) || error.kind !== 'held' || round === 5) throw error; await new Promise((done) => setTimeout(done, 1000)); }
  }
}

/** One short piece of work with the store of a version. Its server must be stopped. */
export function task<T>(places: Places, version: Version, what: string, ...args: string[]): Promise<T> {
  return new Promise((done, fail) => {
    const child = begin(places, version, 'task.ts', [what, ...args]);
    child.once('message', (said: { ok: true; answer: T } | { ok: false; text: string }) => { if (said.ok) done(said.answer); else fail(new Stop(said.text)); });
    child.once('error', fail);
    void overWith(child).then(() => fail(new Stop(`Something went wrong. What happened is written here:\n  ${places.log}`)));
  });
}
