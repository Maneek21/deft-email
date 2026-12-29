/** Building a mail: from a draft to the bytes that go out. */
import MailComposer, { type MailComposerAttachment } from 'nodemailer/lib/mail-composer';
import { picturesIn } from '../../shared/pictures.ts';
import type { Address, DraftBody } from '../../shared/types.ts';
import { domainOf, emailKey, hostName, looksLikeEmail } from './addresses.ts';
import { markSeen } from './css.ts';
import { safeName, typeOf } from './files.ts';
import { cleanLine } from './headers.ts';
import { Cleaner, isHtml, QUOTE_CLASS, SIGNATURE_CLASS } from './html.ts';
import { LIMITS } from './limits.ts';
import { filesOf, ORIGINAL, readForQuote, type QuoteSource } from './read.ts';
import { tidySubject } from './subject.ts';
import { textOf, textToHtml } from './text.ts';
import { El, escapeHtml, readHtml } from './tree.ts';

export type FileBytes = { id: string; name: string; type: string; bytes: Uint8Array };
export type MailToBuild = {
  draft: Pick<DraftBody, 'mode' | 'to' | 'cc' | 'bcc' | 'subject' | 'html' | 'files' | 'signature'> & { /** Its words, when it was written as plain text (`plainDraft`). */ text?: string; /** False: an answer goes without the mail it answers. */ quote?: boolean };
  /** The address the person chose, with its name. */
  from: Address;
  /** From `messageIdFor`. It stays the same for as long as this is the same send. */
  messageId: string; operation: string; draftId: string; date: number;
  /** The files that were added to the draft. A file of the answered mail, and that mail itself (`ORIGINAL`), is found in `answers`. Only what stands in `draft.files` goes along, and the pictures that stand in the text. */
  files?: FileBytes[];
  /** The signature of the mailbox, HTML or plain text. Used when the draft wants one and has none in it. */
  signature?: string;
  /** The mail that is answered or passed on, as it came. */
  answers?: Uint8Array | null;
  /** The person's time zone, for "On 3 March 2026 at 10:15". */
  zone?: string;
  /** The answer to an invitation, from `inviteAnswer`. */
  calendar?: string;
};
export type BuiltMail = {
  /** What goes over the line. No trace of the Bcc people. */
  wire: Buffer;
  /** The same bytes with the Bcc line in front, for our own Sent. */
  copy: Buffer;
  /** Everyone it goes to, each once: the envelope. `people` says where each one stands. */
  to: string[]; people: { email: string; name: string; field: 'to' | 'cc' | 'bcc' }[];
  messageId: string;
  /** True when a name before the @ is not in plain letters. The mail server must know SMTPUTF8 for that. */
  utf8: boolean;
  /** What the person wrote, plain, with the signature and without the older mail. */
  words: string;
};
/** The mail cannot be made. `text` and `fix` are for the person. */
export class CannotBuild extends Error {
  readonly code: string; readonly text: string; readonly fix: string;
  constructor(code: string, text: string, fix: string) { super(text); this.code = code; this.text = text; this.fix = fix; }
}

/** Our own Message-ID. The operation is in it, so the mail can be found in Sent. */
export const messageIdFor = (operation: string, from: string): string => `<${operation.replace(/[^\w.-]/g, '')}@${/^[a-z0-9.-]+$/.test(domainOf(from)) ? domainOf(from) : 'mail.invalid'}>`;

/** The start of the thread and its newest mails. A long thread stays one thread, and the line stays short enough for every server. */
export function referencesFor(answered: { messageId: string | null; references: string[]; inReplyTo: string[] }): string[] {
  const before = answered.references.length ? answered.references : answered.inReplyTo.slice(0, 1);
  const chain = [...new Set([...before.filter((id) => id !== answered.messageId), ...(answered.messageId ? [answered.messageId] : [])])].filter((id) => /^<[!-;=?-~]{3,}>$/.test(id));
  const [first, ...rest] = chain;
  if (!first) return [];
  let room = LIMITS.referencesBytes - first.length;
  const kept: string[] = [];
  for (const id of rest.reverse()) { room -= id.length + 1; if (room < 0 && kept.length) break; kept.unshift(id); }
  return [first, ...kept];
}

