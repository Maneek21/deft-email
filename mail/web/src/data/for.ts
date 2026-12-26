/** The start in a window that Deft has opened for one person in one workspace (names.ts). Somebody else can be signed in to Email in this browser: nothing of theirs is read or shown, and their sign-in stays as it is, until this person has signed in in its place. */
import { Trouble } from './client.ts';
import { whoIs, type Who } from './copy.ts';
import type { Mail } from './mail.ts';
import { keepNames, same, type For } from './names.ts';
import { closed, endAtServer, whose } from './signing.ts';
import type { Place } from './start.ts';

type Why = NonNullable<For['why']>;
const NO: Why = { text: 'Deft did not sign you in.', fix: 'Try again, or ask an admin of your workspace.' };
const UNASKED: Why = { text: 'This sign-in was not begun here, or it took too long.', fix: 'Nobody was signed in.' };
const FULL: Why = { text: 'This browser keeps nothing for Email, so a sign-in would not hold.', fix: 'Allow it to keep data for this address, then try again.' };
const OTHER: Why = { text: 'You are signed in to Deft as somebody else here.', fix: 'Sign in there as the person who opened Email, then try again.' };

/** The button beside it is how it is tried again. */
const reason = (error: unknown): Why => { if (!(error instanceof Trouble)) throw error; return { text: error.text, fix: error.fix?.replace(/ ?It tries again by itself\./, '') ?? null }; };

export async function startFor(mail: Mail, names: For, place: Place): Promise<void> {
  const { search, clean, go, other } = place;
  const fits = (who: Who) => same(who, names), keep = (change: Partial<For>) => { names = { ...names, ...change }; return keepNames(names); };
  const stop = (why: Why | null) => { keep({ why }); mail.gate = { is: 'again', said: why, again: () => void toDeft() }; mail.hide(); };
  /** The names count as long as nobody has said that it is this person. */
  const over = () => { keepNames(null); mail.gate = null; };
  /** Whether the one who is signed in here is that person. Then it is an ordinary window from now on. */
  const open = async (): Promise<boolean> => {
    const kept = mail.kept();
    if (!kept || (kept.who && !fits(kept.who))) return false;
    mail.gate = null;
    // Whoever waits for a session that has ended hears nothing more of it but this.
    // Once the mail is on the screen it is theirs, also when the server still has to answer: they may go to Deft for one more permission by then.
    const heard = mail.subscribe(() => { if (mail.is('in')) { heard(); over(); } });
    await Promise.race([mail.enter(fits), new Promise<void>((go) => { mail.onLocked = go; })]);
    heard();
    // They can have signed out while it was still opening.
    if (mail.is('in') || mail.out.why === 'by-hand') { over(); return true; }
    if (mail.out.why !== 'refused') return false;
    stop({ text: 'You cannot use Email here any more.', fix: 'Deft no longer lets you in.' });
    return true;
  };
  const toDeft = async (): Promise<void> => {
    const holds = keep({ went: true, why: null });
    if (await open()) return;
    // On the way back nobody would know any more whom this window is for.
    if (!holds) return stop(FULL);
    mail.gate = { is: 'going' }; mail.hide();
    try { go(await mail.signIn()); } catch (error) { stop(reason(error)); }
  };
  /** What still has to be ended when the sign-in here was somebody else's. */
  let ending: Promise<unknown> = Promise.resolve();
  /** Trades the code of Deft for a session, which is kept nowhere until the server has said whose it is. Gives the reason when it is not kept. */
  const take = async (code: string, state: string, browser: string): Promise<Why | null> => {
    try {
      const { session, until } = await mail.call('signInFinish', { in: { code, state, browser } }).catch(closed), me = await whose(mail, session), who = whoIs(me), before = mail.kept();
      if (!fits(who)) { void endAtServer(mail, session, me.server).catch(() => {}); return OTHER; }
      mail.keeper.begin(session, until, mail.world.now(), who, me.person.name, state, me.server);
      // A browser keeps one sign-in. Nobody could end the one before from here any more, and notices would come for it.
      if (before && !(before.who && fits(before.who))) ending = Promise.allSettled([endAtServer(mail, before.session, before.server), other?.()]);
      return null;
    } catch (error) { return reason(error); }
  };

  mail.hide();
  const query = new URLSearchParams(search), state = query.get('state'), code = query.get('code');
  if (state !== null) {
    const asked = mail.keeper.asked(mail.world.now(), state);
    clean();
    // It works once, whatever comes of it.
    if (asked) mail.keeper.answered(state);
    const why = !asked || asked.over || asked.alsoFor ? UNASKED : code === null ? NO : await take(code, state, asked.browser);
    if (why) return stop(why);
    // It says that this window can be closed, so that is done before, unless it takes too long.
    if (names.back) { await Promise.race([ending, new Promise((go) => setTimeout(go, 3000))]); over(); mail.gate = { is: 'done' }; mail.changed(); } else if (!await open()) stop(null);
    return;
  }
  clean();
  if (await open()) return;
  if (names.went) stop(names.why ?? null); else await toDeft();
}
