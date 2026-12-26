/** What stands in the way of sending. Each is said once, beside Send. */
import type { Address, DraftBody, Message } from '../../../shared/types.ts';
import { nameOf } from '../lib/text.ts';
import { isAddress, withAddress } from './address.ts';

/** As `MANY_PEOPLE` in shared/api.ts, which would bring its schemas into the page. A test holds the two together. */
export const MANY_PEOPLE = 50;
export type Stop = { id: 'nobody' | 'wrong' | 'too-big' | 'early' | 'many' | 'empty' | 'file-failed' | 'may-have-gone' | 'gap' | 'writer' | 'no-file' | 'new-people' | 'no-subject'; text: string; /** The person may send it all the same. */ anyway: boolean };
export type ToCheck = Pick<DraftBody, 'mode' | 'to' | 'cc' | 'bcc' | 'subject'> & {
  /** The words, without the signature and the quoted mail. */
  text: string; files: number;
  thread: Pick<Message, 'from' | 'to' | 'cc' | 'bcc' | 'replyTo'>[]; /** Our own addresses. */ mine: string[];
  /** An assistant wrote it, and chose the names: people are named with their address. */
  whole?: boolean;
  /** A colleague who writes an answer right now. */
  writer: string | null; mayHaveGone: string | null; /** A file that could not be brought up. */ failed: string | null;
  /** The size of its files and its words, and the largest mail the mailbox takes, when that is known. */
  bytes: number; largest: number | null; /** How many people the server counted, when it has asked. */ counted: number | null;
  /** The day on which the person wants to hear that nobody has answered, and when the mail goes. */ remindAt: number | null; goesAt: number;
};
/** Files are written in plain letters on their way, and that makes them a third larger. */
const onTheWay = (bytes: number) => Math.round(bytes * 1.37);
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString('en-GB', { maximumFractionDigits: bytes < 10 * 1024 * 1024 ? 1 : 0 })} MB`;
/** Said as soon as it is so, before anything is sent. */
export const tooBig = (bytes: number, largest: number | null): string | null =>
  largest !== null && onTheWay(bytes) > largest ? `This mail is too big: with its files it is about ${mb(onTheWay(bytes))} on its way, and this mailbox takes ${mb(largest)} at the most. Take a file out, or put it online and send a link.` : null;
/** Everyone it goes to, each once. */
export const countPeople = ({ to = [], cc = [], bcc = [] }: Partial<Pick<DraftBody, 'to' | 'cc' | 'bcc'>>) => new Set([...to, ...cc, ...bcc].map((one) => one.email.trim().toLowerCase())).size;

const FILE = /(?<![\p{L}\p{N}])(attached|attachments?|attaching|enclosed|enclosing|anbei|angeh[äa]ngt\w*|im anhang|pi[èe]ces?[ -]jointes?|ci-joint\w*|adjunt[oa]s?|adjuntamos|in allegato|allegat[oi]|bijlagen?|bijgevoegd\w*|em anexo|em anexos|bifoga[dt]e?|vedh[æe]ft\w*|vedlagt|liitteen[äa])(?![\p{L}\p{N}])/iu;
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!);

export function stops({ mode, to, cc, bcc, subject, text, files, thread, mine, whole, writer, mayHaveGone, failed, bytes, largest, counted, remindAt, goesAt }: ToCheck): Stop[] {
  const out: Stop[] = [], add = (id: Stop['id'], words: string, anyway = true) => out.push({ id, text: words, anyway }), people: Address[] = [...to, ...cc, ...bcc];
  const wrong = people.find((one) => !isAddress(one.email)), big = tooBig(bytes, largest), count = counted ?? countPeople({ to, cc, bcc });
  if (!people.length) add('nobody', 'Add someone to send this to.', false);
  if (wrong) add('wrong', `"${wrong.email || wrong.name}" is not an email address.`, false);
  if (failed) add('file-failed', `${failed} is not uploaded yet. Try again, or take it out.`, false);
  if (big) add('too-big', big, false);
  if (remindAt !== null && remindAt <= goesAt) add('early', 'The day of your reminder comes before this mail goes.', false);
  if (mayHaveGone) add('may-have-gone', mayHaveGone);
  if (count > MANY_PEOPLE) add('many', `This goes to ${count} people.`);
  if (/\[Your answer\]/i.test(text)) add('gap', 'There is still a gap in the text: [Your answer].');
  if (writer) add('writer', `${writer} is writing a reply to this too.`);
  if (!files && FILE.test(text)) add('no-file', 'You write that something is attached, but nothing is.');
  if ((mode === 'reply' || mode === 'all') && thread.length) {
    const known = new Set([...mine, ...thread.flatMap((one) => [one.from, ...one.to, ...one.cc, ...one.bcc, ...one.replyTo].map((who) => who.email))].map((email) => email.toLowerCase()));
    const fresh = people.filter((one) => !known.has(one.email.toLowerCase()));
    if (fresh.length) add('new-people', `${list(fresh.map(whole ? withAddress : nameOf))} ${fresh.length === 1 ? 'was' : 'were'} not in this thread, and ${fresh.length === 1 ? 'gets' : 'get'} the mail quoted below too.`);
  }
  if (mode !== 'forward' && !files && !text.trim()) add('empty', 'Nothing is written yet.');
  if (mode === 'new' && !subject.trim()) add('no-subject', 'There is no subject.');
  return out;
}