export async function buildMail(mail: MailToBuild): Promise<BuiltMail> {
  const { draft } = mail, people = { to: checked(draft.to), cc: checked(draft.cc), bcc: checked(draft.bcc) };
  const from = checked([mail.from])[0]!;
  const all = everyone(people), to = all.map((one) => one.email);
  if (!to.length) throw new CannotBuild('no-people', 'This mail has nobody to go to.', 'Add an address.');

  const answered = mail.answers && draft.mode !== 'new' ? readForQuote(mail.answers) : null;
  const added = new Map((mail.files ?? []).map((file) => [file.id, file]));
  let inOld: ReturnType<typeof filesOf> | null = null;
  const fileOf = (id: string): FileBytes | null => {
    const own = added.get(id);
    if (own) return own;
    if (mail.answers) inOld ??= filesOf(mail.answers);
    const old = inOld?.(id);
    return old ? { id, ...old } : null;
  };

  // The words, the signature, the older mail: one tree each, cleaned like any other HTML. What we send never holds more than what we would show.
  const page = readWhole(draft.html);
  const known = new Set([...draft.files.map((file) => file.id), ...added.keys(), ...(answered?.fileIds ?? [])]);
  const cleaner = new Cleaner({ sending: true, outside: answered?.outside, file: (address) => {
    const id = /^mail-file:([\w.-]+)$/.exec(address)?.[1];
    if (id && !known.has(id)) throw gone('A picture in the text');
    return id ?? null;
  } });
  let html = cleaner.clean(page), text = draft.text ?? textOf(page, { links: true });
  if (draft.signature && mail.signature?.trim() && !hasClass(page, SIGNATURE_CLASS)) {
    const plain = isHtml(mail.signature) ? null : mail.signature.trim(), own = readWhole(plain === null ? mail.signature : textToHtml(plain));
    html += `<br><div class="${SIGNATURE_CLASS}">${cleaner.clean(own)}</div>`;
    text += `\n\n-- \n${plain ?? textOf(own, { links: true })}`;
  }
  const words = text;
  // Only pictures that stand in an address go along. A name of a file among the words is only words.
  const inText = new Set(cleaner.shown), seen = picturesIn(html);
  if (answered && (draft.quote !== false || draft.mode === 'forward') && !hasClass(page, QUOTE_CLASS)) {
    // The whole mail goes along only when the person has it among the files.
    const quote = quoteBlock(answered, draft.mode === 'forward' ? 'forward' : 'reply', mail.zone ?? 'UTC', draft.files.find((one) => one.id === ORIGINAL)?.name);
    html += `<br>${quote.html}`; text += `\n\n${quote.text}`;
    for (const id of answered.shown) { inText.add(id); seen.add(id); }
  }

  // A picture in the text travels as a part with a name, and the text points to that name.
  const attachments: MailComposerAttachment[] = [];
  html = pointTo(html, (id) => `cid:${cidOf(id, mail)}`);
  for (const id of inText) {
    const file = fileOf(id);
    if (!file) throw gone(`The picture ${draft.files.find((one) => one.id === id)?.name ?? ''}`.trim());
    attachments.push({ ...asPart(file), cid: cidOf(id, mail), contentDisposition: 'inline' });
  }
  for (const one of draft.files) {
    if (seen.has(one.id)) continue;
    const file = fileOf(one.id);
    if (!file) throw gone(`The file ${one.name}`);
    attachments.push(asPart({ ...file, name: one.name || file.name }));
  }

  // A forwarded mail names the one it passes on too. Most programs leave that out, but our own threads are made from these lines, and it belongs to its thread.
  const references = answered ? referencesFor(answered) : [];
  const composer = new MailComposer({
    from: asPerson(from), to: people.to.map(asPerson), cc: people.cc.map(asPerson), date: new Date(mail.date), messageId: mail.messageId,
    ...(answered?.messageId && references.includes(answered.messageId) ? { inReplyTo: answered.messageId } : {}), ...(references.length ? { references } : {}),
    headers: [
      { key: 'Subject', value: { prepared: true, value: subjectLine(tidySubject(cleanLine(draft.subject)).slice(0, LIMITS.subject).toWellFormed()) } },
      { key: 'X-Deft-Mail-Operation', value: headerWord(mail.operation) }, { key: 'X-Deft-Mail-Draft', value: headerWord(mail.draftId) },
    ],
    text: text || ' ', html: `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>${html}</body></html>`,
    ...(mail.calendar ? { icalEvent: { method: 'REPLY', content: mail.calendar, filename: 'answer.ics' } } : {}),
    attachments, disableFileAccess: true, disableUrlAccess: true, newline: 'windows',
  });
  const wire = await composer.compile().build();
  if (wire.length > LIMITS.mail) throw new CannotBuild('mail-too-big', `This mail is ${Math.ceil(wire.length / 1024 / 1024)} MB. Most mail servers take ${Math.floor(LIMITS.mail / 1024 / 1024)} MB.`, 'Take a file out, or put it online and send a link.');
  const copy = people.bcc.length ? Buffer.concat([await bccLine(people.bcc), wire]) : wire;
  return { wire, copy, to, people: all, messageId: mail.messageId, utf8: needsUtf8([from.email, ...to]), words };
}

