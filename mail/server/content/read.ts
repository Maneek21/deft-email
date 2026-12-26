/**
 * Reading a mail: bytes in, the parts of the contract's `Message` out. It never throws, however broken the mail is.
 * What belongs to the mailbox (id, thread, place, unread, outgoing) is added by whoever stores it.
 */
import type { Address, Attachment, Message } from '../../shared/types.ts';
import { readAddresses } from './addresses.ts';
import { decodeBytes, isUtf16, wellFormed } from './charset.ts';
import { markSeen } from './css.ts';
import { strip, TURNED } from './ends.ts';
import { namesApart, SHOWN, safeName, typeOf } from './files.ts';
import { Headers, cleanLine, readHeaders, withoutLines } from './headers.ts';
import { Cleaner } from './html.ts';
import { readInvite, type ReadInvite } from './invite.ts';
import { LIMITS } from './limits.ts';
import { Part, readTree, walk } from './mime.ts';
import { partHtml, partText } from './quote.ts';
import { snippet, textOf, textToHtml, unflow } from './text.ts';
import { readTnef, type Tnef } from './tnef.ts';
import { El, escapeHtml, readHtml } from './tree.ts';
import { wayOut, type WayOut } from './unsubscribe.ts';
import { senderWarning } from './warning.ts';

export type ReadMail = Pick<Message, 'from' | 'to' | 'cc' | 'bcc' | 'replyTo' | 'html' | 'quoted' | 'text' | 'files' | 'invite' | 'pictures' | 'warning'> & {
  unsubscribe: Message['unsubscribe'];
  subject: string; snippet: string;
  /** What the mail says about when it was written. Null when it says nothing that can be true. */
  date: number | null;
  /** With their < >, as they came. */
  messageId: string | null; inReplyTo: string[]; references: string[];
  /** Pictures from outside: `mail-picture:1` is `outside[0]`. They never go to the page by themselves. */
  outside: string[];
  /** Sent by a machine or to a list. */
  list: boolean; automatic: boolean;
  /** The marks our own mail carries. */
  operation: string | null; draft: string | null;
  /** The whole mail as a file, when it is too long to stand whole in one that passes it on. The person sees it among the files of such a draft from the start. */
  original: Attachment | null;
  /** True when something was too long, too deep or too slow and was left out. The text says so. */
  cut: boolean;
  /** Set when the mail could not be read at all: why, in words for a person. Then `html` and `text` are empty, so that nobody takes our words for its own. */
  unread: string | null;
};
export type ReadOptions = {
  /** The addresses of the mailbox. */
  mine?: string[];
  /** The names the receiving server signs its checks with. */
  receiver?: string[];
  /** For invitations that name no place. */
  zone?: string;
  now?: number;
};

export const OPERATION_HEADER = 'x-deft-mail-operation';
export const DRAFT_HEADER = 'x-deft-mail-draft';
/** The id that the whole mail has among the files of a draft. No file in a mail has such a one. */
export const ORIGINAL = 'original';

type FileSource = { id: string; name: string | null; type: string; calendar?: 'named' | 'unnamed'; cid: string | null; location: string | null; bytes: (limit?: number) => Buffer; size: () => number };
type Piece = { html: boolean; text: string };
/** `room` is how many bytes of text may still be read. `named` are parts that can be read but look like files: they have a name and stand `inline`. */
type Found = { room: number; named: Part[]; pieces: Piece[]; files: FileSource[]; calendars: { text: string; method: string | null }[]; notes: string[]; plain: Piece[] };

const NOTE = {
  unread: 'This mail could not be read. Save the original to see what is in it.',
  long: 'A part of this mail is not shown, because it is too long or broken. Save the original to read all of it.',
  sealed: 'This mail is locked with a key (encrypted). It can only be opened with that key, in the program that has it.',
  closed: 'This mail is packed with a signature (S/MIME) in a way that cannot be opened here. The program of the sender, or Outlook, can open the file.',
  packet: 'The files of this mail came in an Outlook packet (winmail.dat) that could not be opened. Ask the sender to send them as normal files.',
};

export function readMail(raw: Uint8Array, options: ReadOptions = {}): ReadMail { return read(raw, options, 0); }

