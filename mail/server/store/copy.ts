/** Makes one whole, encrypted copy of the workspace file, in a thread of its own so that nobody waits for it. */
import { closeSync, existsSync, fsyncSync, openSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { openFile } from './file.ts';
import { bringFiles, filesFolder, namedFiles, ourFiles, sizesOf } from './files.ts';

/** The name in `meta` under which a copy says that it is a copy. */
export const COPY = 'copy';
export type Copy = { from: string; to: string; key: Uint8Array };

/** The copy gets its name only when it was read back and is whole, and when every file it names lies beside it. So a file with that name is always good. Gives back how many files could not be found. */
export function copyFile({ from, to, key }: Copy): number {
  const part = `${to}.part`, secret = Buffer.from(key);
  rmSync(part, { force: true });
  if (existsSync(to)) throw new Error('there is a copy with this name already');
  // Made here, so that nobody but its owner can read it at any moment. SQLite writes into an empty file.
  closeSync(openSync(part, 'wx', 0o600));
  try {
    const source = openFile(from, secret, { readonly: true });
    try { source.prepare('VACUUM INTO ?').run(part); } finally { source.close(); }
    // A copy says that it is one. A server does not start on it: only `restore` knows what must happen to it first.
    const made = openFile(part, secret, { full: true, wal: false });
    let files: string[], sizes: Map<string, number>;
    try {
      made.prepare('INSERT INTO meta VALUES (?, ?) ON CONFLICT DO UPDATE SET value = excluded.value').run(COPY, '1');
      if (made.pragma('quick_check', { simple: true }) !== 'ok') throw new Error('the copy is not whole');
      files = namedFiles(made);
      sizes = sizesOf(made);
    } finally { made.close(); }
    // A file never changes, so it goes along once, when it is new.
    const missing = bringFiles(files, sizes, filesFolder(dirname(to)), filesFolder(dirname(from)));
    const file = openSync(part, 'r+');
    try { fsyncSync(file); } finally { closeSync(file); }
    renameSync(part, to);
    return missing.length;
  } catch (error) {
    for (const end of ['', '-wal', '-shm', '-journal']) rmSync(`${part}${end}`, { force: true });
    throw error;
  }
}

/** Takes away the files that no copy in this folder needs any more. When one of the copies can not be read, nobody knows what it needs, and everything stays. */
export function dropSpare(folder: string, key: Uint8Array): void {
  const spare = new Set(ourFiles(filesFolder(folder)));
  for (const one of readdirSync(folder, { withFileTypes: true })) {
    if (!spare.size) return;
    if (!one.isFile() || one.name.endsWith('.part')) continue;
    let copy: ReturnType<typeof openFile>;
    // The owner may have put a copy with a name of their own here. What is no copy at all needs nothing.
    try { copy = openFile(join(folder, one.name), Buffer.from(key), { readonly: true }); } catch (error) { if (one.name.endsWith('.backup')) throw error; continue; }
    // A copy from before there were files has no such table.
    try { if (copy.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'files'").get()) for (const file of namedFiles(copy)) spare.delete(file); } finally { copy.close(); }
  }
  for (const file of spare) rmSync(join(filesFolder(folder), file), { force: true });
}

if (!isMainThread && (workerData?.job === 'copy' || workerData?.job === 'spare')) {
  const { job, ...it } = workerData as Copy & { job: string };
  try { parentPort!.postMessage({ ok: true, missing: job === 'copy' ? copyFile(it) : dropSpare(it.to, it.key) ?? 0 }); }
  catch (error) { parentPort!.postMessage({ ok: false, code: (error as { code?: string }).code || (error as Error)?.message?.slice(0, 120) || '' }); }
}
