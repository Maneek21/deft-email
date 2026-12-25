/** What a person pressed and the server has not answered yet. It is kept in the local copy, goes out one after the other, and survives a reload. */
import type { In, Name, Out, Places } from './routes.ts';
import type { Before, Do, Seen } from './rows.ts';

/** What may wait besides changes to threads and sending. Each carries its own key, so that twice is once. */
export type Later = 'addNote' | 'block' | 'answerInvite' | 'unsubscribe' | 'makeTask' | 'makePage' | 'keepFile' | 'makeEvent' | 'askDefty' | 'settle';
export type LaterAsk = { [K in Later]: { name: K; at: Places<K>; in: In<K> } }[Later];
export type Pressed =
  | { is: 'act'; id: string; do: Do; threads: Seen[] }
  /** Takes back an action that the server already has. `back` is how the rows were. */
  | { is: 'undo'; id: string; back: Record<string, Before> }
  | { is: 'ask'; ask: LaterAsk; thread: string | null }
  | { is: 'send'; draft: string; key: string; goAt: number | null; sure: boolean; seen: number | null; /** To many people: the number the person said yes to. */ people?: number };
export type Waiting = {
  /** The order, also over two pages of the same person. */
  n: number;
  /** The server's number when the person pressed. It never changes, also not after a new sign-in. */
  server: string; at: number; offline: boolean; what: Pressed;
  /** Something that goes out as mail and was handed to the server, and no answer came. It may be there, so it cannot be stopped here any more. */
  left?: boolean;
  /** A page has taken it for a try, and when. After a while without a word that page counts as closed. */
  taken?: { by: string; at: number };
  /** It was handed over, and no clear answer came. */
  tried?: boolean;
  /** Something for Deft of which nobody can say whether it is there. It goes out no more by itself: the person looks, or tries the same again. In words. */
  open?: { text: string; fix: string | null };
};
/** Things that leave as mail. After a restore from a backup nobody knows whether they went. */
export const sends = (one: Pick<Waiting, 'what'>) => one.what.is === 'send' || (one.what.is === 'ask' && ['answerInvite', 'unsubscribe', 'settle'].includes(one.what.ask.name));
/** What makes a thing in Deft. Its key is also the key of the thing. */
export type Making = Extract<LaterAsk, { name: 'makeTask' | 'makePage' | 'keepFile' | 'makeEvent' }>;
export const makes = (one: Pick<Waiting, 'what'>): Making | null => (one.what.is === 'ask' && ['makeTask', 'makePage', 'keepFile', 'makeEvent'].includes(one.what.ask.name) ? one.what.ask as Making : null);
/** What goes to Deft waits in a line of its own: Deft can be slow, and no mail waits for that. */
export type Lane = 'mail' | 'deft';
export const laneOf = (one: Waiting): Lane => (one.what.is === 'ask' && ['makeTask', 'makePage', 'keepFile', 'makeEvent', 'askDefty'].includes(one.what.ask.name) ? 'deft' : 'mail');
export type Answer<K extends Name> = Out<K>;
