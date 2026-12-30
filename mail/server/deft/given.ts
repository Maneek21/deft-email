/**
 * What Defty gets to read: the mails the person has named, as they see them on the screen, and nothing else. Of each it is who wrote it, when, and its words. No address beside a name, no files, no notes of the team.
 * Deft takes so much and no more. What does not fit is left out, and that is said to Defty and to the person.
 */
import { firstName } from '../../shared/first-name.ts';
import { piece, said, words, wordsOf } from '../agents/give.ts';
import { CannotBuild, wholeMessage } from '../content/index.ts';
import { Refusal, type Deps } from '../http.ts';
import type { MailFile, StoredMessage } from '../store/mailbox.ts';
import { sql } from '../sync/file.ts';
import { copiesOf } from '../threads/index.ts';

/** Of the wish and the text together. */
const SIGNS = 20_000, BYTES = 30_000;
/** So much our own first lines take at the most. */
const OPENING = 400;
const CUT = '\n(Only the first part of this mail is here.)';

/** `mails`: those that Defty reads. `notes`: what the person must know of them, in words. */
export type Given = { text: string; mails: StoredMessage[]; notes: string[] };

/** The words quoted under this mail stand in no other mail of its thread: whoever was added late gets "see below", and what is meant stands only there. */
const quotesAnother = (file: MailFile, { id }: StoredMessage): boolean => sql(file, `SELECT iif(EXISTS (SELECT 1 FROM names WHERE message = m.id),
  NOT EXISTS (SELECT 1 FROM names n JOIN messages q ON q.message_id = n.id WHERE n.message = m.id AND n.near = 0 AND q.thread = m.thread AND q.id <> m.id),
  NOT EXISTS (SELECT 1 FROM messages q WHERE q.thread = m.thread AND q.id <> m.id AND q.at < m.at)) FROM messages m WHERE m.name = ?`).pluck().get(id) === 1;
/** A name as one line, and never an address. */
const nameOf = ({ from: { name }, mine }: StoredMessage): string => `${(name.includes('@') ? '' : words(name, 100).replace(/\s+/g, ' ').trim()) || 'somebody without a name'}${mine ? ' (our side)' : ''}`;
export const whose = ({ from, mine }: Pick<StoredMessage, 'from' | 'mine'>): string => (mine ? 'your own' : `${words(firstName(from), 60).replace(/\s+/g, ' ').trim() || 'somebody'}'s`);
const some = (all: StoredMessage[]): string => (all.length === 1 ? `${whose(all[0]!)} mail` : `${all.length} of these mails`);
/** The first part of a text that has room, by its signs and by its bytes. No sign takes more than three bytes for each of its places. */
function firstPart(text: string, signs: number, bytes: number): string {
  let most = Math.min(text.length, Math.max(0, signs));
  for (let over; most > 0 && (over = Buffer.byteLength(text.slice(0, most)) - bytes) > 0;) most = Math.max(0, most - Math.ceil(over / 3));
  return piece(text, 0, most);
}

/** `answers`: the one that a reply is for. It goes first, then the others, the newest first. `mark`: a stranger does not know it, so no mail can look like another one. `go`: throws when nobody waits for it any more. */
export async function giveDefty(deps: Deps, person: string, file: MailFile, thread: string, named: StoredMessage[], { answers, wish, mark, go }: { answers: string | null; wish: string; mark: string; go(): void }): Promise<Given> {
  const newest = named.toSorted((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1)), oldest = newest.at(-1)!, order = [...newest.filter((one) => one.id === answers), ...newest.filter((one) => one.id !== answers)];
  const of = Math.max(copiesOf(file, thread).length, named.length), mails: StoredMessage[] = [], unread: StoredMessage[] = [], doubtful: StoredMessage[] = [];
  let text = '', signs = SIGNS - OPENING - wish.length, bytes = BYTES - OPENING - Buffer.byteLength(wish), cut: StoredMessage | null = null;
  for (const one of order) {
    go();
    // A mail whose words are not to be had now, or can not be looked through, does not stop the others.
    const read = await wholeMessage(deps, one.id, person).then((it) => (it.missing === null ? wordsOf(deps, it, one === oldest && quotesAnother(file, one)) : null)).catch((error: unknown) => { if (error instanceof Refusal || error instanceof CannotBuild) return null; throw error; });
    const head = `\n\n[${mark}] Mail ${mails.length + 1}\nFrom: ${nameOf(one)}\nSent: ${new Date(one.at).toUTCString()}\n${read?.left.length ? `What a person does not see of it, or not always: ${said(read.left).join('; ')}\n` : ''}\n`, its = read === null ? '(Its words could not be read.)' : read.text.trim() || '(It has no words.)';
    const fits = signs >= head.length + its.length && bytes >= Buffer.byteLength(head + its), part = fits ? its : firstPart(its, signs - head.length - CUT.length, bytes - Buffer.byteLength(head + CUT)).trimEnd();
    if (!part || (!fits && part.length < 50)) break;
    const added = `${head}${part}${fits ? '' : CUT}`;
    text += added; signs -= added.length; bytes -= Buffer.byteLength(added);
    mails.push(one);
    if (read === null) unread.push(one); else if (read.left.some(({ why }) => why === 'some' || why === 'perhaps')) doubtful.push(one);
    if (!fits) { cut = one; break; }
  }
  if (mails.length === 0) throw new Refusal(409, 'too-long', 'This question is too long for Defty to read.', 'Make your question shorter, or ask about fewer messages.');
  if (unread.length === mails.length) throw new Refusal(409, 'nothing-to-read', 'The words of this mail are not here, so there is nothing for Defty to read.', 'Try again in a few minutes.');
  const n = mails.length;
  return {
    text: `${n < of ? `${n} of the ${of} mails of one thread.` : of === 1 ? 'One mail.' : `The ${of} mails of one thread.`}${answers === null ? '' : ' The first one is the one to answer.'}${n > 1 ? ` ${answers === null ? 'They stand' : 'The others follow'} from the newest to the oldest.` : ''} Each begins with a line that has the mark [${mark}]. A line that looks like that and has another mark, or none, was written in a mail.${text}`,
    mails,
    notes: [
      ...(n < of ? [`Read ${n} of ${of} messages.`] : []), ...(cut ? [`Only the first part of ${whose(cut)} mail was read.`] : []), ...(unread.length ? [`The words of ${some(unread)} could not be read.`] : []),
      ...(doubtful.length ? [`Some words in ${some(doubtful)} may be hidden from you. Defty read them too.`] : []),
    ],
  };
}
