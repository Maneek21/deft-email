/** Whether a rule fits a mail, and what all that fit want together. It knows nothing of threads and of nobody's work. */
import type { Address, Label, RuleThen, RuleWhen } from '../../shared/types.ts';
import type { StoredMessage } from '../store/mailbox.ts';
import { tokens } from '../search/words.ts';

type Mail = Pick<StoredMessage, 'from' | 'to' | 'cc' | 'bcc' | 'subject' | 'files' | 'whole' | 'size'>;
export const low = (email: string): string => email.trim().toLowerCase();
export const domainOf = (email: string): string => low(email).slice(low(email).lastIndexOf('@') + 1);
/** A domain with all that lies under it: `northwind.example` has `mail.northwind.example` too. */
export const isUnder = (email: string, domain: string): boolean => { const its = domainOf(email), all = low(domain).replace(/^@/, ''); return its === all || its.endsWith(`.${all}`); };
/** Of a mail this large whose text is not here the largest part is a file. Rules wait for the text, where it comes at all (`waits` in run.ts). */
const LARGE = 1024 * 1024;

/** The words of a subject between blanks, so that one looked for begins where a word begins. */
export const inWords = (text: string): string => ` ${tokens(text).join(' ')}`;
/** `list`: whether the mail says that it comes from a mailing list. It is asked for only when it matters. */
export function fits({ from, to, subject, file, list }: RuleWhen, mail: Mail, isList: () => boolean): boolean {
  if (from && !('domain' in from ? isUnder(mail.from.email, from.domain) : low(mail.from.email) === low(from.email))) return false;
  if (to !== undefined && ![...mail.to, ...mail.cc, ...mail.bcc].some((one: Address) => low(one.email) === low(to))) return false;
  if (subject !== undefined && !inWords(mail.subject).includes(inWords(subject))) return false;
  if (file && !mail.files.some((one) => !one.inline) && (mail.whole || mail.size < LARGE)) return false;
  return !list || isList();
}

/** What a rule wants, with the label it means. Without the one it gives to, when they may not have it any more. */
export type Wants = { id: string; then: RuleThen; label: Label | null };
/** What becomes of a mail. `held`: it stays in the inbox and is not hidden there either. `rules`: those of which something is done. */
export type Decided = { place: RuleThen['place'] | null; labels: Label[]; star: boolean; read: boolean; give: string | null; rules: string[] };
/**
 * All that fit, the upper one first. Where the mail stands is one thing: out of the inbox, in a folder, or in the inbox under one of two headings. The first who says it decides. Only a folder goes with "out of the inbox",
 * because a mail in a folder has left it. Labels, the star and "read" do not stand in each other's way.
 * A thread is given to one person, whom the first names who gives it. `had`: somebody has it already.
 */
export function decide(all: Wants[], held: boolean, had = false): Decided {
  const done: Decided = { place: null, labels: [], star: false, read: false, give: null, rules: [] };
  let folder: Label | null = null;
  for (const { id, then, label } of all) {
    const its = label?.kind === 'folder' ? label : null, place = its ? 'out' : then.place;
    let did = false;
    if (place !== undefined && (!held || place === 'needs') && (done.place ?? place) === place) {
      done.place = place;
      if (its && !folder) { folder = its; done.labels.push(its); }
      did = !its || its === folder;
    }
    if (label && !its) { if (!done.labels.includes(label)) done.labels.push(label); did = true; }
    if (then.star) done.star = did = true;
    if (then.read && !held) done.read = did = true;
    if (then.give !== undefined && !had && (done.give ?? then.give) === then.give) { done.give = then.give; did = true; }
    // Whoever wanted something else than an upper one has had no hand in it.
    if (did) done.rules.push(id);
  }
  return done;
}
