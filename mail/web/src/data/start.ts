/** Opens the mail: at its own address, or inside a frame in Deft. */
import { Parent, type Now, type Windows } from './frame.ts';
import type { Who } from './copy.ts';
import type { Mail } from './mail.ts';
import { Trouble } from './client.ts';

export type Place = { search: string; clean: () => void; go: (url: string) => void; /** Deft did not give one more permission. The mail is open all the same. */ said?: (problem: { text: string; fix: string | null }) => void };

/** At its own address. A code in the address is the answer to a sign-in this browser asked for. */
export async function start(mail: Mail, place: Place): Promise<void> {
  const query = new URLSearchParams(place.search), code = query.get('code'), state = query.get('state');
  if (state && mail.asked(state)) {
    place.clean();
    // Somebody who is signed in and was asked for one more permission stays signed in, whatever Deft says.
    const more = mail.kept() !== null && mail.keeper.asked(mail.world.now(), state)?.alsoFor !== undefined;
    if (!code) {
      mail.keeper.answered(state);
      if (!more) return mail.leave('new', { text: 'Deft did not sign you in.', fix: 'Try again, or ask an admin of your workspace.' });
      place.said?.({ text: 'Deft did not give the permission.', fix: 'Nothing was saved. You can ask again at any time.' });
    } else if (!(await mail.finish(code, state))) {
      if (!more) return;
      place.said?.(mail.out.problem ?? { text: 'Deft did not give the permission.', fix: 'Try again.' });
    }
  }
  await mail.enter();
}
export async function signIn(mail: Mail, place: Place): Promise<void> { place.go(await mail.signIn('page')); }

/** Deft's own address as this page knows it: written into the page by the server, or from the last time, or from where a sign-in goes. */
export async function addressOf(mail: Mail, written: string | null): Promise<string> {
  const known = written || mail.kept()?.who?.deft || new URL(await mail.signIn('frame')).origin;
  return new URL(known).origin;
}

/** In a frame. Nothing of the mail is shown until Deft and the session name the same person in the same workspace. */
export async function startInFrame(mail: Mail, deft: string, windows: Windows, patience?: number): Promise<Parent | null> {
  const parent = new Parent(deft, windows), same = (who: Who, now: Now) => now !== null && who.person === now.person && who.workspace === now.workspace;
  let turn = 0, current: Now = null, silent = true;
  const enter = async (now: Now) => {
    const mine = ++turn, kept = mail.kept();
    current = now;
    if (mail.phase === 'in' && kept?.who && same(kept.who, now)) return;
    mail.hide();
    if (!now) return mail.hide('You are signed out of Deft.', 'Sign in there, and your mail comes back.');
    if (kept && (!kept.who || same(kept.who, now))) { silent = true; await mail.enter((who) => same(who, current)); return; }
    if (kept) mail.leave('new');
    mail.hide();
    try {
      const url = await mail.signIn('frame'), state = new URL(url).searchParams.get('state') ?? '', code = await parent.signIn(url, state, patience);
      if (mine !== turn) return;
      if (!code) return mail.leave('new', { text: 'Deft did not sign you in to Email.', fix: 'Try again.' });
      if (!(await mail.finish(code, state)) || mine !== turn) return;
      await mail.enter((who) => same(who, current));
      if (mine === turn && mail.is('signed-out')) mail.leave('new', { text: 'Deft and Email do not name the same person.', fix: 'Open the page again in Deft.' });
    } catch (error) { if (mine === turn) mail.leave('new', error instanceof Trouble ? error : { text: 'Deft did not sign you in to Email.', fix: 'Try again.' }); }
  };
  parent.onNow = (now) => void enter(now);
  // A session that ran out is asked for again once without a word. After that the person presses.
  mail.onLocked = () => { if (mail.out.why === 'ended' && silent) { silent = false; void enter(current); } };
  mail.signInAgain = () => void enter(current);
  mail.hide();
  if (await parent.who(patience)) return parent;
  mail.hide('Deft does not answer.', 'Open Email from the menu in Deft.');
  return null;
}
