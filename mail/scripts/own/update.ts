/**
 * Brings the newest version, when a person asks for it, from the one place Email comes from. Nothing here runs by itself.
 * A version is what lies under a tag `mail-v0.1.0`. What is on the main branch is not finished, and the tags `v1.…` in the same place belong to the earlier app: neither is ever fetched.
 * It is the program as its authors wrote it, over a secure line to GitHub. Its packages are fetched like those of the first start: from the lock file, with their hashes.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { trustThisComputer } from './deft.ts';
import { Ending, inWords, remove, Stop, type Places } from './places.ts';
import { compare, isNumber, numberOf, versionOf, type Version } from './versions.ts';

const TAG = 'refs/tags/mail-v', MOST = 200_000_000;
/**
 * The question that git itself asks: all tags whose name begins so (protocol 2, `ls-refs`). One short answer, and nobody needs an account for it.
 * GitHub's other list (api.github.com) answers one internet connection sixty times an hour. At home and in offices many share a connection, and then nobody has asked too often and hears that they did.
 */
const LIST = 'https://github.com/Maneek21/deft-email.git/git-upload-pack', line = (text: string) => `${(text.length + 4).toString(16).padStart(4, '0')}${text}`;
const ASK = { method: 'POST', headers: { 'Git-Protocol': 'version=2', 'Content-Type': 'application/x-git-upload-pack-request' }, body: `${line('command=ls-refs\n')}0001${line(`ref-prefix ${TAG}\n`)}0000` };
/** The names in an answer of git: lines with their length before them, and 0000 at the end. Null: it is something else. */
function namesIn(said: string): string[] | null {
  const names: string[] = [];
  for (let at = 0; ;) {
    const four = said.slice(at, at + 4), size = /^[0-9a-f]{4}$/.test(four) ? parseInt(four, 16) : NaN;
    if (size === 0) return names;
    const [, name] = /^[0-9a-f]{40,64} ([^ \n]+)/.exec(said.slice(at + 4, at + size)) ?? [];
    if (!name || at + size > said.length) return null;
    names.push(name);
    at += size;
  }
}
const packed = (number: string) => `https://codeload.github.com/Maneek21/deft-email/tar.gz/${TAG}${number}`;

/** The files in a packed folder as GitHub makes it (tar, with pax for long names). Links and everything else that is no plain file are passed over. */
export function* unpack(tar: Buffer): Generator<{ name: string; bytes: Buffer }> {
  const text = (at: number, length: number) => { const part = tar.subarray(at, at + length), end = part.indexOf(0); return part.subarray(0, end < 0 ? length : end).toString('utf8'); };
  let longer: string | null = null;
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const length = text(at + 124, 12).trim() || '0', size = /^[0-7]+$/.test(length) ? parseInt(length, 8) : NaN, kind = String.fromCharCode(tar[at + 156]!), bytes = tar.subarray(at + 512, at + 512 + size), before = text(at + 345, 155);
    if (!(bytes.length === size)) throw new Error('a size in the folder is wrong, or it is cut off');
    if (kind === 'x') longer = /^\d+ path=(.*)$/m.exec(bytes.toString('utf8'))?.[1] ?? null;
    else if (kind !== 'g') { if (kind === '0' || kind === '\0') yield { name: longer ?? (before ? `${before}/` : '') + text(at, 100), bytes }; longer = null; }
    at += 512 + Math.ceil(size / 512) * 512;
  }
}
const safe = (name: string) => !/[\\:\0]/.test(name) && name.split('/').every((part) => part !== '' && part !== '.' && part !== '..');

const stop = (text: string) => new Stop(`${text} Email stays as it is.`);
/** Everything that comes from an address, or in words why not. */
async function take(from: string, signal: AbortSignal, ms: number, most: number, ask: RequestInit = {}): Promise<Buffer> {
  trustThisComputer();
  try {
    const answer = await fetch(from, { ...ask, signal: AbortSignal.any([signal, AbortSignal.timeout(ms)]) });
    // GitHub says 403 to a computer that asks too often, and 0 for what is left. A 403 without that is something else.
    if (answer.status === 429 || (answer.status === 403 && (answer.headers.get('x-ratelimit-remaining') === '0' || answer.headers.has('retry-after')))) throw stop('GitHub was asked too often from this internet connection, and gives no answer for now. Try again in an hour.');
    if (!answer.ok || !answer.body) throw stop('The new version is not there right now. Try again later.');
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of answer.body) { size += part.byteLength; if (size > most) throw stop('What came in is no version of Email.'); parts.push(part); }
    return Buffer.concat(parts);
  } catch (error) { if (signal.aborted) throw new Ending(); throw error instanceof Stop ? error : stop('The new version could not be fetched. Is this computer on the internet?'); }
}

/** The number of the newest version there is. Null: this computer has a place of its own for new versions (DEFT_EMAIL_UPDATE), and what lies there is known only when it is fetched. */
export async function newestNumber(signal: AbortSignal): Promise<string | null> {
  if (process.env.DEFT_EMAIL_UPDATE) return null;
  const names = namesIn((await take(LIST, signal, 30_000, 10_000_000, ASK)).toString('latin1'));
  // A page of a hotel, perhaps, that wants a sign-in first.
  if (!names) throw stop('The answer about new versions was not one of GitHub. Open any page in your browser: this network may want you to sign in first.');
  const newest = names.filter((name) => name.startsWith(TAG)).map((name) => name.slice(TAG.length)).filter(isNumber).sort(compare).at(-1);
  if (!newest) throw stop('There is no version of Email to fetch yet.');
  return newest;
}

/** Puts a version into a folder of ours and says which one it is. `number`: the one that was found. Null: whatever lies at DEFT_EMAIL_UPDATE. */
export async function fetchVersion(places: Places, signal: AbortSignal, number: string | null): Promise<{ root: string; version: Version }> {
  const root = places.fresh, came = await take(number === null ? process.env.DEFT_EMAIL_UPDATE! : packed(number), signal, 300_000, MOST);
  let tar: Buffer;
  try { tar = gunzipSync(came, { maxOutputLength: MOST }); } catch { throw stop('The new version could not be fetched whole. Try again later.'); }
  await remove(places, root);
  let count = 0;
  try {
    for (const { name, bytes } of unpack(tar)) {
      // Everything lies in one folder with a name of its own, and Email in `mail` there.
      const [, inside, ...rest] = name.split('/');
      if (inside !== 'mail' || !rest.length || !safe(name)) continue;
      const to = join(root, ...rest);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, bytes);
      count++;
    }
    const version = versionOf(root, places);
    // The tag and the program in it have to say the same. Otherwise somebody made a mistake, and the next look would find it new again.
    if (number !== null && numberOf(root) !== number) throw new Error(`it says ${numberOf(root)}, and not ${number}`);
    return { root, version };
  } catch (error) {
    // No half folder stays.
    await remove(places, root);
    throw stop(inWords(error) ?? (count ? 'What came in is no version of Email.' : 'There is no newer version.'));
  }
}