/** True when one of these addresses can only go to a server that knows SMTPUTF8. */
export const needsUtf8 = (emails: string[]): boolean => emails.some((email) => /[^\x00-\x7f]/.test(email));

/** A draft for a mail we write ourselves: to leave a list, or to answer an invitation. */
export const plainDraft = (to: Address, subject: string, text: string): MailToBuild['draft'] => ({ mode: 'new', to: [to], cc: [], bcc: [], subject, html: textToHtml(text), text, files: [], signature: false });

const gone = (what: string) => new CannotBuild('file-gone', `${what} is no longer here.`, 'Take it out of the mail and add it again.');
/** What a person wrote is read whole or not at all. No sheet goes out, so none hides or shows anything in it. */
function readWhole(html: string): El {
  const { root, cut } = readHtml(html);
  markSeen(root);
  if (cut) throw new CannotBuild('too-long', 'This mail is too long to be sent as it is.', 'Put a part of it into a file and add that, or send two mails.');
  return root;
}
/** Where the cleaner wrote a file of the mail into an address, and only there, the address becomes another one. */
const pointTo = (html: string, address: (id: string) => string): string => html.replace(/ src="mail-file:([\w.-]+)"| style="[^"]*"/g, (all, id?: string) => id ? ` src="${address(id)}"` : all.replace(/url\(mail-file:([\w.-]+)/g, (_all, one: string) => `url(${address(one)}`));

function checked(people: Address[]): Address[] {
  return people.map((one) => {
    const email = one.email.trim().replace(/^mailto:/i, '');
    if (!looksLikeEmail(email)) throw new CannotBuild('bad-address', `${cleanLine(one.email).slice(0, 100) || 'An empty line'} is no mail address.`, 'Check it and write it again.');
    return { name: cleanLine(one.name), email: wireEmail(email) };
  });
}
/** With plain letters before the @ the host is written the way every server knows. */
function wireEmail(email: string): string {
  const at = email.lastIndexOf('@'), local = email.slice(0, at);
  return /^[\x21-\x7e]+$/.test(local) ? `${local}@${hostName(email.slice(at + 1))}` : `${local}@${email.slice(at + 1).toLowerCase()}`;
}
function everyone(people: Record<'to' | 'cc' | 'bcc', Address[]>): BuiltMail['people'] {
  const seen = new Map<string, BuiltMail['people'][number]>();
  for (const field of ['to', 'cc', 'bcc'] as const) for (const one of people[field]) if (!seen.has(emailKey(one.email))) seen.set(emailKey(one.email), { ...one, field });
  return [...seen.values()];
}
const asPerson = (one: Address) => ({ name: one.name, address: one.email });
/** Plain letters as they are, in short lines. Everything else in coded pieces that never cut a letter in half. */
function subjectLine(subject: string): string {
  const words = subject.split(' ');
  if (/^[\x20-\x7e]*$/.test(subject) && !subject.includes('=?') && words.every((word) => word.length < 70)) {
    let line = 'Subject:'.length, out = '';
    for (const word of words) { if (line + word.length > 74 && out) { out += '\r\n '; line = 1; } else if (out) { out += ' '; line++; } out += word; line += word.length; }
    return out;
  }
  const pieces: string[] = [];
  let piece = '';
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(subject)) {
    if (Buffer.byteLength(piece + segment) > 42 && piece) { pieces.push(piece); piece = ''; }
    // One sign can be a family of many signs. Longer than a piece may be, it is cut between its parts.
    if (Buffer.byteLength(segment) > 42) for (const part of segment) { if (Buffer.byteLength(piece + part) > 42) { pieces.push(piece); piece = ''; } piece += part; }
    else piece += segment;
  }
  return [...pieces, piece].map((one) => `=?utf-8?B?${Buffer.from(one).toString('base64')}?=`).join('\r\n ');
}
const headerWord = (text: string): string => text.replace(/[^\w.:-]/g, '').slice(0, 200);
const cidOf = (id: string, mail: MailToBuild): string => `${id.replace(/[^\w.-]/g, '')}.${mail.messageId.replace(/[<>]/g, '')}`;
const hasClass = (node: El, name: string): boolean => node.classes().includes(name) || node.kids.some((kid) => typeof kid !== 'string' && hasClass(kid, name));

