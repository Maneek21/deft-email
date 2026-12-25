/**
 * One server for one data folder. SQLite holds a lock of the operating system on this file as long as the process lives:
 * a crash lets go of it by itself, and no old file can keep a new start out. (From runtime/writer-lifetime-lock.mjs.)
 */
import { lstatSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3-multiple-ciphers';
import { CannotStart } from '../config.ts';

// A file that nobody holds any more is closed by the garbage collector, and the lock would go with it.
const held = new Set<InstanceType<typeof Database>>();

export function lock(folder: string): () => void {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, '.lock');
  const there = lstatSync(path, { throwIfNoEntry: false });
  if (there && !there.isFile()) throw new CannotStart(`${path} is not a plain file. Remove it and start again.`);
  // Of two that start in the same moment each may meet the other half way. After this short wait one of them has it.
  const file = new Database(path, { timeout: 500 });
  try {
    file.pragma('journal_mode = DELETE');
    file.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    file.close();
    if (/^SQLITE_(BUSY|LOCKED)/.test((error as { code?: string }).code ?? '')) throw new CannotStart(`Another server already works with ${folder}. Stop it first, or give this one its own folder (DEFT_EMAIL_DATA).`);
    throw error;
  }
  held.add(file);
  return () => { held.delete(file); file.close(); };
}
