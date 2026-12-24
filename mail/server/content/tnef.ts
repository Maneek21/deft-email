/** winmail.dat: the packet Outlook sometimes puts a mail's files and text in. */
import { decodeBytes } from './charset.ts';
import { withoutNuls } from './ends.ts';
import { LIMITS } from './limits.ts';

export type Tnef = { files: { name: string; type: string; bytes: Buffer; cid: string | null }[]; html: string | null; text: string | null };

/** Null when it is no such packet, or when it is broken before anything could be read. */
export function readTnef(bytes: Buffer): Tnef | null {
  if (bytes.length < 6 || bytes.readUInt32LE(0) !== 0x223e9f78) return null;
  const out: Tnef = { files: [], html: null, text: null };
  let codepage = 1252, at = 6, file: Tnef['files'][number] | null = null, compressed: Buffer | null = null;
  try {
    while (at + 9 <= bytes.length) {
      const id = bytes.readUInt32LE(at + 1) & 0xffff, size = bytes.readUInt32LE(at + 5), from = at + 9;
      if (from + size > bytes.length) break;
      const data = bytes.subarray(from, from + size);
      at = from + size + 2;
      if (id === 0x9007 && size >= 4) codepage = data.readUInt32LE(0);
      else if (id === 0x800c) out.text = words(data, codepage);
      else if (id === 0x9002) { if (out.files.length >= LIMITS.tnefFiles) break; file = { name: '', type: '', bytes: Buffer.alloc(0), cid: null }; out.files.push(file); }
      else if (id === 0x8010 && file) file.name ||= words(data, codepage);
      else if (id === 0x800f && file) file.bytes = data;
      else if (id === 0x9003 || id === 0x9005) for (const [tag, value] of properties(data)) {
        const kind = tag & 0xffff, which = tag >>> 16;
        const text = () => kind === 0x1f ? withoutNuls(decodeBytes(value, 'utf-16le')) : words(value, codepage);
        if (id === 0x9005 && file) {
          if (which === 0x3707) file.name = text(); else if (which === 0x3001) file.name ||= text();
          else if (which === 0x370e) file.type = text(); else if (which === 0x3712) file.cid = text().replace(/^<|>$/g, '') || null;
          else if (which === 0x3701 && kind === 0x102) file.bytes = value;
        } else if (id === 0x9003) {
          if (which === 0x1013) out.html = kind === 0x102 ? decodeBytes(value, `windows-${codepage}`) : text();
          else if (which === 0x1000) out.text = text();
          else if (which === 0x1009) compressed = value;
        }
      }
    }
  } catch { /* A broken end: what came before it stays. */ }
  if (!out.html && !out.text && compressed) {
    try {
      const rtf = openRtf(compressed);
      if (rtf.includes('\\fromhtml')) out.html = htmlInRtf(rtf, codepage); else out.text = textInRtf(rtf, codepage);
    } catch { /* The files are still there. */ }
  }
  out.files = out.files.filter((one) => one.bytes.length > 0 || one.name);
  return out.files.length || out.html || out.text ? out : null;
}
const words = (data: Buffer, codepage: number): string => withoutNuls(decodeBytes(data, codepage === 65001 ? 'utf-8' : `windows-${codepage}`));

const FIXED = new Map([[2, 4], [3, 4], [4, 4], [5, 8], [6, 8], [7, 8], [0xa, 4], [0xb, 4], [0x14, 8], [0x40, 8], [0x48, 16]]);
function* properties(data: Buffer): Generator<[number, Buffer]> {
  let at = 4;
  const count = data.readUInt32LE(0);
  for (let i = 0; i < count && i < 5000 && at + 4 <= data.length; i++) {
    let kind = data.readUInt16LE(at);
    const id = data.readUInt16LE(at + 2);
    at += 4;
    if (id >= 0x8000) {
      // A property with a name: its number says nothing, so it is only stepped over.
      at += 16;
      const named = data.readUInt32LE(at); at += 4;
      if (named === 0) at += 4; else { const length = data.readUInt32LE(at); at += 4 + ((length + 3) & ~3); }
    }
    const many = (kind & 0x1000) !== 0;
    kind &= 0xfff;
    const fixed = FIXED.get(kind);
    const values = many || fixed === undefined ? data.readUInt32LE(at) : 1;
    if (many || fixed === undefined) at += 4;
    for (let k = 0; k < values && k < 5000; k++) {
      const size = fixed ?? data.readUInt32LE(at);
      if (fixed === undefined) at += 4;
      if (at + size > data.length) return;
      if (k === 0) yield [((id << 16) | kind) >>> 0, data.subarray(at, at + size)];
      at += (size + 3) & ~3;
    }
  }
}

