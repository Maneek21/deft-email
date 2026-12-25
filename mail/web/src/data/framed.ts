/** The start inside a frame in Deft. What the two pages say to each other is in frame.ts. */
import { Trouble } from './client.ts';
import type { Who } from './copy.ts';
import { Parent, type Now, type Windows } from './frame.ts';
import type { Mail } from './mail.ts';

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