function read(raw: Uint8Array, options: ReadOptions, level: number): ReadMail {
  const until = Date.now() + LIMITS.readMs;
  const { root, cut: treeCut } = readTree(raw);
  const headers = root.headers;
  const found = collect(root);
  let cut = treeCut;

  let pieces = found.pieces;
  // A mail that holds only another mail shows that one.
  if (!pieces.length && level < 3) {
    const inner = [...walk(root)].find((part) => part.type === 'message/rfc822' || part.type === 'message/global');
    if (inner) pieces = [insideMail(inner, level + 1)];
  }

  const subject = headers.text('subject').slice(0, LIMITS.subject), files = found.files.slice(0, LIMITS.files);
  const file = finder(files);
  let cleaner = new Cleaner({ file, until });
  let html = '', quoted: string | null = null, text = '';

  const tree = treeOf(pieces, found.plain, file, until);
  if (tree) {
    cleaner = new Cleaner({ file, until }, tree.styles);
    const parted = partHtml(tree.root, subject);
    html = cleaner.clean(parted.fresh);
    quoted = parted.quoted ? cleaner.clean(parted.quoted) : null;
    text = parted.quoted ? textOf(parted.fresh) : tree.words;
    cut ||= tree.cut || cleaner.cut;
  } else {
    const parted = partText(plainOf(pieces, found.plain), subject);
    html = textToHtml(parted.fresh);
    quoted = parted.quoted === null ? null : textToHtml(parted.quoted);
    text = parted.fresh;
  }
  if (found.room <= 0 || found.files.length > files.length) cut = true;
  const notes = [...found.notes, ...(cut ? [NOTE.long] : [])];
  html += notes.map((note) => `<p><em>${escapeHtml(note)}</em></p>`).join('');

  const names = namesApart(files.map((file) => nameOf(file)));
  const attachments: Attachment[] = files.map((file, i) => ({ id: file.id, name: names[i]!, type: typeOf(names[i]!, file.type, file.bytes(4096)), size: file.size(), inline: cleaner.shown.has(file.id) }));

  const head = readHead(headers, options), invite = firstInvite(found.calendars, options);
  let original: Attachment | null = null;
  if (level === 0 && (cut || isLong(html, quoted, cleaner.outside))) { const { bytes, ...file } = whole(raw, subject, names); original = { id: ORIGINAL, ...file, size: bytes.length, inline: false }; }
  return {
    ...head, html, quoted, text: wellFormed(text), original,
    snippet: snippet(text) || snippet(notes[0] ?? '') || (invite ? snippet(invite.title) || invite.title.slice(0, LIMITS.snippet).toWellFormed() : '') || attachments.filter((file) => !file.inline).map((file) => file.name).join(', ').slice(0, LIMITS.snippet),
    files: attachments, invite: invite && plainInvite(invite), pictures: cleaner.outside.length, outside: cleaner.outside, cut, unread: null,
  };
}

/**
 * Will something of it stay behind when it is passed on? What counts there is how long it is with the addresses of its pictures in place of their numbers, and without its sheet (`readForQuote`).
 * That is only known when it is made. So a mail that comes near to it counts too: then the file is one too many, and nothing is lost.
 */
function isLong(html: string, quoted: string | null, outside: string[]): boolean {
  let length = 0;
  for (const part of [html, quoted ?? '']) {
    length += part.length;
    for (const [all, sheet, number] of part.matchAll(/<style>([^<]*)<\/style>|mail-picture:(\d+)/g)) length += (sheet === undefined ? outside[Number(number) - 1]?.length ?? 0 : 0) - all.length;
  }
  return length > 0.8 * (quoted === null ? LIMITS.quoteMost : LIMITS.quoteWhole);
}
/** The mail itself as a file: as it came, but without what was only for its sender: the Bcc line of our own copy, and our marks. */
function whole(raw: Uint8Array, subject: string, names: string[]): ReadFile {
  return { name: namesApart([...names, safeName(`${subject || 'Mail'}.eml`, 'message/rfc822')]).at(-1)!, type: 'message/rfc822', bytes: withoutLines(Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength), /^(bcc|x-deft-mail-.*)$/) };
}

