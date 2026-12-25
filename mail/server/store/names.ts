/**
 * The names of mail. A name is made of the mailbox, the Message-ID and a mark of the content, so the same mail gets the same name when it is fetched again.
 * The mark comes from the headers alone, because sometimes only they are here. Mails that cannot be told apart by them get a number: `~2`, `~3`.
 * Every id begins with the id of its mailbox: that is how access.ts knows whose it is without looking anywhere.
 */
import { digest, sha256 } from './cipher.ts';

/** Bytes up to the first empty line. */
export function headerPart(raw: Uint8Array): Uint8Array {
  const at = bodyAt(raw);
  return raw.subarray(0, at);
}
function bodyAt(raw: Uint8Array): number {
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== 10) continue;
    if (i === 0 || raw[i + 1] === 10) return i + 1;
    if (raw[i + 1] === 13 && raw[i + 2] === 10) return i + 1;
  }
  return raw.length;
}

/** The headers by their small name, unfolded, in their order. Bytes are read one by one as signs, so that nothing is lost or guessed. */
export function headersOf(bytes: Uint8Array): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1').replace(/\r?\n[ \t]+/g, ' ');
  for (const line of text.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon < 1) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const values = found.get(name) ?? [];
    values.push(line.slice(colon + 1).replace(/\s+/g, ' ').trim());
    found.set(name, values);
  }
  return found;
}

const MARKED = ['date', 'from', 'sender', 'reply-to', 'to', 'cc', 'subject', 'in-reply-to', 'references', 'list-id'];

export type Marks = {
  /** Without the brackets. Null when the mail has none. */
  messageId: string | null;
  /** The Message-IDs it answers, the first mail of the thread first. */
  answers: string[];
  /** The same with the nearest one first: References from the end, then In-Reply-To. */
  names: string[];
  mark: string;
  /** A mark of the text, when it is here. It tells apart two mails with the same headers. */
  body: string | null;
  /** Not even its head is here, only its marks. Then it is called after its place, so that two of them are never one. */
  headless: boolean;
};

const ids = (value: string | undefined) => [...(value ?? '').matchAll(/<([^<>\s]+)>/g)].map((match) => match[1]!);

export function marksOf(mail: { ref?: string; raw: Uint8Array | null; headers: Uint8Array | null }): Marks {
  const bytes = mail.raw ? headerPart(mail.raw) : mail.headers;
  if (!bytes) throw new Error('a mail needs its headers');
  if (!mail.raw && !bytes.length) return { messageId: null, answers: [], names: [], mark: digest('no head', mail.ref ?? ''), body: null, headless: true };
  const headers = headersOf(bytes);
  const first = (name: string) => headers.get(name)?.[0];
  const messageId = ids(first('message-id'))[0] ?? (first('message-id') || null);
  const references = ids(first('references')), reply = ids(first('in-reply-to')), others = (all: string[]) => [...new Set(all)].filter((id) => id !== messageId);
  return {
    messageId, answers: others([...references, ...reply]), names: others([...references.toReversed(), ...reply]),
    mark: digest(...MARKED.map((name) => (headers.get(name) ?? []).join('\n'))),
    body: mail.raw ? sha256(mail.raw.subarray(bodyAt(mail.raw))).toString('base64url').slice(0, 22) : null, headless: false,
  };
}

export const messageName = (mailbox: string, marks: Pick<Marks, 'messageId' | 'mark'> & { headless?: boolean }) => `${mailbox}.${marks.headless ? 'n' : 'm'}${digest(mailbox, marks.messageId ?? '', marks.mark)}`;
/** The name of a mail of which only the marks were known when it came. */
export const isHeadless = (name: string) => name[name.indexOf('.') + 1] === 'n';
export const numbered = (name: string, count: number) => (count === 1 ? name : `${name}~${count}`);
export const plainName = (name: string) => name.replace(/~\d+$/, '');
export const threadName = (mailbox: string, root: string) => `${mailbox}.t${digest(mailbox, root)}`;
export const labelName = (mailbox: string, ref: string) => `${mailbox}.l${digest(mailbox, ref)}`;
/** The mailbox an id belongs to. It says nothing about whether the thing is there. */
export const mailboxOf = (id: string) => id.slice(0, Math.max(0, id.indexOf('.')));
