/**
 * Our finished mail, taken apart for Microsoft: it wants the words, the people and each file for itself.
 *
 * Microsoft takes a finished mail as it is too, but people write that it leaves out lines of our own then, or changes them (https://learn.microsoft.com/en-us/answers/questions/1857727/custom-headers-lost-on-sendmail-in-mime-format),
 * and it takes only about 3 MB of it. What is asked for here stands on its pages: lines of our own that begin with x- (https://learn.microsoft.com/en-us/graph/api/resources/message), and what a mail answers as
 * PidTagInReplyToId and PidTagInternetReferences (https://learn.microsoft.com/en-us/office/client-developer/outlook/mapi/pidtaginreplytoid-canonical-property and …/pidtaginternetreferences-canonical-property).
 * Only an answer to an invitation goes as it is: the part that a calendar reads can not be said in any other way, and it is always small.
 */
import { emailKey, readAddresses } from '../../content/addresses.ts';
import { decodeWords, readHeaders, readValue, type Headers } from '../../content/headers.ts';
import type { Person } from './mails.ts';

export type File = { name: string; type: string; cid: string | null; inline: boolean; bytes: Buffer };
export type Parts = { headers: Headers; html: string | null; text: string; files: File[]; calendar: boolean };

const quoted = (text: Buffer): Buffer => {
  const out = Buffer.allocUnsafe(text.length);
  let at = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== 61) { out[at++] = text[i]!; continue; }
    if (text[i + 1] === 13 && text[i + 2] === 10) { i += 2; continue; }
    if (text[i + 1] === 10) { i += 1; continue; }
    out[at++] = Number.parseInt(text.toString('latin1', i + 1, i + 3), 16); i += 2;
  }
  return out.subarray(0, at);
};
/** The mail is one of ours (content/build.ts), so nothing in it surprises. */
export function partsOf(mail: Uint8Array): Parts {
  const all = Buffer.from(mail.buffer, mail.byteOffset, mail.byteLength), found: Parts = { headers: readHeaders(all).headers, html: null, text: '', files: [], calendar: false };
  const walk = (from: number, to: number, whole: boolean) => {
    const { headers, body } = readHeaders(all, from, to, whole), type = readValue(headers.get('content-type')), kind = type.value.toLowerCase() || 'text/plain', mark = type.params.get('boundary');
    if (kind.startsWith('multipart/') && mark) {
      const line = Buffer.from(`--${mark}`);
      let at = all.indexOf(line, body);
      while (at >= 0 && at < to) {
        const begin = all.indexOf('\n', at + line.length) + 1, next = all.indexOf(line, at + line.length);
        if (all.toString('latin1', at + line.length, at + line.length + 2) === '--' || begin === 0) break;
        // The end of a line before the mark belongs to the mark.
        const end = next < 0 || next > to ? to : next - (all[next - 2] === 13 ? 2 : 1);
        walk(begin, end, false);
        at = next;
      }
      return;
    }
    const raw = all.subarray(body, to), way = (headers.get('content-transfer-encoding') ?? '').trim().toLowerCase(), read = () => (way === 'base64' ? Buffer.from(raw.toString('latin1'), 'base64') : way === 'quoted-printable' ? quoted(raw) : Buffer.from(raw));
    const how = readValue(headers.get('content-disposition')), called = how.params.get('filename') ?? type.params.get('name');
    if (kind === 'text/calendar' && !how.value.startsWith('attachment')) { found.calendar = true; return; }
    if (called === undefined && how.value !== 'attachment' && kind === 'text/html') { found.html = read().toString('utf8'); return; }
    if (called === undefined && how.value !== 'attachment' && kind === 'text/plain') { found.text ||= read().toString('utf8'); return; }
    const cid = /<([^<>\s]+)>/.exec(headers.get('content-id') ?? '')?.[1] ?? null;
    found.files.push({ name: called ? decodeWords(called) : 'file', type: kind, cid, inline: how.value.toLowerCase() === 'inline' && cid !== null, bytes: read() });
  };
  walk(0, all.length, true);
  return found;
}

const person = (name: string, address: string): Person => ({ emailAddress: { ...(name ? { name } : {}), address } });
/** The names that only we write: MARK is a space of names of our own, so nobody else means something by them. */
const MARK = '{5f1c1c0e-6a0f-4b7e-9d3b-2e8f0c9a7d41}';
export const OPERATION = `String ${MARK} Name DeftMailOperation`, DRAFT = `String ${MARK} Name DeftMailDraft`, /** Set right before a mail is told to go. One without it was certainly never sent. */ LEAVES = `String ${MARK} Name DeftMailLeaves`, /** `1` while files are missing. */ HALF = `String ${MARK} Name DeftMailHalf`;
const ANSWERS = 'String 0x1042', REFERENCES = 'String 0x1039';
export type Marked = { operation?: string; draft?: string; /** Some of its files are still to come. */ half?: boolean };
export const propertiesOf = ({ operation, draft, half }: Marked) => [...(half ? [{ id: HALF, value: '1' }] : []), ...(operation ? [{ id: OPERATION, value: operation }] : []), ...(draft ? [{ id: DRAFT, value: draft }] : [])];
/** Microsoft takes five lines of our own at the most. */
const LINES = 5;

/**
 * The mail without its files. `to`: whom it is for, when it leaves. Everybody is named by us, and who is hidden stands in a place of their own, so nobody who gets it ever hears of them.
 */
export function messageOf({ headers, html, text }: Parts, marked: Marked, to: readonly string[] | null): Record<string, unknown> {
  const people = (name: string) => headers.all(name).flatMap(readAddresses).filter((one) => one.email), meant = to && new Set(to.map(emailKey)), seen = new Set<string>();
  const list = (name: string) => people(name).filter((one) => (!meant || meant.has(emailKey(one.email))) && !seen.has(emailKey(one.email)) && seen.add(emailKey(one.email))).map((one) => person(one.name, one.email));
  const toRecipients = list('to'), ccRecipients = list('cc'), bccRecipients = list('bcc');
  // Of the envelope and in no line of the mail: hidden too.
  for (const email of to ?? []) if (!seen.has(emailKey(email))) { seen.add(emailKey(email)); bccRecipients.push(person('', email)); }
  const from = people('from')[0], reply = people('reply-to'), id = headers.get('message-id')?.trim(), answers = headers.get('in-reply-to')?.trim(), references = headers.get('references')?.trim();
  const own = headers.list.filter((one) => one.name.startsWith('x-')).slice(0, LINES).map((one) => ({ name: one.name.replace(/(^|-)[a-z]/g, (letter) => letter.toUpperCase()), value: one.value }));
  return {
    subject: headers.text('subject'), body: html === null ? { contentType: 'text', content: text } : { contentType: 'html', content: html }, toRecipients, ccRecipients, bccRecipients,
    ...(from ? { from: person(from.name, from.email) } : {}), ...(reply.length ? { replyTo: reply.map((one) => person(one.name, one.email)) } : {}), ...(id ? { internetMessageId: id } : {}), ...(own.length ? { internetMessageHeaders: own } : {}),
    singleValueExtendedProperties: [...propertiesOf(marked), ...(answers ? [{ id: ANSWERS, value: answers }] : []), ...(references ? [{ id: REFERENCES, value: references }] : [])],
  };
}
