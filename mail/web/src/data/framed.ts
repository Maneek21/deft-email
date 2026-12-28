/** The start inside a frame in Deft. What the two pages say to each other is in frame.ts. */
import { around, Frame, type Now, type Windows } from './frame.ts';
import type { Who } from './copy.ts';
import type { Mail } from './mail.ts';
import { same } from './names.ts';
import { endAtServer } from './signing.ts';

/** In milliseconds. `patience`: so long Deft is asked who is there. `every`, `atMost`: how often, and for how long, the sign-in is looked for. `back`: so long after the person is back it may still come. */
export const PACE = { ask: 400, patience: 10_000, every: 2000, atMost: 600_000, back: 5000 };
export type Around = { /** The address of Deft, as the server has written it into the page. */ deft: string; /** The browser says that Deft lies on another site. */ apart: boolean; windows: Windows; lookLike: (dark: boolean) => void; visible: () => boolean; /** The notices of this person end on this device, until they are back. */ silent: () => Promise<unknown>; /** The person was at another place of Deft and is back. Not every Deft gives the keyboard with it, so the page may not hear of it by itself. */ here?: () => void; pace?: Partial<typeof PACE> };

/** Nothing of the mail is shown until Deft has said who is there and the sign-in that is kept here is that person's, in that workspace. The one of somebody else is left alone. */
export function startInFrame(mail: Mail, { deft, apart, windows, lookLike, visible, silent, here, pace }: Around): Frame | null {
  const { ask, patience, every, atMost, back } = { ...PACE, ...pace }, words = (text: string, fix: string) => { mail.gate = { is: 'said', said: { text, fix } }; mail.hide(); };
  mail.hide();
  if (!deft) { words('Deft does not answer.', 'Open Email from the menu in Deft.'); return null; }
  const frame = around.frame = new Frame(deft, windows);
  let answered = false;
  /** Deft may begin to listen after this page is there, so it is said until there is an answer. `not`: when none has come. */
  const call = (say: 'ready' | 'own', not?: () => void) => {
    const begun = Date.now(), again = setInterval(() => { if (!answered && Date.now() - begun < patience) { frame.say({ say }); return; } clearInterval(again); if (!answered) not?.(); }, ask);
    frame.say({ say });
  };
  // A sign-in would not hold here.
  if (apart) { words('Email opens in its own window.', 'Deft and Email have addresses that a browser takes for two sites.'); call('own'); return frame; }

  let now: Now | null = null, /** Goes up with everybody who comes and goes. */ turn = 0, entering = false, /** A sign-in that turned out to be somebody else's. */ stranger = '', pressed = false;
  let clock: ReturnType<typeof setInterval> | undefined, until = 0, soon: ReturnType<typeof setTimeout> | undefined;
  const fits = (who: Who) => now !== null && same(who, now);
  const rest = () => { clearInterval(clock); clearTimeout(soon); clock = undefined; pressed = false; };
  const wait = () => { until = Date.now() + atMost; clock ??= setInterval(() => { if (Date.now() > until) { clearInterval(clock); clock = undefined; } else void look(); }, every); };
  /** The way to sign in, or the way out of a browser that keeps this page apart. */
  const show = (is: 'sign-in' | 'apart') => {
    if (!now || mail.gate?.is === is) return;
    mail.gate = { is, names: now, said: is === 'sign-in' && mail.out.why === 'refused' ? { text: 'You cannot use Email here any more.', fix: 'Deft no longer lets you in.' } : null, pressed: () => { pressed = true; wait(); }, again: () => { pressed = false; show('sign-in'); void look(); } };
    if (mail.is('signed-out')) mail.changed(); else mail.hide();
    wait();
  };
  /** Reads the sign-in anew, and goes on only when it is theirs. */
  const look = async (): Promise<void> => {
    if (!now || entering || mail.is('in')) return;
    const kept = mail.kept(), mine = turn;
    if (!kept || kept.session === stranger || (kept.who && !fits(kept.who))) { if (mail.gate?.is !== 'apart') show('sign-in'); return; }
    entering = true; mail.gate = null;
    await mail.enter(fits);
    if (mine !== turn) return;
    entering = false;
    if (mail.is('in')) return rest();
    if (mail.is('asking')) stranger = kept.session;
    show('sign-in');
  };
  /** The person is here again. When they have been away to sign in, it is there in a moment, or this browser keeps it where this page does not see it. */
  const returned = () => {
    void look();
    if (!pressed) return;
    clearTimeout(soon);
    soon = setTimeout(() => { if (pressed && now?.shown && visible() && mail.gate) { pressed = false; show('apart'); } }, back);
  };
  const another = (next: Now | null) => { now = next; turn++; entering = false; stranger = ''; rest(); };

  frame.onNow = (next) => {
    const was = now;
    answered = true;
    lookLike(next.look === 'dark');
    if (!was || was.person !== next.person || was.workspace !== next.workspace) { another(next); mail.gate = null; mail.hide(); void look(); } else now = next;
    if ((was?.shown ?? true) === next.shown) return;
    mail.seen(next.shown);
    if (next.shown) { returned(); if (was) here?.(); }
  };
  frame.onOut = () => {
    answered = true;
    const kept = mail.kept(), first: Promise<unknown>[] = [];
    // It ends like a session that ran out: what is not with the server yet stays here, locked.
    if (kept?.who && fits(kept.who)) {
      const server = mail.me?.server ?? kept.server, ending = endAtServer(mail, kept.session, server);
      // A server whose number is not known yet is asked for it before.
      if (!server) first.push(ending); else void ending.catch(() => {});
      if (mail.session) mail.leave('ended'); else { mail.keeper.over(); mail.keeper.lock({ who: kept.who, name: kept.name, unsent: 0 }); mail.keeper.forget(); }
      first.push(silent());
    }
    another(null);
    mail.gate = { is: 'said', said: { text: 'You are signed out of Deft.', fix: 'Sign in there, and your mail comes back.' } };
    if (mail.is('signed-out')) mail.changed(); else mail.hide();
    // Deft takes this page away at that word, or after a second.
    void Promise.allSettled(first).then(() => frame.say({ say: 'gone' }));
  };
  mail.onLocked = () => { turn++; entering = false; mail.gate = null; show('sign-in'); };
  for (const what of ['storage', 'focus'] as const) windows.self.addEventListener(what, () => { if (what === 'focus') returned(); else void look(); });
  windows.self.addEventListener('visibilitychange', () => { if (visible()) returned(); });

  call('ready', () => words('Deft does not answer.', 'Open Email from the menu in Deft.'));
  return frame;
}
