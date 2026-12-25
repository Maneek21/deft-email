/** What is kept of a mail in the store. It needs nothing of the server, so it can be made anywhere. */
import type { Attachment, Message } from '../../shared/types.ts';
import type { RemoteMessage } from '../providers/provider.ts';
import type { ReadMail as KeptMail } from '../store/mailbox.ts';
import { readMail, unreadable, type ReadMail, type ReadOptions } from './read.ts';

/** Goes up when reading or cleaning gets better. A message that was kept with a lower number is read again from its bytes when somebody opens it. */
export const FORM = 6;
/** What is kept for the page under the name `view`. `list` and `automatic` help to sort: a mail to many people, a mail a machine wrote by itself. */
export type View = Pick<Message, 'html' | 'quoted' | 'text' | 'invite' | 'pictures' | 'unsubscribe' | 'warning'> & { form: number; list: boolean; automatic: boolean; operation: string | null; draft: string | null; cut: boolean; /** Why it could not be read, in words for a person. */ unread: string | null;
  /** See `ReadMail`. */
  original?: Attachment;
  /** Set when the last reading was stopped before its end: when that was, and how often in a row. What stands here is then what an earlier one found, or nothing but the head. */
  stopped?: { at: number; times: number } };

/** Small mails keep their bytes here, so that answering, saving and pictures work at once. The bytes of larger ones come from the provider when they are asked for. */
const KEEP_RAW = 128 * 1024;

/** For whoever puts mail into the store: `mail.put([{ remote, read: readForStore(remote, { mine }) }])`. Only the head may be there. It never throws. */
export function readForStore(remote: Pick<RemoteMessage, 'raw' | 'headers'>, options: ReadOptions = {}): KeptMail {
  const bytes = remote.raw ?? remote.headers ?? new Uint8Array();
  let read: ReadMail;
  try { read = readMail(bytes, options); } catch { read = unreadable(bytes, options); }
  return keptOf(read, remote);
}
/** The same of a mail that was read already. */
export function keptOf(read: ReadMail, remote: Pick<RemoteMessage, 'raw'>): KeptMail {
  const { from, to, cc, bcc, replyTo, subject, snippet, files, text } = read;
  const view: View = {
    form: FORM, html: read.html, quoted: read.quoted, text, invite: read.invite, pictures: read.pictures, unsubscribe: read.unsubscribe, warning: read.warning,
    ...(read.original && remote.raw ? { original: read.original } : {}), list: read.list, automatic: read.automatic, operation: read.operation, draft: read.draft, cut: read.cut, unread: read.unread, ...(read.unread === null ? {} : { stopped: { at: Date.now(), times: 1 } }),
  };
  return { from, to, cc, bcc, replyTo, subject, snippet, files, text, parts: { view, outside: read.outside, ...(remote.raw && remote.raw.length <= KEEP_RAW ? { raw: remote.raw } : {}) } };
}