type Tree = { root: El; styles: string[]; words: string; cut: boolean };
/** The text of a mail as one tree. Null when it is plain text, and also when its HTML says nothing and a plain text beside it does. */
function treeOf(pieces: Piece[], plain: Piece[], file: (address: string) => string | null, until: number): Tree | null {
  if (!pieces.some((piece) => piece.html)) return null;
  const styles: string[] = [];
  let root = new El('body'), cut = false;
  for (const piece of pieces) {
    const page = readHtml(piece.html ? piece.text : textToHtml(piece.text), until);
    cut ||= page.cut;
    if (page.styles.length) styles.push(page.styles.join(''));
    // One page stays as it is, with what was found out about its body.
    if (pieces.length === 1) root = page.root;
    else { page.root.tag = 'div'; root.add(page.root); }
  }
  // The sheets of all pieces count for all of them.
  if (pieces.length > 1 && styles.length) cut = markSeen(root, styles.join(''), until) || cut;
  const words = textOf(root);
  // A picture says something too, but not one that only tells the sender that the mail was opened.
  return words || !plain.length || new Cleaner({ file, until }).clean(root).includes('<img src=') ? { root, styles, words, cut } : null;
}
/** The plain text: of the parts themselves, or of what stood beside HTML that says nothing. */
const plainOf = (pieces: Piece[], plain: Piece[]): string => (pieces.some((piece) => piece.html) ? plain : pieces).map((piece) => piece.text).join('\n\n').trim();

type Head = Omit<ReadMail, 'original' | 'html' | 'quoted' | 'text' | 'snippet' | 'files' | 'invite' | 'pictures' | 'outside' | 'cut' | 'unread'>;
function readHead(headers: Headers, options: ReadOptions): Head {
  const named = readAddresses(headers.all('from').join(', ')), withAddress = (all: Address[]) => all.find((one) => one.email.includes('@')) ?? all[0];
  const from = withAddress(named) ?? withAddress(readAddresses(headers.get('sender'))) ?? { name: '', email: (headers.get('return-path') ?? '').replace(/[<>\s]/g, '').slice(0, 320) };
  const [to, cc, bcc, replyTo] = ['to', 'cc', 'bcc', 'reply-to'].map((name) => readAddresses(headers.all(name).join(', '))) as [Address[], Address[], Address[], Address[]];
  const out = wayOut(headers), precedence = (headers.get('precedence') ?? '').toLowerCase(), auto = (headers.get('auto-submitted') ?? 'no').toLowerCase();
  return {
    from, to, cc, bcc, replyTo, subject: headers.text('subject').slice(0, LIMITS.subject),
    unsubscribe: out && { way: out.way, to: out.to }, warning: senderWarning({ headers, from, senders: named, replyTo, to, cc }, { receiver: options.receiver }),
    date: readDate(headers, options.now ?? Date.now()), messageId: ids(headers.get('message-id'))[0] ?? null, inReplyTo: ids(headers.get('in-reply-to')), references: ids(headers.all('references').join(' ')),
    list: headers.get('list-id') !== null || headers.get('list-unsubscribe') !== null || precedence === 'list' || precedence === 'bulk', automatic: !auto.startsWith('no') || headers.get('x-autoreply') !== null || precedence === 'auto_reply'
      // A bounce or a receipt: a machine reports what became of a mail.
      || /^multipart\/report\b/i.test((headers.get('content-type') ?? '').trim()),
    operation: mark(headers.get(OPERATION_HEADER)), draft: mark(headers.get(DRAFT_HEADER)),
  };
}
/** What is kept of a mail that could not be read: what its head says, when that can be had, and one line of ours beside it. */
export function unreadable(raw: Uint8Array | null, options: ReadOptions = {}): ReadMail {
  let head: Head = { from: { name: '', email: '' }, to: [], cc: [], bcc: [], replyTo: [], subject: '', unsubscribe: null, warning: null, date: null, messageId: null, inReplyTo: [], references: [], list: false, automatic: false, operation: null, draft: null };
  if (raw) try { head = readHead(readHeaders(Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)).headers, options); } catch { /* Then the line alone. */ }
  return { ...head, html: '', quoted: null, text: '', snippet: NOTE.unread, files: [], invite: null, pictures: 0, outside: [], original: null, cut: true, unread: NOTE.unread };
}
const mark = (value: string | null): string | null => value && /^[\w.:-]{1,200}$/.test(value) ? value : null;
/** The contract's part of it. */
const plainInvite = ({ source: _, ...invite }: ReadInvite): Message['invite'] => invite;

