/** The head of a mail: names and values, the encoded words in them, and the parameters of a value. */
import { decodeBytes, wellFormed } from './charset.ts';
import { LIMITS } from './limits.ts';

/** In the order they came. Names are in small letters, values are on one line and still encoded. */
export class Headers {
  readonly list: { name: string; value: string }[];
  constructor(list: { name: string; value: string }[]) { this.list = list; }
  get(name: string): string | null { return this.list.find((one) => one.name === name)?.value ?? null; }
  all(name: string): string[] { return this.list.filter((one) => one.name === name).map((one) => one.value); }
  /** A value for a person: encoded words read, control marks gone. */
  text(name: string): string { return cleanLine(decodeWords(this.get(name) ?? '')); }
}

const NAME = /^([!-9;-~]{1,200})[ \t]*:/;

/** Reads the head that starts at `from`. `body` is where the rest begins. Empty lines before a whole mail are stepped over; in a part they mean that it has no head. */
export function readHeaders(bytes: Buffer, from = 0, to = bytes.length, whole = true): { headers: Headers; body: number } {
  const list: { name: string; value: string }[] = [];
  const body = scan(bytes, from, to, Math.min(to, from + LIMITS.headerBytes), whole, (name, value) => { if (list.length < LIMITS.headers) list.push({ name, value }); });
  return { headers: new Headers(list), body };
}
/** The same mail without the lines of its head that have such a name, each with the lines it goes on in. Nothing else changes, not one byte. */
export function withoutLines(bytes: Buffer, names: RegExp): Buffer {
  const kept: Buffer[] = [];
  let at = 0;
  scan(bytes, 0, bytes.length, bytes.length, true, (name, _value, start, end) => { if (names.test(name)) { kept.push(bytes.subarray(at, start)); at = end; } });
  return at === 0 ? bytes : Buffer.concat([...kept, bytes.subarray(at)]);
}

/** Goes through a head and gives each line of it to `take`, joined with those it goes on in, and where it stands. Gives back where the rest begins. */
function scan(bytes: Buffer, from: number, to: number, stop: number, whole: boolean, take: (name: string, value: string, start: number, end: number) => void): number {
  const head = bytes.subarray(0, stop);
  let at = from, lf = -1, any = false, current: { name: string; parts: string[]; start: number } | null = null;
  const close = () => { if (current) take(current.name, current.parts.join('').trim(), current.start, at); current = null; };
  while (at < stop) {
    // A line ends with CRLF, with LF, or in very old mail with CR alone.
    // The next LF is looked for once, and not behind the head: with CR alone it may be far away.
    if (lf < at) { lf = head.indexOf(10, at); if (lf === -1) lf = stop; }
    const end = lf;
    const cr = bytes.subarray(at, end).indexOf(13);
    let next = Math.min(end + 1, to), stopText = end;
    if (cr !== -1) {
      stopText = at + cr;
      if (stopText !== end - 1) next = stopText + 1;
    }
    if (stopText === at) {
      if (whole && !any && next < stop) { at = next; if (at - from < 100) continue; }
      close();
      return next;
    }
    const first = bytes[at]!;
    const line = lineText(bytes.subarray(at, stopText));
    if ((first === 32 || first === 9) && current) current.parts.push(` ${line.trim()}`);
    else {
      const found = NAME.exec(line);
      if (found) { close(); any = true; current = { name: found[1]!.toLowerCase(), parts: [line.slice(found[0].length).trim()], start: at }; }
      else if (!any && /^>?From /.test(line)) { /* the first line of an mbox file */ }
      else {
        // No header and no empty line before it: the text has begun. Without any header there was no head at all.
        close();
        return any ? at : from;
      }
    }
    at = next;
  }
  close();
  return at;
}

function lineText(bytes: Buffer): string {
  const text = bytes.toString('latin1');
  // Raw letters in a head should be UTF-8. When they are not, they are the old western set or Japanese.
  return /[\x80-\xff\x1b]/.test(text) ? decodeBytes(bytes, null) : text;
}

/** `=?utf-8?Q?...?=` in all its broken forms. Pieces that stand side by side are joined as bytes first: many programs cut a letter in half. */
export function decodeWords(value: string): string {
  if (!value.includes('=?')) return value;
  let out = '', at = 0;
  let held: { charset: string; bytes: Buffer[] } | null = null;
  const flush = () => { if (held) out += decodeBytes(Buffer.concat(held.bytes), held.charset); held = null; };
  for (;;) {
    const start = value.indexOf('=?', at);
    if (start === -1) break;
    const kind = value.indexOf('?', start + 2);
    if (kind === -1) break;
    const letter = value[kind + 1]?.toLowerCase();
    const charset = value.slice(start + 2, kind);
    if (value[kind + 2] !== '?' || (letter !== 'q' && letter !== 'b') || charset.length > 80 || /\s/.test(charset)) {
      flush(); out += value.slice(at, start + 2); at = start + 2; continue;
    }
    let end = value.indexOf('?=', kind + 3);
    if (end === -1) break;
    // "=?utf-8?Q??=" is empty, and "?=" can be the start of "?=20".
    while (letter === 'q' && value[end + 2] !== undefined && /^[0-9A-F]{2}/.test(value.slice(end + 2, end + 4)) && value.indexOf('?=', end + 2) !== -1 && !/\s/.test(value.slice(end, value.indexOf('?=', end + 2)))) end = value.indexOf('?=', end + 2);
    const between = value.slice(at, start);
    if (between.trim() !== '' || !held) { flush(); out += between; }
    const text = value.slice(kind + 3, end);
    const bytes = letter === 'b' ? base64(text) : quoted(text);
    const name = charset.toLowerCase();
    if (held && (held as { charset: string }).charset !== name) flush();
    if (held) (held as { bytes: Buffer[] }).bytes.push(bytes); else held = { charset: name, bytes: [bytes] };
    at = end + 2;
  }
  flush();
  return out + value.slice(at);
}

