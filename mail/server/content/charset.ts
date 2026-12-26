/** Bytes to words, in every character set mail still comes in. */
import { TextDecoder } from 'node:util';
import { strip } from './ends.ts';

const ALIASES = new Map(Object.entries({
  'cp932': 'shift_jis', 'x-ms-cp932': 'shift_jis', 'cp936': 'gbk', 'ms936': 'gbk', 'cp949': 'euc-kr', 'ms949': 'euc-kr', 'cp950': 'big5', 'ms950': 'big5',
  'utf': 'utf-8', 'utf_8': 'utf-8', 'cp65001': 'utf-8', 'x-utf-8': 'utf-8', 'utf-8-sig': 'utf-8', 'utf8mb4': 'utf-8',
  'latin-1': 'windows-1252', 'iso8859_1': 'windows-1252', 'iso-8859': 'windows-1252', 'x-iso-8859-1': 'windows-1252',
  'iso-8859-16': 'iso-8859-2', 'unicode-1-1-utf-7': 'utf-7', 'x-unicode-2-0-utf-7': 'utf-7', 'utf7': 'utf-7', 'csutf7': 'utf-7',
  'x-sjis-jisx0213': 'shift_jis', 'jis': 'iso-2022-jp', 'iso-2022-jp-ms': 'iso-2022-jp', 'iso-2022-jp-1': 'iso-2022-jp', 'iso-2022-jp-2': 'iso-2022-jp',
  'cp50220': 'iso-2022-jp', 'cp50221': 'iso-2022-jp', 'eucjp': 'euc-jp', 'eucjp-win': 'euc-jp', 'cp51932': 'euc-jp', 'eucgb2312-cn': 'gbk',
}));
/** Labels that say nothing, or that are wrong so often that the bytes are asked first. */
const VAGUE = new Set(['', 'us-ascii', 'ascii', 'ansi_x3.4-1968', 'x-unknown', 'unknown', 'unknown-8bit', '8bit', '7bit', 'default', 'default_charset', 'none', 'binary', 'x-user-defined', 'us']);

const decoders = new Map<string, TextDecoder | null>();
function decoderFor(label: string): TextDecoder | null {
  let found = decoders.get(label);
  if (found === undefined) {
    try { found = new TextDecoder(label); } catch { found = null; }
    if (decoders.size < 500) decoders.set(label, found);
  }
  return found;
}
const strictUtf8 = new TextDecoder('utf-8', { fatal: true });
const latin = new TextDecoder('windows-1252');

function utf8OrNull(bytes: Uint8Array): string | null {
  try { return strictUtf8.decode(bytes); } catch { return null; }
}

/** The name `TextDecoder` knows, `utf-7`, or null when the label says nothing. */
export function charsetName(label: string | null | undefined): string | null {
  // No name of a character set is this long.
  let name = strip((label ?? '').slice(0, 100).toLowerCase(), '"\'').replace(/\*.*$/, '').replace(/^(cs|x-)(?=(windows|cp|iso|utf))/, '');
  name = ALIASES.get(name) ?? name;
  const numbered = /^(?:cp|win|windows)[-_ ]?(125\d|874)$/.exec(name);
  if (numbered) name = `windows-${numbered[1]}`;
  const iso = /^iso[-_ ]?8859[-_ ]?(\d{1,2})(?:[-_][ie])?$/.exec(name);
  if (iso) name = iso[1] === '16' ? 'iso-8859-2' : `iso-8859-${iso[1]}`;
  if (VAGUE.has(name)) return null;
  if (name === 'utf-7') return name;
  return decoderFor(name) ? name : null;
}

/** Every name that is read as UTF-16: `unicode`, `ucs-2` and more. */
export const isUtf16 = (label: string): boolean => decoderFor(charsetName(label) ?? '')?.encoding.startsWith('utf-16') ?? false;

/** Never throws. A wrong or missing label is repaired where the bytes make it certain. */
export function decodeBytes(bytes: Uint8Array, label?: string | null): string {
  if (bytes.length === 0) return '';
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  const name = charsetName(label);
  if (name === 'utf-7') return utf7(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString('latin1'));
  if (name === null || name === 'utf-8') {
    const text = utf8OrNull(bytes);
    if (text !== null) return name === null && text.includes('\x1b$') ? decoderFor('iso-2022-jp')!.decode(bytes) : text;
    // Broken UTF-8: a cut character is one mark. When nothing in it is UTF-8 at all, it was an old western set.
    if (name === 'utf-8' && looksUtf8(bytes)) return new TextDecoder('utf-8').decode(bytes);
    return latin.decode(bytes);
  }
  return decoderFor(name)!.decode(bytes);
}

function looksUtf8(bytes: Uint8Array): boolean {
  let good = 0, bad = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    if (b < 0x80) continue;
    const more = b >= 0xc2 && b < 0xe0 ? 1 : b >= 0xe0 && b < 0xf0 ? 2 : b >= 0xf0 && b < 0xf5 ? 3 : 0;
    let ok = more > 0;
    for (let k = 1; ok && k <= more; k++) ok = (bytes[i + k]! & 0xc0) === 0x80;
    if (ok) { good++; i += more; } else bad++;
  }
  return good > 0 && good >= bad;
}

function utf7(text: string): string {
  return text.replace(/\+([A-Za-z0-9+/]*)-?/g, (_all, code: string) => {
    if (code === '') return '+';
    const bytes = Buffer.from(code, 'base64');
    let out = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode(bytes.readUInt16BE(i));
    return out;
  });
}

/** Well-formed text that a database and a page both take: no NUL, no half characters. */
export const wellFormed = (text: string): string => (text.includes('\0') ? text.replaceAll('\0', '') : text).toWellFormed();
