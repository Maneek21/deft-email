/**
 * The master key and what is made from it.
 * The key lies in a file or a variable outside the data folder. It seals small secrets (sign-ins, grants), it wraps the key of each mailbox file,
 * and the key of the workspace file is made from it. Without it nothing here can be read, so it is never replaced while there is data.
 */
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, writeSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { CannotStart, type Config } from '../config.ts';

export const sha256 = (text: string | Uint8Array) => createHash('sha256').update(text).digest();
/** A short name made of the parts. The same parts always give the same name, and no two lists of parts look alike. */
export const digest = (...parts: string[]) => createHash('sha256').update(parts.map((part) => `${Buffer.byteLength(part)}:${part}`).join('')).digest('base64url').slice(0, 22);
export const secret = () => randomBytes(32).toString('base64url');
export const newId = (kind: string) => `${kind}_${randomBytes(9).toString('base64url')}`;

export type Vault = {
  /** `what` names the thing that is sealed. It opens only under the same name, so one sealed value cannot stand in for another. */
  seal(value: unknown, what: string): Buffer;
  open<T>(sealed: Uint8Array, what: string): T;
  /** A key for one use, always the same for the same name. */
  key(use: string): Buffer;
};

export function vault(master: Buffer): Vault {
  const key = (use: string) => Buffer.from(hkdfSync('sha256', master, 'deft-email', use, 32));
  const sealing = key('seal 1');
  return {
    key,
    seal(value, what) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', sealing, nonce).setAAD(Buffer.from(what));
      const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
      return Buffer.concat([Buffer.of(1), nonce, cipher.getAuthTag(), body]);
    },
    open(sealed, what) {
      if (sealed[0] !== 1) throw new Error('unknown seal');
      const opener = createDecipheriv('aes-256-gcm', sealing, sealed.subarray(1, 13)).setAAD(Buffer.from(what)).setAuthTag(sealed.subarray(13, 29));
      return JSON.parse(Buffer.concat([opener.update(sealed.subarray(29)), opener.final()]).toString('utf8'));
    },
  };
}

function parse(text: string, from: string): Buffer {
  const clean = text.trim();
  const key = /^[0-9a-f]{64}$/i.test(clean) ? Buffer.from(clean, 'hex') : Buffer.from(clean, 'base64');
  if (key.length !== 32) throw new CannotStart(`The master key in ${from} is not a key. It must be 32 bytes, written as 64 hex signs or in base64.`);
  return key;
}

const inside = (folder: string, path: string) => { const way = relative(folder, path); return way !== '' && way !== '..' && !way.startsWith(`..${sep}`) && !isAbsolute(way); };
/** Anything in the folder counts as data, except the lock and an empty folder. */
export const hasData = (folder: string): boolean => existsSync(folder) && readdirSync(folder, { withFileTypes: true }).some((one) => (one.isDirectory() ? hasData(join(folder, one.name)) : !one.name.startsWith('.lock')));

/** Reads the master key. Makes one only at the very first start, when there is no data at all. */
export function masterKey(config: Pick<Config, 'data' | 'key' | 'keyFile'>, say: (line: string) => void): Buffer {
  if (config.key) return parse(config.key, 'DEFT_EMAIL_KEY');
  if (inside(config.data, config.keyFile)) throw new CannotStart(`The master key must not lie in the data folder: whoever copies the folder would have both. Move ${config.keyFile} to another place and set DEFT_EMAIL_KEY_FILE.`);
  if (existsSync(config.keyFile)) return parse(readFileSync(config.keyFile, 'utf8'), config.keyFile);
  if (hasData(config.data)) throw new CannotStart(`The master key is missing: there is no file ${config.keyFile} and DEFT_EMAIL_KEY is not set, but ${config.data} holds data. Put back the key this data was made with. No new key was made.`);
  const made = randomBytes(32), folder = dirname(config.keyFile), first = mkdirSync(folder, { recursive: true, mode: 0o700 });
  const flushed = (path: string, flags: string, write?: (file: number) => void) => { const file = openSync(path, flags, 0o600); try { write?.(file); fsyncSync(file); } finally { closeSync(file); } };
  // On the disk before anything is written with it: data without its key can never be read. A name is on the disk only when its folder is.
  flushed(config.keyFile, 'wx', (file) => writeSync(file, `${made.toString('base64')}\n`));
  if (process.platform !== 'win32') {
    chmodSync(config.keyFile, 0o600);
    for (let one = folder; ; one = dirname(one)) { flushed(one, 'r'); if (!first || one === dirname(first)) break; }
  }
  say(`A new master key was made: ${config.keyFile}. Keep a copy in a safe place that is not beside the data or the backups. Without it nothing can be read.`);
  return made;
}