function asPart(file: FileBytes): MailComposerAttachment {
  const content = Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength);
  let type = typeOf(file.name, file.type, content);
  // A mail inside a mail may not be packed. When its lines are not safe as they are, it goes as a plain file, and no letter of it changes.
  const whole = type === 'message/rfc822' && /^[\x01-\x7f]*$/.test(content.toString('latin1')) && !/(?:^|[^\r])\n|\r(?:[^\n]|$)|(?:^|[\r\n])[^\r\n]{999}/.test(content.toString('latin1'));
  if (type.startsWith('message/') && !whole) type = 'application/octet-stream';
  if (type.startsWith('multipart/')) type = 'application/octet-stream';
  return { filename: safeName(file.name, type), content, contentType: type, contentDisposition: 'attachment', ...(whole ? { contentTransferEncoding: '7bit' } : {}) };
}

/** Written by the same hand as the rest of the head, then lifted out. */
async function bccLine(people: Address[]): Promise<Buffer> {
  const node = new MailComposer({ bcc: people.map(asPerson), text: ' ', messageId: '<a@b>' }).compile();
  node.keepBcc = true;
  // A long address stands on a line of its own, right behind an empty `Bcc:`.
  return Buffer.from(/^Bcc:[^]*?\r\n(?![ \t])/m.exec((await node.build()).toString('utf8'))?.[0] ?? '', 'utf8');
}

// ── The older mail under an answer ──────────────────────────────
/** What stands under an answer or in a forwarded mail. The page can show the same before it is sent. */
export function quoteBlock(old: QuoteSource, how: 'reply' | 'forward', zone: string, /** The name of the file that has all of it. */ whole = ''): { html: string; text: string } {
  const who = (one: Address) => one.name ? `${one.name} <${one.email}>` : one.email;
  const when = old.date === null ? null : dateWords(old.date, zone), rest = old.short && !(whole && how === 'forward') ? '[The rest of this mail is left out, because it is too long.]' : '';
  if (how === 'reply') {
    const intro = `${when ? `On ${when}, ` : ''}${who(old.from) || 'someone'} wrote:`;
    return {
      html: `<div class="${QUOTE_CLASS}"><div>${escapeHtml(intro)}</div><blockquote style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${old.html}${rest && `<div>${rest}</div>`}</blockquote></div>`,
      text: `${intro}\n${old.text.split('\n').map((line) => line.startsWith('>') ? `>${line}` : `> ${line}`.trimEnd()).join('\n')}${rest && `\n> ${rest}`}`,
    };
  }
  const note = old.short && whole ? `This mail is too long to stand here whole. All of it is in the file “${whole}”.` : '';
  const people = (list: Address[]) => list.slice(0, 100).map(who).join(', ') + (list.length > 100 ? ` and ${list.length - 100} more` : '');
  const head = [['From', who(old.from)], ['Date', when ?? ''], ['Subject', old.subject], ['To', people(old.to)], ['Cc', people(old.cc)]].filter(([, value]) => value);
  return {
    html: `<div class="${QUOTE_CLASS}"><div>---------- Forwarded message ---------<br>${head.map(([name, value]) => `${name}: ${escapeHtml(value!)}`).join('<br>')}</div><br>${note && `<div>${escapeHtml(note)}</div><br>`}${old.html}${rest && `<div>${rest}</div>`}</div>`,
    text: `---------- Forwarded message ---------\n${head.map(([name, value]) => `${name}: ${value}`).join('\n')}\n\n${note && `${note}\n\n`}${old.text}${rest && `\n${rest}`}`,
  };
}
function dateWords(at: number, zone: string): string {
  const say = (timeZone: string) => new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(at);
  try { return say(zone); } catch { return say('UTC'); }
}
