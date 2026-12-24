/** The tree of a mail: which parts it has, where they start and end, and what is in them. Nothing is decoded before someone asks. */
import { decodeBytes } from './charset.ts';
import { strip } from './ends.ts';
import { Headers, base64, cleanLine, decodeWords, readHeaders, readValue } from './headers.ts';
import { LIMITS } from './limits.ts';

export class Part {
  readonly headers: Headers;
  readonly type: string; readonly params: Map<string, string>;
  readonly disposition: string; readonly encoding: string;
  /** The place in the tree, "1.2". It is the same each time the same bytes are read. */
  readonly path: string;
  readonly body: Buffer;
  readonly children: Part[] = [];
  readonly depth: number;
  private readonly named: string | null;

  constructor(headers: Headers, body: Buffer, path: string, depth: number, fallback: string) {
    this.headers = headers; this.body = body; this.path = path; this.depth = depth;
    const type = readValue(headers.get('content-type'));
    this.type = /^[\w.+-]+\/[\w.+-]+$/.test(type.value) ? type.value : type.value === 'text' ? 'text/plain' : type.value === 'html' ? 'text/html' : fallback;
    this.params = type.params;
    const place = readValue(headers.get('content-disposition'));
    this.disposition = place.value;
    this.encoding = (headers.get('content-transfer-encoding') ?? '').replace(/\([^()]*\)/g, '').replace(/["';\s]/g, '').toLowerCase();
    this.named = place.params.get('filename') ?? type.params.get('name') ?? null;
  }
  get charset(): string | null { return this.params.get('charset') ?? null; }
  /** The name of the file as it was written, still without any care for safety. Null when there is none. */
  get name(): string | null { return this.named === null ? null : cleanLine(decodeWords(this.named)) || null; }
  get cid(): string | null { return strip(this.headers.get('content-id') ?? '', '<', '>') || null; }
  get location(): string | null { return this.headers.get('content-location')?.replace(/\s+/g, '') || null; }

  /** The bytes as they were before the mail was packed. `limit` stops early for long texts. */
  bytes(limit = Infinity): Buffer { return decodeTransfer(this.body, this.encoding, limit); }
  text(limit: number): string { return decodeBytes(this.bytes(limit), this.charset); }
}

export function decodeTransfer(body: Buffer, encoding: string, limit = Infinity): Buffer {
  if (encoding === 'base64') {
    const piece = limit === Infinity || body.length <= limit * 1.4 + 100 ? body : body.subarray(0, Math.ceil(limit * 1.4) + 100);
    return cut(base64(piece.toString('latin1')), limit);
  }
  if (encoding === 'quoted-printable') return quotedPrintable(body, limit);
  if (encoding === 'x-uuencode' || encoding === 'uuencode' || encoding === 'x-uue') return uudecode(body, limit);
  return cut(body, limit);
}
const cut = (bytes: Buffer, limit: number): Buffer => bytes.length > limit ? bytes.subarray(0, limit) : bytes;

function hex(byte: number | undefined): number {
  if (byte === undefined) return -1;
  if (byte >= 48 && byte <= 57) return byte - 48;
  if (byte >= 65 && byte <= 70) return byte - 55;
  return byte >= 97 && byte <= 102 ? byte - 87 : -1;
}

function quotedPrintable(body: Buffer, limit: number): Buffer {
  const out = Buffer.allocUnsafe(Math.min(body.length, limit === Infinity ? body.length : limit + 4));
  let to = 0, at = 0;
  while (at < body.length && to < limit) {
    const next = body.indexOf(61, at);
    const end = next === -1 ? body.length : next;
    const room = Math.min(end, at + out.length - to);
    to += body.copy(out, to, at, room);
    if (next === -1 || room < end || to >= out.length) break;
    const a = hex(body[next + 1]), b = hex(body[next + 2]);
    if (a >= 0 && b >= 0) { out[to++] = a * 16 + b; at = next + 3; continue; }
    // "=" at the end of a line, with spaces behind it that some servers add.
    let line = next + 1;
    while (body[line] === 32 || body[line] === 9) line++;
    if (line >= body.length) break;
    if (body[line] === 13 && body[line + 1] === 10) at = line + 2;
    else if (body[line] === 10 || body[line] === 13) at = line + 1;
    else { out[to++] = 61; at = next + 1; }
  }
  return out.subarray(0, Math.min(to, limit));
}

/** Each line says in its first letter how many bytes it holds. */
function uudecode(body: Buffer, limit: number): Buffer {
  const out = Buffer.allocUnsafe(Math.min(body.length, limit) + 64);
  let to = 0;
  for (let at = 0, next = 0; at < body.length && to < limit; at = next) {
    let end = body.indexOf(10, at);
    if (end === -1) end = body.length;
    next = end + 1;
    if (body[end - 1] === 13 && end > at) end--;
    const first = body.subarray(at, Math.min(end, at + 10)).toString('latin1');
    if (end === at || /^(begin \d{3} |end\s*$|`?\s*$)/.test(first)) continue;
    const stop = to + ((body[at]! - 32) & 63), six = (i: number) => ((i < end ? body[i]! : 32) - 32) & 63;
    for (let i = at + 1; i < end && to < stop; i += 4) {
      const [a, b, c, d] = [six(i), six(i + 1), six(i + 2), six(i + 3)];
      if (to < stop) out[to++] = (a << 2) | (b >> 4);
      if (to < stop) out[to++] = ((b & 15) << 4) | (c >> 2);
      if (to < stop) out[to++] = ((c & 3) << 6) | d;
    }
  }
  return out.subarray(0, Math.min(to, limit));
}

export type Tree = { root: Part; /** True when a limit stopped the reading, and parts may be missing. */ cut: boolean };

export function readTree(raw: Uint8Array): Tree {
  const bytes = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  const state = { count: 0, cut: false };
  return { root: readPart(bytes, 0, bytes.length, '1', 0, 'text/plain', state), cut: state.cut };
}

function readPart(bytes: Buffer, from: number, to: number, path: string, depth: number, fallback: string, state: { count: number; cut: boolean }): Part {
  state.count++;
  const { headers, body } = readHeaders(bytes, from, to, depth === 0);
  const part = new Part(headers, bytes.subarray(body, to), path, depth, fallback);
  if (!part.type.startsWith('multipart/')) return part;
  if (depth >= LIMITS.depth) { state.cut = true; return part; }
  const boundary = part.params.get('boundary');
  if (!boundary) return part;
  const inner = part.type === 'multipart/digest' ? 'message/rfc822' : 'text/plain';
  let n = 0;
  for (const [start, end] of between(bytes, body, to, boundary)) {
    if (state.count >= LIMITS.parts) { state.cut = true; break; }
    part.children.push(readPart(bytes, start, end, `${path}.${++n}`, depth + 1, inner, state));
  }
  return part;
}

/** The stretches between the lines that start with `--boundary`. A last line that is missing ends with the mail. */
function* between(bytes: Buffer, from: number, to: number, boundary: string): Generator<[number, number]> {
  const mark = Buffer.from(`--${boundary}`, 'utf8');
  const all = bytes.subarray(0, to);
  let start = -1, at = from;
  for (;;) {
    const found = all.indexOf(mark, at);
    if (found === -1) break;
    const after = found + mark.length;
    at = after;
    if (found > from && bytes[found - 1] !== 10 && bytes[found - 1] !== 13) continue;
    const last = bytes[after] === 45 && bytes[after + 1] === 45;
    let line = last ? after + 2 : after;
    while (line < to && (bytes[line] === 32 || bytes[line] === 9)) line++;
    // Another boundary that only begins with the same letters is not ours.
    if (line < to && bytes[line] !== 10 && bytes[line] !== 13 && !last) continue;
    if (start !== -1) {
      let end = found;
      if (end > start && bytes[end - 1] === 10) end--;
      if (end > start && bytes[end - 1] === 13) end--;
      yield [start, end];
    }
    if (last) return;
    if (bytes[line] === 13) line++;
    if (bytes[line] === 10) line++;
    start = Math.min(line, to); at = Math.max(at, start - 1);
  }
  if (start !== -1 && start < to) yield [start, to];
}

/** Every part, the outer ones first. */
export function* walk(part: Part): Generator<Part> { yield part; for (const child of part.children) yield* walk(child); }
