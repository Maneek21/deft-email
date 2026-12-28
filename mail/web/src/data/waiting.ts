/** What a person pressed and the server has not answered yet. It is kept in the local copy, goes out one after the other, and survives a reload. */
import type { In, Name, Out, Places } from './routes.ts';
import type { Before, Do, Seen } from './rows.ts';
import type { Body } from './versions.ts';
import type { Card } from '../deft/drafts.ts';

/** What may wait besides changes to threads and sending. Each carries its own key, so that twice is once. */
export type Later = 'addNote' | 'block' | 'putBack' | 'answerInvite' | 'unsubscribe' | 'makeTask' | 'makePage' | 'keepFile' | 'makeEvent' | 'settle';
export type LaterAsk = { [K in Later]: { name: K; at: Places<K>; in: In<K> } }[Later];
export type Pressed =
  /** `back`: how the rows were, so that it can be taken back after a reload too. */
  | { is: 'act'; id: string; do: Do; threads: Seen[]; back?: Record<string, Before> }
  /** Takes back an action that the server already has. `back` is how the rows were. */
  | { is: 'undo'; id: string; back: Record<string, Before> }
  | { is: 'ask'; ask: LaterAsk; thread: string | null; /** For something that goes to Deft: the card it was typed in, to open it again. */ card?: Card }
  | { is: 'send'; draft: string; key: string; goAt: number | null; sure: boolean; /** The answered thread leaves the inbox with it. */ archive?: { id: string; at: number }; seen: number | null; /** To many people: the number the person said yes to. */ people?: number; /** What stood in the editor when Send was pressed. */ saw?: Saw; /** Written down in the moment it leaves. */ request?: SendRequest };
/**
 * What a person saw when they pressed Send: the words, the people and the sender, each file by its name here or its id, and the signature that goes along. `revision`: of the draft, as far as it was saved.
 * When its turn comes the mail goes only if the draft is still this one.
 */
export type Saw = { body: Body; files: { id: string; name: string; inline: boolean }[]; signature: string | null; revision: number | null; /** What the page said then of a mail that may have gone out already. */ warning?: string | null };
/** What was asked of the server. From the moment it has left, exactly this is asked again and nothing else, until there is a clear answer. */
export type SendRequest = { draft: string; in: In<'send'> };
export type Waiting = {
  /** The order, also over two pages of the same person. */
  n: number;
  /** The page where it was pressed. */
  by?: string;
  /** The server's number when the person pressed. It never changes, also not after a new sign-in. */
  server: string; at: number; offline: boolean; what: Pressed;
  /** Something that goes out as mail and was handed to the server, and no answer came. It may be there, so it cannot be stopped here any more. */
  left?: boolean;
  /** A page has taken it for a try, and when. After a while without a word that page counts as closed. */
  taken?: { by: string; at: number };
  /** It was handed over, and no clear answer came. */
  tried?: boolean;
  /** Something for Deft of which nobody can say whether it is there. It goes out no more by itself: the person looks, or tries the same again. In words. */
  open?: { text: string; fix: string | null; /** Asking again never helps. The person looks in Deft, and makes it anew when it is missing. */ anew?: boolean; /** Deft has refused it, so it is certain that nothing was saved. `text` and `fix` say why, and the card with what was typed opens again. */ no?: boolean; /** Why the one that was made anew was refused. */ again?: string };
};
/** The same for the same press, in whatever tab and after whatever was written down of it since. */
export const pressOf = (what: Pressed): string => (what.is === 'act' ? `act ${what.id}` : what.is === 'undo' ? `undo ${what.id}` : what.is === 'send' ? `send ${what.key}` : `ask ${JSON.stringify(what.ask)}`);
/** Things that leave as mail. After a restore from a backup nobody knows whether they went. */
export const sends = (one: Pick<Waiting, 'what'>) => one.what.is === 'send' || (one.what.is === 'ask' && ['answerInvite', 'unsubscribe', 'settle'].includes(one.what.ask.name));
/** What makes a thing in Deft. Its key is also the key of the thing. */
export type Making = Extract<LaterAsk, { name: 'makeTask' | 'makePage' | 'keepFile' | 'makeEvent' }>;
export const makes = (one: Pick<Waiting, 'what'>): Making | null => (one.what.is === 'ask' && ['makeTask', 'makePage', 'keepFile', 'makeEvent'].includes(one.what.ask.name) ? one.what.ask as Making : null);
/** The keys of this thing for Deft, and of the one that it is made anew for. */
export const keysOf = (one: Pick<Waiting, 'what'>): (string | undefined)[] => [makes(one)?.in.key, one.what.is === 'ask' ? one.what.card?.kept.instead : undefined].filter(Boolean);
/** What goes to Deft waits in a line of its own: Deft can be slow, and no mail waits for that. */
export type Lane = 'mail' | 'deft';
export const laneOf = (one: Waiting): Lane => (makes(one) ? 'deft' : 'mail');
export type Answer<K extends Name> = Out<K>;
export const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** In place of an answer. `OPEN`: nobody can say whether it was made. `ELSEWHERE`: another page of this person has seen to it. */
export const OPEN = Symbol('open'), ELSEWHERE = Symbol('elsewhere');