/** The bytes of one file by its id from `files`, or of the whole mail by `ORIGINAL`. Null when this mail has no such file. */
export const readFile = (raw: Uint8Array, id: string): ReadFile | null => filesOf(raw)(id);
export type ReadFile = { name: string; type: string; bytes: Buffer };
/** The same for many files of one mail, which is opened once. */
export function filesOf(raw: Uint8Array): (id: string) => ReadFile | null {
  const { root } = readTree(raw), files = collect(root).files.slice(0, LIMITS.files), names = namesApart(files.map((file) => nameOf(file)));
  return (id) => {
    if (id === ORIGINAL) return whole(raw, root.headers.text('subject').slice(0, LIMITS.subject), names);
    const index = files.findIndex((file) => file.id === id);
    if (index === -1) return null;
    const bytes = files[index]!.bytes(), name = names[index]!;
    return { name, type: typeOf(name, files[index]!.type, bytes), bytes };
  };
}

/** The invitation with everything the answer needs. */
export function mailInvite(raw: Uint8Array, options: ReadOptions = {}): ReadInvite | null {
  return firstInvite(collect(readTree(raw).root).calendars, options);
}
/** The way out of the list, with the address or the mail that does it. */
export const mailWayOut = (raw: Uint8Array): WayOut | null => wayOut(readHeaders(Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)).headers);

function firstInvite(calendars: Found['calendars'], options: ReadOptions): ReadInvite | null {
  for (const one of calendars.slice(0, 5)) { const invite = readInvite(one.text, { method: one.method, mine: options.mine, zone: options.zone }); if (invite) return invite; }
  return null;
}

// ── Which part is what ──────────────────────────────────────────
const nothing = (room: number): Found => ({ room, named: [], pieces: [], files: [], calendars: [], notes: [], plain: [] });
function collect(root: Part): Found {
  const found = nothing(LIMITS.bodyBytes);
  visit(root, found, false);
  // Nothing else to read: then the text of the mail is in one of them. It stays among the files too.
  const only = found.named.findLast((part) => part.type === 'text/html') ?? found.named[0];
  if (only && !found.pieces.length) readable(only, found);
  // Many programs send an invitation twice: once without a name to be read, and once as a file. One of them is enough.
  const letters = (file: FileSource) => file.bytes(LIMITS.calendarBytes).toString('latin1').replace(/\s+/g, ''), named = found.files.filter((file) => file.calendar === 'named').slice(0, 5).map(letters);
  if (named.length) found.files = found.files.filter((file) => file.calendar !== 'unnamed' || !named.includes(letters(file)));
  return found;
}

function visit(part: Part, found: Found, related: boolean): void {
  const type = part.type;
  if (type.startsWith('multipart/')) {
    const kids = part.children;
    if (!kids.length) {
      if (part.depth >= LIMITS.depth) return;
      // The line between the parts never came. What is there is shown as it is.
      const text = words(part, found).trim();
      if (text) found.pieces.push({ html: /^\s*<(!doctype|html|body|div|table)/i.test(text), text });
      return;
    }
    if (type === 'multipart/alternative') { alternative(part, found, related); return; }
    if (type === 'multipart/signed') { visit(kids[0]!, found, related); for (const kid of kids.slice(1)) if (!/signature/.test(kid.type)) visit(kid, found, related); return; }
    if (type === 'multipart/encrypted') { found.notes.push(NOTE.sealed); for (const kid of kids.slice(1)) found.files.push(fileOf(kid)); return; }
    if (type === 'multipart/related') {
      const start = strip(part.params.get('start') ?? '', '<', '>');
      const first = (start && kids.find((kid) => kid.cid === start)) || kids.find((kid) => kid.type === 'text/html' || kid.type.startsWith('multipart/')) || kids[0]!;
      visit(first, found, related);
      for (const kid of kids) if (kid !== first) visit(kid, found, true);
      return;
    }
    for (const kid of kids) visit(kid, found, related);
    return;
  }
  if (type === 'application/applefile' || type === 'text/x-amp-html' || type === 'text/watch-html') return;
  const name = part.name, attached = part.disposition === 'attachment';
  if (type === 'text/calendar' || type === 'application/ics' || /\.ics$/i.test(name ?? '')) {
    if (found.calendars.length < 5) found.calendars.push({ text: part.text(LIMITS.calendarBytes), method: part.params.get('method') ?? null });
    found.files.push({ ...fileOf(part), calendar: name ? 'named' : 'unnamed' });
    return;
  }
  if (type === 'application/ms-tnef' || type === 'application/vnd.ms-tnef' || /^winmail\.dat$/i.test(name ?? '')) { outlookPacket(part, found); return; }
  if (/^application\/(x-)?pkcs7-mime$/.test(type)) { found.notes.push(/signed/i.test(part.params.get('smime-type') ?? '') ? NOTE.closed : NOTE.sealed); found.files.push(fileOf(part)); return; }
  if (/^text\/(plain|html|enriched|richtext|markdown|x-markdown)$/.test(type) && !attached && !(related && part.cid)) {
    if (!name || (!found.pieces.length && part.disposition !== 'inline')) { readable(part, found); return; }
    if (part.disposition === 'inline') found.named.push(part);
  }
  found.files.push(fileOf(part));
}