/** Pieces that each end with "=" are read one after the other, as mail programs do. */
export function base64(text: string): Buffer {
  const pad = text.indexOf('=');
  if (pad === -1 || !/=[^=\s]/.test(text.slice(pad))) return Buffer.from(text, 'base64');
  const out = Buffer.allocUnsafe(Math.ceil(text.length * 0.75));
  let to = 0, held = 0, bits = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i), six = code < 128 ? SIX[code]! : -1;
    if (code === 61) { held = 0; bits = 0; }
    if (six < 0) continue;
    held = (held << 6) | six; bits += 6;
    if (bits >= 8) { bits -= 8; out[to++] = held >> bits; held &= (1 << bits) - 1; }
  }
  return out.subarray(0, to);
}
/** The six bits of each letter of base64, in both of its spellings. */
const SIX = Array.from({ length: 128 }, (_one, code) => { const at = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/-_'.indexOf(String.fromCharCode(code)); return at > 63 ? at - 2 : at; });

function quoted(text: string): Buffer {
  if (/[^\x00-\xff]/.test(text)) text = Buffer.from(text, 'utf8').toString('latin1');
  return Buffer.from(text.replaceAll('_', ' ').replace(/=([0-9A-Fa-f]{2})/g, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1');
}

/** Marks that turn the direction of a line, or that nobody can see. In names they are only used to deceive. */
export const HIDDEN = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff\ufff9-\ufffb\ufffe\uffff]/g;
export const cleanLine = (text: string): string => wellFormed(text.replace(HIDDEN, '').replace(/\s+/g, ' ').trim());

export type Value = { value: string; params: Map<string, string> };

/** `text/plain; charset="utf-8"; name*0*=utf-8''a%20b` and everything that looks a little like it. */
export function readValue(raw: string | null): Value {
  const params = new Map<string, string>();
  if (!raw) return { value: '', params };
  const pieces = splitOutside(raw, ';');
  const value = pieces[0]!.trim().toLowerCase();
  const long = new Map<string, { index: number; coded: boolean; text: string }[]>();
  for (const piece of pieces.slice(1, 200)) {
    const equal = piece.indexOf('=');
    if (equal < 1) continue;
    const name = piece.slice(0, equal).trim().toLowerCase();
    let text = piece.slice(equal + 1).trim();
    if (text.startsWith('"')) text = text.slice(1, text.length > 1 && text.endsWith('"') ? -1 : undefined).replace(/\\(["\\])/g, '$1');
    const split = /^([^*]+)(?:\*(\d{1,4}))?(\*)?$/.exec(name);
    if (split && (split[2] !== undefined || split[3])) {
      const list = long.get(split[1]!) ?? [];
      list.push({ index: Number(split[2] ?? 0), coded: Boolean(split[3]), text });
      long.set(split[1]!, list);
    } else if (!params.has(name)) params.set(name, text);
  }
  for (const [name, list] of long) {
    list.sort((a, b) => a.index - b.index);
    let charset: string | null = null;
    const bytes = list.map((part, i) => {
      let text = part.text;
      if (!part.coded) return Buffer.from(text, 'utf8');
      if (i === 0) {
        const mark = /^([^']*)'[^']*'/.exec(text);
        if (mark) { charset = mark[1]!; text = text.slice(mark[0].length); }
      }
      return Buffer.from(Buffer.from(text, 'utf8').toString('latin1').replace(/%([0-9A-Fa-f]{2})/g, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1');
    });
    params.set(name, decodeBytes(Buffer.concat(bytes), charset ?? 'utf-8'));
  }
  return { value, params };
}

/** Splits at a mark, but not inside "quotes". A quote that never closes counts as a plain letter. */
export function splitOutside(text: string, mark: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const letter = text[i];
    if (letter === '"') {
      let end = i + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      if (end < text.length) i = end; else return [...out, ...text.slice(start).split(mark)];
    } else if (letter === mark) { out.push(text.slice(start, i)); start = i + 1; }
  }
  out.push(text.slice(start));
  return out;
}
