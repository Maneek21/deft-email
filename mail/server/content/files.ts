/** Files: safe names, what a file really is, what may be shown in the page, and the head of a download. */
import { strip } from './ends.ts';
import { cleanLine } from './headers.ts';
import { LIMITS } from './limits.ts';

/** What the first bytes say. Null when they say nothing. */
export function realType(bytes: Uint8Array): string | null {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, 1024));
  const starts = (...codes: number[]) => codes.every((code, i) => head[i] === code);
  const word = (at: number, text: string) => head.toString('latin1', at, at + text.length) === text;
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (word(0, 'GIF87a') || word(0, 'GIF89a')) return 'image/gif';
  if (word(0, 'RIFF') && word(8, 'WEBP')) return 'image/webp';
  if (word(4, 'ftypavif') || word(4, 'ftypavis')) return 'image/avif';
  if (word(4, 'ftypheic') || word(4, 'ftypheix') || word(4, 'ftypmif1')) return 'image/heic';
  if (word(0, 'BM') && head.length > 26 && head.readUInt32LE(6) === 0 && [12, 40, 52, 56, 64, 108, 124].includes(head.readUInt32LE(14))) return 'image/bmp';
  if (starts(0x49, 0x49, 0x2a, 0) || starts(0x4d, 0x4d, 0, 0x2a)) return 'image/tiff';
  if (head.indexOf('%PDF-') !== -1) return 'application/pdf';
  if (starts(0x50, 0x4b, 3, 4) || starts(0x50, 0x4b, 5, 6)) return 'application/zip';
  if (starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return 'application/x-cfb';
  if (word(0, 'Rar!')) return 'application/vnd.rar';
  if (starts(0x37, 0x7a, 0xbc, 0xaf)) return 'application/x-7z-compressed';
  if (starts(0x1f, 0x8b)) return 'application/gzip';
  if (word(0, 'MZ')) return 'application/x-msdownload';
  if (starts(0x7f, 0x45, 0x4c, 0x46)) return 'application/x-elf';
  const text = head.toString('latin1').replace(/^\xef\xbb\xbf/, '').trimStart().toLowerCase();
  if (/^(<!doctype html|<html|<head|<body|<script|<iframe|<table|<div|<a\s)/.test(text)) return 'text/html';
  if (/^(<\?xml[^>]*>\s*)?(<!--[^>]*-->\s*)*(<!doctype svg[^>]*>\s*)?<svg[\s>]/.test(text)) return 'image/svg+xml';
  return null;
}
const looksText = (bytes: Uint8Array): boolean => !bytes.subarray(0, 4096).includes(0);

/** The kinds a page may show. Everything else saves. SVG and HTML can hold scripts and are not here. */
export const SHOWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'application/pdf', 'text/plain']);

const BY_END = new Map(Object.entries({
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', heic: 'image/heic', svg: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff',
  txt: 'text/plain', log: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html', htm: 'text/html', ics: 'text/calendar', vcf: 'text/vcard', json: 'application/json', xml: 'application/xml', eml: 'message/rfc822', rtf: 'application/rtf',
  doc: 'application/msword', xls: 'application/vnd.ms-excel', ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet', zip: 'application/zip', gz: 'application/gzip', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', mp4: 'video/mp4', mov: 'video/quicktime',
}));
const END_OF = new Map([...[...BY_END].map(([end, type]) => [type, end] as const), ['image/jpeg', 'jpg'], ['text/plain', 'txt'], ['text/html', 'html'], ['image/tiff', 'tif']]);