function readable(part: Part, found: Found): void {
  const { type } = part, text = words(part, found);
  if (!text.trim()) return;
  if (type === 'text/html') found.pieces.push({ html: true, text });
  else if (type === 'text/enriched' || type === 'text/richtext') found.pieces.push({ html: false, text: text.replace(/<param>[^<]*<\/param>/gi, '').replace(/<[^<>]{1,60}>/g, '') });
  else found.pieces.push({ html: false, text: /^flowed$/i.test(part.params.get('format') ?? '') ? unflow(text, /^yes$/i.test(part.params.get('delsp') ?? '')) : text });
}

function words(part: Part, found: Found): string {
  if (found.room <= 0) return '';
  const bytes = part.bytes(found.room);
  found.room -= bytes.length;
  return tidy(decodeBytes(bytes, part.charset ?? (part.type === 'text/html' ? charsetInside(bytes) : null)));
}
/** One kind of line end, and no signs that are none or that turn the others around. */
const tidy = (text: string): string => wellFormed(text.replace(/\r\n?/g, '\n').replace(TURNED, '').replace(/[\0-\x08\x0b\x0e-\x1f\x7f]/g, ''));
/** HTML can name its own character set. It counts when the mail names none. Whoever could read this name in single bytes knows that UTF-16 is not true: browsers take UTF-8 then. */
function charsetInside(bytes: Buffer): string | null {
  const name = /<meta[^>]{0,200}charset\s*=\s*["']?([\w-]{2,40})/i.exec(bytes.toString('latin1', 0, 2048))?.[1];
  return name === undefined ? null : isUtf16(name) ? 'utf-8' : name;
}

/** Several forms of the same words. The last one is the best; the plain one is kept for when the best says nothing. */
function alternative(part: Part, found: Found, related: boolean): void {
  const forms = part.children.map((kid) => { const one = nothing(found.room); visit(kid, one, related); return one; });
  const html = forms.findLast((one) => one.pieces.some((piece) => piece.html)), plain = forms.find((one) => one.pieces.length && one.pieces.every((piece) => !piece.html));
  const best = html ?? forms.findLast((one) => one.pieces.length);
  if (best) { found.pieces.push(...best.pieces); found.room = best.room; }
  if (plain && plain !== best) found.plain.push(...plain.pieces);
  for (const one of forms) { found.files = found.files.concat(one.files); found.calendars.push(...one.calendars); found.notes.push(...one.notes); found.plain.push(...one.plain); found.named.push(...one.named); }
}

function outlookPacket(part: Part, found: Found): void {
  const bytes = part.bytes();
  let packet: Tnef | null = null;
  try { packet = readTnef(bytes); } catch { /* Named honestly below. */ }
  if (!packet) { found.files.push(fileOf(part)); found.notes.push(NOTE.packet); return; }
  if (!found.pieces.length) {
    const html = Boolean(packet.html?.trim()), said = html ? packet.html! : packet.text ?? '';
    if (said.trim() && found.room > 0) found.pieces.push({ html, text: tidy(said.slice(0, found.room)) });
    found.room -= said.length;
  }
  packet.files.forEach((file, i) => found.files.push({
    id: `${idOf(part)}-${i + 1}`, name: cleanLine(file.name) || null, type: file.type || 'application/octet-stream', cid: file.cid, location: null,
    bytes: (limit = Infinity) => file.bytes.subarray(0, Math.min(limit, file.bytes.length)), size: () => file.bytes.length,
  }));
}

const idOf = (part: Part): string => `p${part.path.replaceAll('.', '-')}`;
function fileOf(part: Part): FileSource {
  let name = part.name;
  if (!name && (part.type === 'message/rfc822' || part.type === 'message/global')) name = `${readHeaders(part.bytes(LIMITS.headerBytes)).headers.text('subject').slice(0, 120) || 'Mail'}.eml`;
  if (!name && part.type === 'message/delivery-status') name = 'Delivery details.txt';
  if (!name && (part.type === 'text/calendar' || part.type === 'application/ics')) name = 'invite.ics';
  return { id: idOf(part), name, type: part.type, cid: part.cid, location: part.location, bytes: (limit) => part.bytes(limit), size: () => part.bytes().length };
}
function nameOf(file: FileSource): string {
  const type = typeOf(file.name ?? '', file.type, file.bytes(4096));
  return safeName(file.name, type, type.startsWith('image/') ? 'Picture' : type === 'text/calendar' ? 'Invitation' : 'File');
}

/** From `cid:...`, or from the address a part was saved under, to the id of a file that a page may show as a picture. */
function finder(files: FileSource[]): (address: string) => string | null {
  const byCid = new Map<string, FileSource>(), byPlace = new Map<string, FileSource>(), fine = new Map<FileSource, boolean>();
  for (const file of files) { if (file.cid && !byCid.has(file.cid.toLowerCase())) byCid.set(file.cid.toLowerCase(), file); if (file.location) byPlace.set(file.location, file); }
  if (!byCid.size && !byPlace.size) return () => null;
  return (address) => {
    let file: FileSource | undefined;
    if (/^cid:/i.test(address)) {
      const id = address.slice(4).trim().replace(/^<|>$/g, '').toLowerCase();
      file = byCid.get(id);
      if (!file && id.includes('%')) try { file = byCid.get(decodeURIComponent(id)); } catch { /* Not a coded one. */ }
    } else file = byPlace.get(address);
    if (!file) return null;
    let is = fine.get(file);
    if (is === undefined) { const type = typeOf(file.name ?? '', file.type, file.bytes(4096)); is = type.startsWith('image/') && SHOWN.has(type); fine.set(file, is); }
    return is ? file.id : null;
  };
}

function insideMail(part: Part, level: number): Piece {
  const inner = read(part.bytes(LIMITS.bodyBytes * 2), {}, level);
  const who = [inner.from.name, inner.from.email && `<${inner.from.email}>`].filter(Boolean).join(' ');
  return { html: false, text: `From: ${who}\nSubject: ${inner.subject}\n\n${inner.text}` };
}

// ── Small readings of the head ──────────────────────────────────
/** Message ids with their < >. One without them gets them; words that are no id are left out. */
export function ids(raw: string | null): string[] {
  if (!raw) return [];
  const out = [...raw.matchAll(/<([^<>]{1,900})>/g)].map((found) => `<${found[1]!.replace(/\s+/g, '')}>`);
  if (!out.length) { const bare = raw.trim().split(/\s+/)[0]!; if (/^[^\s<>]+@[^\s<>]+$/.test(bare)) out.push(`<${bare}>`); }
  return [...new Set(out.filter((id) => id.length > 2 && id.length <= 900))].slice(0, 5000);
}

export function readDate(headers: Headers, now: number): number | null {
  const said = parseDate(headers.get('date'));
  const arrived = () => parseDate(headers.all('received')[0]?.split(';').at(-1) ?? null);
  // A clock that is wrong by more than a day into the future would keep the mail at the top for ever.
  if (said !== null && said <= now + 86_400_000) return said;
  const other = arrived();
  return other !== null && other <= now + 86_400_000 ? other : null;
}
const ZONES = new Map(Object.entries({ ist: '+0530', cet: '+0100', cest: '+0200', bst: '+0100', wet: '+0000', west: '+0100', eet: '+0200', eest: '+0300', msk: '+0300', jst: '+0900', kst: '+0900', sgt: '+0800', aest: '+1000', aedt: '+1100', nzst: '+1200', nzdt: '+1300', sast: '+0200', brt: '-0300', ut: '+0000', z: '+0000', est: '-0500', edt: '-0400', cst: '-0600', cdt: '-0500', mst: '-0700', mdt: '-0600', pst: '-0800', pdt: '-0700' }));
export function parseDate(raw: string | null): number | null {
  if (!raw) return null;
  const text = raw.slice(0, 200).replace(/\([^()]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const found = /(\d{1,2})[\s-]+([a-z]{3})[a-z]*\.?[\s-]+(\d{4}|\d{2})[\s,]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\.\d+)?\s*(am|pm)?\s*([+-]\s?\d{1,2}:?\d{2}|[a-z]{1,5})?/i.exec(text);
  let at = NaN;
  if (found) {
    const month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(found[2]!.toLowerCase());
    let year = Number(found[3]), hour = Number(found[4]);
    if (year < 100) year += year < 70 ? 2000 : 1900;
    if (found[7]) hour = (hour % 12) + (/pm/i.test(found[7]) ? 12 : 0);
    const named = (found[8] ?? '').replace(/[\s:]/g, '').toLowerCase();
    const zone = /^[+-]\d{3,4}$/.test(named) ? named : ZONES.get(named) ?? '+0000';
    const digits = zone.slice(1).padStart(4, '0'), offset = (zone[0] === '-' ? -1 : 1) * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2)));
    if (month >= 0 && hour < 25) at = Date.UTC(year, month, Number(found[1]), hour, Number(found[5]), Number(found[6] ?? 0)) - (Math.abs(offset) > 14 * 60 ? 0 : offset) * 60_000;
  } else at = Date.parse(text);
  return Number.isFinite(at) && at >= 0 && at < 4e12 ? at : null;
}

