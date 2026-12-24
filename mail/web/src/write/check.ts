/** What stands in the way of sending. Each is said once, beside Send. */
import type { Address, DraftBody, Message } from '../../../shared/types.ts';
import { nameOf } from '../lib/text.ts';
import { isAddress } from './address.ts';

export type Stop = { id: 'nobody' | 'wrong' | 'empty' | 'file-failed' | 'may-have-gone' | 'gap' | 'writer' | 'no-file' | 'new-people' | 'no-subject'; text: string; /** The person may send it all the same. */ anyway: boolean };
export type ToCheck = Pick<DraftBody, 'mode' | 'to' | 'cc' | 'bcc' | 'subject'> & {
  /** The words, without the signature and the quoted mail. */
  text: string; files: number;
  thread: Pick<Message, 'from' | 'to' | 'cc' | 'bcc' | 'replyTo'>[]; /** Our own addresses. */ mine: string[];
  /** A colleague who writes an answer right now. */
  writer: string | null; mayHaveGone: string | null; /** A file that could not be brought up. */ failed: string | null;
};

const FILE = /(?<![\p{L}\p{N}])(attached|attachments?|attaching|enclosed|enclosing|anbei|angeh[äa]ngt\w*|im anhang|pi[èe]ces?[ -]jointes?|ci-joint\w*|adjunt[oa]s?|adjuntamos|in allegato|allegat[oi]|bijlagen?|bijgevoegd\w*|em anexo|em anexos|bifoga[dt]e?|vedh[æe]ft\w*|vedlagt|liitteen[äa])(?![\p{L}\p{N}])/iu;
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!);

export function stops({ mode, to, cc, bcc, subject, text, files, thread, mine, writer, mayHaveGone, failed }: ToCheck): Stop[] {
  const out: Stop[] = [], add = (id: Stop['id'], words: string, anyway = true) => out.push({ id, text: words, anyway }), people: Address[] = [...to, ...cc, ...bcc];
  const wrong = people.find((one) => !isAddress(one.email));
  if (!people.length) add('nobody', 'Add someone to send this to.', false);
  if (wrong) add('wrong', `"${wrong.email || wrong.name}" is not an email address.`, false);
  if (failed) add('file-failed', `${failed} is not up yet. Try it again, or take it out.`, false);
  if (mayHaveGone) add('may-have-gone', mayHaveGone);
  if (/\[Your answer\]/i.test(text)) add('gap', 'There is still a gap in the text: [Your answer].');
  if (writer) add('writer', `${writer} is writing a reply to this too.`);
  if (!files && FILE.test(text)) add('no-file', 'You write that something is attached, but nothing is.');
  if ((mode === 'reply' || mode === 'all') && thread.length) {
    const known = new Set([...mine, ...thread.flatMap((one) => [one.from, ...one.to, ...one.cc, ...one.bcc, ...one.replyTo].map((who) => who.email))].map((email) => email.toLowerCase()));
    const fresh = people.filter((one) => !known.has(one.email.toLowerCase()));
    if (fresh.length) add('new-people', `${list(fresh.map(nameOf))} ${fresh.length === 1 ? 'was' : 'were'} not in this thread, and ${fresh.length === 1 ? 'gets' : 'get'} the mail quoted below too.`);
  }
  if (mode !== 'forward' && !files && !text.trim()) add('empty', 'Nothing is written yet.');
  if (mode === 'new' && !subject.trim()) add('no-subject', 'There is no subject.');
  return out;
}