/** One name for a file's kind, from its bytes first, then from its name and what the mail said. Never better than the bytes allow. */
export function typeOf(name: string, said: string, bytes: Uint8Array): string {
  const real = realType(bytes), end = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  const byName = BY_END.get(end) ?? null;
  const claimed = said.trim().toLowerCase().split(';')[0]!.trim();
  const plain = /^[a-z0-9][\w.+-]{0,100}\/[a-z0-9][\w.+-]{0,100}$/.test(claimed) && !['application/octet-stream', 'application/x-download', 'application/binary', 'application/force-download'].includes(claimed) ? claimed : null;
  const guess = plain ?? byName ?? 'application/octet-stream';
  if (real === 'application/zip' || real === 'application/x-cfb') {
    // Office files are packed this way. The name says which one.
    if (byName && /openxml|opendocument|msword|ms-excel|ms-powerpoint/.test(byName)) return byName;
    return real === 'application/zip' ? (plain && !SHOWN.has(plain) && !plain.startsWith('image/') ? plain : 'application/zip') : plain && !SHOWN.has(plain) ? plain : 'application/octet-stream';
  }
  if (real === 'text/html' && (guess.startsWith('text/') || guess === 'message/rfc822')) return guess === 'text/plain' && (end === 'html' || end === 'htm') ? 'text/html' : guess;
  if (real) return real;
  if (guess === 'image/svg+xml') return guess;
  if (guess.startsWith('image/') || guess === 'application/pdf') return 'application/octet-stream';
  if (guess === 'text/plain' && !looksText(bytes)) return 'application/octet-stream';
  return guess;
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
/** A name that is safe on every computer and that hides nothing: no folders, no marks that turn letters around, no dots at the front. */
export function safeName(raw: string | null | undefined, type = 'application/octet-stream', fallback = 'File'): string {
  let name = cleanLine((raw ?? '').replace(/[\u200c\u200d]/g, ''));
  name = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1);
  // Of a very long one the front counts, and the end that says what kind of file it is.
  if (name.length > 2000) name = name.slice(0, 1000) + name.slice(-20);
  name = strip(name.replace(/[<>:"|?*\u0000-\u001f]/g, '_'), '.');
  if (RESERVED.test(name)) name = `_${name}`;
  if (!name) name = fallback;
  if (!/\.[a-z0-9]{1,8}$/i.test(name) && END_OF.has(type)) name = `${name}.${END_OF.get(type)}`;
  if (Buffer.byteLength(name) > LIMITS.fileName) {
    const end = /\.[a-z0-9]{1,8}$/i.exec(name)?.[0] ?? '';
    let front = '', room = LIMITS.fileName - end.length;
    for (const letter of name.slice(0, name.length - end.length)) { room -= Buffer.byteLength(letter); if (room < 0) break; front += letter; }
    name = front.trimEnd() + end;
  }
  return name.toWellFormed();
}

/** Two files with one name get "name (2).pdf", so that saving both loses neither. */
export function namesApart(names: string[]): string[] {
  // For each name the number that comes next, so that hundreds of one name are not counted from the start each time.
  const used = new Map<string, number>();
  return names.map((name) => {
    const low = name.toLowerCase(), end = /\.[a-z0-9]{1,8}$/i.exec(name)?.[0] ?? '', front = name.slice(0, name.length - end.length);
    let out = name, count = used.get(low) ?? 1;
    while (used.has(out.toLowerCase())) out = `${front} (${++count})${end}`;
    used.set(low, count);
    if (out !== name) used.set(out.toLowerCase(), 1);
    return out;
  });
}

/** The head for a file that goes to a browser. `show` is asked for by the address; it only counts for the short list. `around` are the pages that may have it in a frame. */
export function downloadHeaders(file: { name: string; type: string; size: number }, show: boolean, around = "'self'"): Record<string, string> {
  const shown = show && SHOWN.has(file.type);
  const name = safeName(file.name, file.type);
  const ascii = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]|["\\%]/g, '_');
  return {
    'content-type': shown ? (file.type === 'text/plain' ? 'text/plain; charset=utf-8' : file.type) : 'application/octet-stream',
    'content-length': String(file.size),
    'content-disposition': `${shown ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*!]/g, (letter) => `%${letter.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    'x-content-type-options': 'nosniff',
    // A PDF is shown by the browser's own viewer, and that does not start in a sandbox.
    'content-security-policy': file.type === 'application/pdf' && shown ? `default-src 'none'; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors ${around}` : `default-src 'none'; style-src 'unsafe-inline'; sandbox; frame-ancestors ${around}`,
    'referrer-policy': 'no-referrer',
  };
}

export type FileCheck = { ok: true; name: string; type: string; size: number } | { ok: false; code: string; text: string; fix: string };
/** For a file someone adds to a draft. `already` is the size of the files that are in the draft now. */
export function checkFile(file: { name: string; type?: string; bytes: Uint8Array }, already = 0): FileCheck {
  const size = file.bytes.length, mb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024 / 1024))} MB`;
  if (size === 0) return { ok: false, code: 'file-empty', text: 'This file is empty.', fix: 'Check the file on your computer and add it again.' };
  if (size > LIMITS.file) return { ok: false, code: 'file-too-big', text: `This file is ${mb(size)}. Mail can carry ${mb(LIMITS.file)}.`, fix: 'Put it somewhere online and send a link.' };
  if (size + already > LIMITS.file) return { ok: false, code: 'files-too-big', text: `With this file the mail is ${mb(size + already)}. Mail can carry ${mb(LIMITS.file)}.`, fix: 'Take another file out, or send two mails.' };
  const type = typeOf(file.name, file.type ?? '', file.bytes);
  return { ok: true, name: safeName(file.name, type), type, size };
}

/** Width and height of a picture, read from its first bytes. Null when they cannot be found. */
export function pictureSize(bytes: Uint8Array): { width: number; height: number } | null {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
  try {
    switch (realType(b)) {
      case 'image/png': return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
      case 'image/gif': return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
      case 'image/bmp': return { width: Math.abs(b.readInt32LE(18)), height: Math.abs(b.readInt32LE(22)) };
      case 'image/webp': {
        const kind = b.toString('latin1', 12, 16);
        if (kind === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
        if (kind === 'VP8L') { const bits = b.readUInt32LE(21); return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }; }
        return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
      }
      case 'image/jpeg':
        for (let at = 2; at + 9 < b.length;) {
          if (b[at] !== 0xff) { at++; continue; }
          const mark = b[at + 1]!;
          if (mark === 0xff) { at++; continue; }
          if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { height: b.readUInt16BE(at + 5), width: b.readUInt16BE(at + 7) };
          at += mark === 1 || (mark >= 0xd0 && mark <= 0xd9) ? 2 : 2 + b.readUInt16BE(at + 2);
        }
        return null;
      default: return null;
    }
  } catch { return null; }
}