// ── For answering and passing on ────────────────────────────────
export type QuoteSource = Pick<ReadMail, 'from' | 'to' | 'cc' | 'subject' | 'date' | 'messageId' | 'inReplyTo' | 'references' | 'text' | 'outside'> & {
  /** Everything it said, with the older mail in it, ready to be sent on: outside pictures keep their address, its own are `mail-file:<id>`. */
  html: string; fileIds: string[];
  /** Its own pictures that stand in `html`. */
  shown: string[];
  /** True when not everything it said is in here, because it is too long. Then `original` was set in `readMail`. */
  short: boolean;
};
export function readForQuote(raw: Uint8Array): QuoteSource {
  const mail = readMail(raw), found = collect(readTree(raw).root), files = found.files.slice(0, LIMITS.files), file = finder(files);
  const make = (whole: boolean): Pick<QuoteSource, 'html' | 'text' | 'shown'> => {
    const until = Date.now() + LIMITS.readMs, tree = treeOf(found.pieces, found.plain, file, until);
    if (!tree) { const text = whole ? plainOf(found.pieces, found.plain) || mail.text : mail.text; return { html: textToHtml(text), text, shown: [] }; }
    // The sheet of the old mail would reach the words of the new one. It stays behind, and so does what nobody saw.
    withoutHidden(tree.root);
    const root = whole ? tree.root : partHtml(tree.root, mail.subject).fresh;
    const cleaner = new Cleaner({ file, sending: true, until }), html = cleaner.clean(root);
    return { html, text: textOf(root), shown: [...cleaner.shown] };
  };
  let old = make(true), short = mail.cut;
  // A thread that quotes itself again and again grows without end. Then only the newest words go along.
  if (mail.quoted !== null && old.html.length > LIMITS.quoteWhole) { old = make(false); short = true; }
  if (old.html.length > LIMITS.quoteMost) { short = true; const text = `${mail.text.slice(0, 100_000).toWellFormed()}…`; old = { html: textToHtml(text), text, shown: [] }; }
  return { from: mail.from, to: mail.to, cc: mail.cc, subject: mail.subject, date: mail.date, messageId: mail.messageId, inReplyTo: mail.inReplyTo, references: mail.references, outside: mail.outside, fileIds: files.map((file) => file.id), short, ...old };
}
/** Takes out what nobody sees. What is only seen because the sheet says so says it itself from here on. */
function withoutHidden(el: El): void {
  el.kids = el.gone ? [] : el.kids.filter((kid) => typeof kid === 'string' || (!kid.gone && !(kid.tag === 'img' && kid.blind)));
  if (el.quiet) el.kids = el.kids.map((kid) => typeof kid !== 'string' ? kid : /\s/.test(kid) ? ' ' : '');
  if (el.shows) el.attrs.style = `${el.attrs.style ?? ''};${el.shows}`;
  for (const kid of el.kids) if (typeof kid !== 'string') withoutHidden(kid);
}
/** The files a mail takes along when it is passed on, and the mail itself when it is too long for the text. The person sees them in the draft and can take one out. */
export const filesToPassOn = ({ files, original }: { files: Attachment[]; original?: Attachment | null | undefined }): Attachment[] => [...files.filter((file) => !file.inline), ...(original ? [original] : [])];
export const originalFiles = (raw: Uint8Array): Attachment[] => filesToPassOn(readMail(raw));
