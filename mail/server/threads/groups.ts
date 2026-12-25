/**
 * The three parts of the inbox, by plain rules. A thread belongs to whoever has to move next:
 * somebody waits for the person (`needs`), the person waits for somebody (`waiting`), or nobody waits (`rest`).
 * What a person chose stands above all of this and is not looked at here. The page shows `why` in place of the first words of a mail, so the rest, where those words help more, has none.
 */
import type { Address, Place } from '../../shared/types.ts';
import type { Guess } from '../store/mailbox.ts';
import type { Signs } from './signs.ts';

export type Mail = { from: Address; to: Address[]; cc: Address[]; place: Place; mine: boolean; robot: boolean; signs: Signs; /** The person has answered its invitation here. */ answered: boolean };
export const REST: Guess = { group: 'rest', why: null, due: null };

const TITLES = /^(?:dr|mr|mrs|ms|prof|herr|frau|ing|mme|sr|sra)\.?$/i;
/** How a person is called in a few words. A shop or an office keeps its whole name. */
export function shortName({ name, email }: Address, whole = false): string {
  const clean = name.replace(/["<>]/g, '').trim(), parts = clean.split(/\s+/).filter((one) => one && !TITLES.test(one));
  if (!clean) return email.slice(0, 40) || 'Somebody';
  return (whole || clean.includes(',') || parts.length < 2 || parts.length > 3 ? clean : parts[0]!).slice(0, 40);
}
const day = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });

/** `mails`: the oldest first. `own`: the addresses of the mailbox in small letters. `known`: a better name for an address that came without one. */
export function groupOf(mails: Mail[], own: ReadonlySet<string>, now: number, known: (email: string) => string = () => ''): Guess {
  const here = mails.filter((one) => one.place !== 'spam' && one.place !== 'bin' && (one.mine || !one.robot || one.signs.invite)), last = here.at(-1);
  if (!last) return REST;
  const from = here.findLastIndex((one) => one.mine !== last.mine) + 1, turn = here.slice(from).reverse(), low = (one: Address) => one.email.trim().toLowerCase();
  if (last.mine) {
    const asked = turn.find((one) => one.signs.asks);
    if (!asked) return REST;
    const others = [...asked.to, ...asked.cc].filter((one) => !own.has(low(one))).map((one) => shortName(one.name ? one : { ...one, name: known(low(one)) })), [first = 'somebody'] = others;
    const whom = others.length > 2 ? `${first} and ${others.length - 1} others` : others.length === 2 ? `${first} and ${others[1]}` : first;
    return { group: 'waiting', why: asked.signs.asks === 'question' ? `You asked ${whom} a question` : `You asked ${whom} for something`, due: asked.signs.due };
  }
  for (const one of turn) {
    const { asks, due, called, over, role, invite } = one.signs, who = shortName(one.from, role);
    if (invite) {
      if (invite.method === 'cancel') return REST;
      if (invite.method === 'request' && !one.answered && invite.end > now && !own.has(invite.organiser)) return { group: 'needs', why: `Invitation for ${day(invite.start)}`, due: invite.start };
      if (one.robot || !asks) continue;
    }
    if (over && asks !== 'question') return REST;
    const to = one.to.map(low), all = [...to, ...one.cc.map(low)];
    // A mail that went to one address only came to the person, whatever that address is called.
    if (!to.some((email) => own.has(email)) && !(all.length === 1 && all[0] !== low(one.from)) && !called) continue;
    if (asks) return { group: 'needs', why: due !== null ? `${who} needs it by ${day(due)}` : asks === 'question' ? `${who} asks you a question` : `${who} asks you for something`, due };
    if (due !== null && !role) return { group: 'needs', why: `${who} names a last day: ${day(due)}`, due };
  }
  return REST;
}
