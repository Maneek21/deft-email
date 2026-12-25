/**
 * Brings the newest version, when a person asks for it, from the one place Email comes from. Nothing here runs by itself.
 * It is the program as its authors wrote it, over a secure line to GitHub. Its packages are fetched like those of the first start: from the lock file, with their hashes.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { trustThisComputer } from './deft.ts';
import { Ending, inWords, remove, Stop, type Places } from './places.ts';
import { versionOf, type Version } from './versions.ts';

const FROM = 'https://codeload.github.com/Maneek21/deft-email/tar.gz/refs/heads/main', MOST = 200_000_000;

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

/** Puts the newest version into a folder of ours and says which one it is. */
export async function fetchNewest(places: Places, signal: AbortSignal): Promise<{ root: string; version: Version }> {
  const from = process.env.DEFT_EMAIL_UPDATE || FROM, root = places.fresh, stop = (text: string) => new Stop(`${text} Email stays as it is.`);
  let tar: Buffer;
  trustThisComputer();
  try {
    const answer = await fetch(from, { signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]) });
    if (!answer.ok || !answer.body) throw stop('The new version is not there right now. Try again later.');
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of answer.body) { size += part.byteLength; if (size > MOST) throw stop('What came in is no version of Email.'); parts.push(part); }
    tar = gunzipSync(Buffer.concat(parts), { maxOutputLength: MOST });
  } catch (error) { if (signal.aborted) throw new Ending(); throw error instanceof Stop ? error : stop('The new version could not be fetched. Is this computer on the internet?'); }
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
    return { root, version: versionOf(root, places) };
  } catch (error) {
    // No half folder stays.
    await remove(places, root);
    throw stop(inWords(error) ?? (count ? 'What came in is no version of Email.' : 'There is no newer version.'));
  }
}
