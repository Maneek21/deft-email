/** Makes one whole, encrypted copy of the workspace file, in a thread of its own so that nobody waits for it. */
import { closeSync, existsSync, fsyncSync, openSync, renameSync, rmSync } from 'node:fs';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { openFile } from './file.ts';

/** The name in `meta` under which a copy says that it is a copy. */
export const COPY = 'copy';
export type Copy = { from: string; to: string; key: Uint8Array };

/** The copy gets its name only when it was read back and is whole. So a file with that name is always good. */
export function copyFile({ from, to, key }: Copy): void {
  const part = `${to}.part`, secret = Buffer.from(key);
  rmSync(part, { force: true });
  if (existsSync(to)) throw new Error('there is a copy with this name already');
  const source = openFile(from, secret, { readonly: true });
  try { source.prepare('VACUUM INTO ?').run(part); } finally { source.close(); }
  // A copy says that it is one. A server does not start on it: only `restore` knows what must happen to it first.
  const made = openFile(part, secret);
  try { made.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').run(COPY, '1'); made.pragma('journal_mode = DELETE'); } finally { made.close(); }
  const copy = openFile(part, secret, { readonly: true });
  try { if (copy.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('the copy is not whole'); } finally { copy.close(); }
  const file = openSync(part, 'r+');
  try { fsyncSync(file); } finally { closeSync(file); }
  renameSync(part, to);
}

if (!isMainThread && workerData?.job === 'copy') {
  try { copyFile(workerData as Copy); parentPort!.postMessage({ ok: true }); }
  catch (error) { parentPort!.postMessage({ ok: false, code: (error as { code?: string }).code ?? '' }); }
}
