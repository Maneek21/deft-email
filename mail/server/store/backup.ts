/**
 * Every five minutes a copy of the workspace file goes to a folder the owner of the server chose, best on another disk.
 * The copy is encrypted with the same key. The master key itself is never in it: it must be kept somewhere else.
 */
import { existsSync, readdirSync, rmSync, statSync, statfsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { z } from 'zod';
import type { api } from '../../shared/api.ts';
import type { Config } from '../config.ts';
import type { Store } from './index.ts';
import { workspaceKey, workspacePath } from './index.ts';
import type { Copy } from './copy.ts';
import { holdFiles } from './files.ts';

export const EVERY = 5 * 60_000;
export const LOW_DISK = 500 * 1024 * 1024;
const HOUR = 60 * 60_000, DAY = 24 * HOUR;
const NAME = /^email-(\d{4})-(\d\d)-(\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z\.backup$/;
const nameAt = (at: number) => `email-${new Date(at).toISOString().replace(/[:.]/g, '-')}.backup`;
/** What is left of a copy of ours that was not finished. Whatever else lies in the folder is not ours to touch. */
const unfinished = (name: string) => { const ours = /^(.*)\.part(-wal|-shm|-journal)?$/.exec(name)?.[1]; return ours !== undefined && timeOf(ours) !== null; };
export const timeOf = (name: string): number | null => { const m = NAME.exec(name); return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!, +m[7]!) : null; };

const defaultFreeBytes = (dir: string): number | null => {
  try {
    const s = statfsSync(dir);
    return Number(s.bavail) * Number(s.bsize);
  } catch {
    return null;
  }
};

type Status = z.input<typeof api.server.out>;
export type Backup = { status(): Status; /** Makes one that holds everything written before this call. */ run(): Promise<void>; start(): void; stop(): Promise<void> };

/** All of the last two hours, one an hour for two days, one a day for a month. The newest always stays. */
export function tooOld(names: string[], now: number): string[] {
  const kept = new Set<string>(), drop: string[] = [];
  const sorted = names.map((name) => ({ name, at: timeOf(name) })).filter((one): one is { name: string; at: number } => one.at !== null).sort((a, b) => b.at - a.at);
  for (const [index, { name, at }] of sorted.entries()) {
    const age = now - at;
    if (index === 0 || age < 2 * HOUR) continue;
    const slot = age < 2 * DAY ? `h${Math.floor(at / HOUR)}` : age < 30 * DAY ? `d${Math.floor(at / DAY)}` : null;
    if (slot === null || kept.has(slot)) drop.push(name); else kept.add(slot);
  }
  return drop;
}

export function createBackup(config: Pick<Config, 'data' | 'backups'>, store: Store, version: string, log: (line: string) => void, freeBytes: (dir: string) => number | null = defaultFreeBytes): Backup {
  const to = config.backups;
  let lastAt: number | null = null, lastSeen: Map<string, string> | null = null, gone = 0, failed: string | null = null, full: string | null = null, running: Promise<void> | null = null, timer: NodeJS.Timeout | undefined;
  const statOf = (path: string) => { try { return existsSync(path) ? statSync(path) : null; } catch { return null; } };
  const there = () => { const s = to !== null ? statOf(to) : null; return s !== null && s.isDirectory(); };
  const sameDev = () => {
    const a = to !== null ? statOf(to) : null, b = statOf(config.data);
    return a !== null && b !== null && a.dev === b.dev;
  };
  // A disk that was not there at the start can come later, so this is looked at each time.
  const sameDisk = () => there() && (sameDev() || (resolve(to!) + sep).startsWith(resolve(config.data) + sep));
  const lowDisk = (): string | null => {
    const dataFree = freeBytes(config.data);
    if (dataFree !== null && dataFree < LOW_DISK) return `The disk of ${config.data} is almost full (less than 500 MB free). Make room on it.`;
    if (there() && !sameDev()) {
      const backupFree = freeBytes(to!);
      if (backupFree !== null && backupFree < LOW_DISK) return `The disk of ${to} is almost full (less than 500 MB free). Make room on it.`;
    }
    return null;
  };
  const words = ({ code = '' }: { code?: string }) => (code === 'NOFOLDER' ? `The folder ${to} is not there. Is its disk connected?` : /ENOSPC|SQLITE_FULL/.test(code) ? `The disk of ${to} is full. Make room on it.`
    : /EACCES|EPERM|EROFS|SQLITE_(CANTOPEN|READONLY)/.test(code) ? `The server may not write to ${to}. Give it the right to.` : `The backup to ${to} failed (${code || 'no reason given'}).`);
  // A folder that can not be read is a warning, and no reason to stop anybody from reading their mail.
  try { if (there()) lastAt = readdirSync(to!).map(timeOf).reduce<number | null>((newest, at) => (at !== null && at > (newest ?? 0) ? at : newest), null); }
  catch (error) { failed = words(error as { code?: string }); }

  const make = async () => {
    // The folder is never made here: when its disk is not there, a new folder would silently lie on the wrong one.
    if (!there()) throw Object.assign(new Error(), { code: 'NOFOLDER' });
    for (const name of readdirSync(to!)) if (unfinished(name)) rmSync(join(to!, name), { force: true });
    const at = store.now(), key = workspaceKey(store.vault);
    const work = async (job: Copy & { job: 'copy' | 'spare' }) => {
      const answer = await new Promise<{ ok: boolean; code?: string; missing?: number }>((done, fail) => {
        const worker = new Worker(new URL(import.meta.url.endsWith('.ts') ? './copy.ts' : './copy.js', import.meta.url), { workerData: job });
        worker.once('message', done).once('error', fail).once('exit', () => fail(new Error('the copy stopped')));
      });
      if (!answer.ok) throw Object.assign(new Error(), { code: answer.code });
      return answer.missing ?? 0;
    };
    // What the copy names must not go away before it lies beside the copy.
    const letGo = holdFiles(store);
    try {
      const missing = await work({ job: 'copy', from: workspacePath(config.data), to: join(to!, nameAt(at)), key });
      if (missing !== gone && missing) log(`Files that are gone from the data folder and are not in the backup: ${missing}.`);
      gone = missing;
    } finally { letGo(); }
    lastAt = at;
    const all = readdirSync(to!);
    const dropped = tooOld(all, at);
    for (const name of dropped) rmSync(join(to!, name), { force: true });
    const droppedSet = new Set(dropped);
    const current = new Map<string, string>();
    for (const name of all) {
      if (droppedSet.has(name) || name.endsWith('.part')) continue;
      const st = statOf(join(to!, name));
      if (st?.isFile()) current.set(name, `${st.size}:${st.mtimeMs}`);
    }
    const priorChanged = lastSeen === null || [...lastSeen].some(([name, sig]) => current.get(name) !== sig);
    // Only scan every encrypted backup when a copy was dropped, deleted, modified in place, on first run, or after a prior scan failure.
    if (dropped.length > 0 || full !== null || priorChanged) {
      // The new copy is good whatever is wrong with an old one. While one of them can not be read nobody knows what it needs, so every file stays.
      const kept = await work({ job: 'spare', from: '', to: to!, key }).then(() => null, () => `One of the copies in ${to} can not be read. The newest is good. Until the old one is gone, no file is taken out of the backup.`);
      if (kept && kept !== full) log(kept);
      full = kept;
    }
    lastSeen = current;
  };
  const one = () => running ??= make().then(
    () => { if (failed) log('The backup works again.'); failed = null; },
    (error: { code?: string }) => {
      const why = words(error);
      if (why !== failed) log(why);
      failed = why;
    }).finally(() => { running = null; });
  // One that is under way began too early to have the newest in it.
  const run = async () => { await running; await one(); };

  return {
    run,
    start() {
      const low = lowDisk();
      if (low) log(low);
      if (!to) { log('No backup is set up. Set DEFT_EMAIL_BACKUPS to a folder on another disk.'); return; }
      if (failed) log(failed);
      if (sameDisk()) log(`The backups lie on the same disk as the data (${to}). When that disk is lost, both are. Choose a folder on another disk.`);
      void run();
      timer = setInterval(() => void run(), EVERY);
    },
    async stop() { clearInterval(timer); await running; },
    status() {
      const same = sameDisk();
      const late = lastAt === null || store.now() - lastAt > 3 * EVERY;
      const low = lowDisk();
      return {
        version, restoredAt: store.restoredAt(),
        backup: {
          to, lastAt, sameDisk: same, missing: gone,
          problem: !to
            ? (low ?? 'No backup is set up. The owner of the server sets DEFT_EMAIL_BACKUPS to a folder on another disk.')
            : failed ?? (low ?? (late ? 'There is no fresh backup yet.' : gone ? `${gone === 1 ? 'One file is' : `${gone} files are`} missing in the backup, and in the data folder too. Only an earlier copy of that folder can still have ${gone === 1 ? 'it' : 'them'}.` : same ? 'The backups lie on the same disk as the data. When that disk is lost, both are.' : null)),
        },
      };
    },
  };
}
