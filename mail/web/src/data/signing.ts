/** Going to Deft for a sign-in or for one more permission, and coming back. It belongs to `Mail` and works on its fields. */
import { Trouble } from './client.ts';
import { nameOf } from './copy.ts';
import type { Mail } from './mail.ts';
import type { Place } from './start.ts';
import { secret } from './session.ts';

/** Gives the address of Deft's own page. The person says yes there and comes back with a code. */
export async function signIn(m: Mail, way: 'page' | 'frame', alsoFor?: 'files' | 'events'): Promise<string> {
  const browser = secret(), { url } = await m.call('signInStart', { in: { way, browser, ...(alsoFor ? { alsoFor } : {}) } });
  let state: string | null = null;
  try { state = new URL(url).searchParams.get('state'); } catch { /* the server knows it */ }
  m.keeper.ask(state, browser, m.world.now(), alsoFor, alsoFor ? m.session?.who ?? null : null);
  return url;
}
export async function finish(m: Mail, code: string, state: string): Promise<boolean> {
  const asked = m.keeper.asked(m.world.now(), state);
  if (!asked) return false;
  m.keeper.answered(state);
  const known = m.keeper.locked();
  try {
    const { session, until } = await m.call('signInFinish', { in: { code, state, browser: asked.browser } });
    // One more permission is for the same person, so the copy on this device is still theirs, also when the server can not be asked right now.
    const kept = asked.alsoFor ? m.kept() : null, same = kept?.who && (!asked.who || nameOf(kept.who) === nameOf(asked.who)) ? kept : null;
    m.keeper.begin(session, until, m.world.now(), same?.who ?? null, same?.name ?? '', state);
    return true;
  } catch (error) {
    m.out = { why: known ? 'ended' : 'new', locked: known, problem: error instanceof Trouble ? error : null };
    // One more permission was not given: the session is as good as before.
    if (!asked.alsoFor || !m.kept()) m.phase = 'signed-out';
    m.changed();
    return false;
  }
}

export async function signOut(m: Mail) {
  m.outElsewhere();
  const { session, life } = m, who = session?.who ?? null, atMost = (what: Promise<unknown>, ms: number) => Promise.race([what.catch(() => {}), new Promise((go) => setTimeout(go, ms))]);
  // What was thrown away goes first: without a session nothing can be deleted.
  await atMost(m.drafts.dropNow(), 2000);
  if (life !== m.life) return;
  // The server ends the stream too, and says so. That is not a session that ran out, here or in another page.
  m.leaving = true; if (!m.foreign()) m.keeper.leaving();
  m.stream?.stop();
  try { await atMost(m.call('signOut'), 3000); } finally { m.leaving = false; }
  if (life !== m.life) return;
  await m.wipe('by-hand', null, who);
}

/** A code in the address is the answer to a sign-in this browser asked for. */
export async function comeBack(mail: Mail, place: Place): Promise<void> {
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

export async function unsentAll(m: Mail): Promise<{ drafts: number; presses: number }> {
  const { visit } = m, who = m.session?.who, kept = await m.copy?.unsent(), held = who ? await m.world.tabs?.held().catch(() => []) ?? [] : [];
  if (visit !== m.visit) return { drafts: 0, presses: 0 };
  const others = held.reduce((sum, one) => { const [, tab, n, whose] = /^risk (\S+) (\d+) (.*)$/s.exec(one) ?? []; return tab && tab !== m.name && whose === nameOf(who!) ? sum + Number(n) : sum; }, 0);
  return { drafts: new Set([...m.drafts.unsaved().filter((id) => m.drafts.isMine(id)), ...(kept?.drafts ?? []).map((id) => m.drafts.all.now(id))]).size + others, presses: new Set([...m.waiting.map((one) => one.n), ...kept?.presses ?? []]).size };
}