const START = Buffer.from('{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx', 'latin1');
/** The packing of RTF in Outlook's packets ([MS-OXRTFCP]). */
function openRtf(data: Buffer): string {
  const size = Math.min(data.readUInt32LE(4), LIMITS.bodyBytes);
  const kind = data.readUInt32LE(8);
  if (kind === 0x414c454d) return data.toString('latin1', 16, 16 + size);
  if (kind !== 0x75465a4c) return '';
  const out = Buffer.alloc(START.length + size + 32);
  START.copy(out);
  let to = START.length, at = 16;
  while (at < data.length && to < START.length + size) {
    const flags = data[at++]!;
    for (let bit = 0; bit < 8 && at < data.length && to < START.length + size; bit++) {
      if (!(flags & (1 << bit))) { out[to++] = data[at++]!; continue; }
      const pair = data.readUInt16BE(at); at += 2;
      const length = (pair & 15) + 2;
      let back = (to - (pair >> 4)) & 0xfff;
      if (back === 0) return out.toString('latin1', START.length, to);
      for (let i = 0; i < length && to < out.length; i++) { out[to] = to - back >= 0 ? out[to - back]! : 32; to++; }
    }
  }
  return out.toString('latin1', START.length, Math.min(to, START.length + size));
}

/** HTML that Outlook wrapped in RTF ([MS-OXRTFEX]): the pieces in `{\*\htmltag ...}` and what is outside `\htmlrtf`. */
const htmlInRtf = (rtf: string, codepage: number): string => rtfWords(rtf, codepage, true);
const textInRtf = (rtf: string, codepage: number): string => rtfWords(rtf, codepage, false).trim();
const MARKS = new Map([['lquote', '‘'], ['rquote', '’'], ['ldblquote', '“'], ['rdblquote', '”'], ['bullet', '•'], ['endash', '–'], ['emdash', '—']]);
const SKIPPED = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'generator', 'themedata', 'listtable', 'listoverridetable', 'mhtmltag']);
function rtfWords(rtf: string, codepage: number, html: boolean): string {
  let out = '', bytes: number[] = [], skipLetters = 0;
  const flush = () => { if (bytes.length) { out += words(Buffer.from(bytes), codepage); bytes = []; } };
  const put = (text: string) => { flush(); out += text; };
  type Group = { hidden: boolean; plain: boolean; tag: boolean };
  const stack: Group[] = [];
  let now: Group = { hidden: false, plain: false, tag: false };
  const token = /\\([a-z]{1,40})(-?\d{1,10})? ?|\\'([0-9a-fA-F]{2})|\\([^a-z'])|([{}])|[\r\n]+|([^\\{}\r\n]+)/g;
  for (let found; (found = token.exec(rtf));) {
    const [, name, number, hex, sign, brace, text] = found;
    const open = !now.hidden && (!html || now.tag || !now.plain);
    if (brace === '{') { if (stack.length > 200) break; stack.push(now); now = { ...now }; }
    else if (brace === '}') { flush(); now = stack.pop() ?? now; }
    else if (hex !== undefined) { if (skipLetters > 0) skipLetters--; else if (open) bytes.push(parseInt(hex, 16)); }
    else if (text !== undefined) {
      let rest = text;
      if (skipLetters > 0) { const drop = Math.min(skipLetters, rest.length); rest = rest.slice(drop); skipLetters -= drop; }
      if (open && rest) put(rest);
    } else if (sign !== undefined) {
      if (sign === '*') now.hidden = !/^\\htmltag/.test(rtf.slice(token.lastIndex, token.lastIndex + 8));
      else if (open) put(sign === '~' ? '\u00a0' : sign === '_' ? '-' : /[\\{}]/.test(sign) ? sign : '');
    } else if (name !== undefined) {
      if (name === 'htmltag') { now.tag = true; now.hidden = false; }
      else if (name === 'htmlrtf') now.plain = number !== '0';
      else if (SKIPPED.has(name)) now.hidden = true;
      else if (open) {
        if (name === 'par' || name === 'line') put('\n'); else if (name === 'tab') put('\t');
        else if (name === 'u') { put(String.fromCharCode(Number(number) & 0xffff)); skipLetters = 1; }
        else { const mark = MARKS.get(name); if (mark) put(mark); }
      }
    }
  }
  flush();
  return out;
}
