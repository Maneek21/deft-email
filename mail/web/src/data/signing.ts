/** Going to Deft for a sign-in or for one more permission, and coming back. It belongs to `Mail` and works on its fields. */
import { call, Trouble } from './client.ts';
import { Copy, nameOf, type Me } from './copy.ts';
import { door, forgetDoor } from './door.ts';
import { lyingForms } from './forms.ts';
import type { Mail } from './mail.ts';
import type { Place } from './start.ts';
import { LEAVING, secret, type More } from './session.ts';
import { same, type Writing } from './versions.ts';

/** They have signed in anew since, here or in another tab. */
const BEFORE = { text: 'This permission was asked for before the last sign-out, so it was not kept.', fix: 'You can ask for it again at any time.' };
/** One more permission signs nobody in. */
const signedOut = () => new Trouble('sign-in', 'You are signed out, so this permission was not kept.', 'Sign in with Deft, then ask for it again.', 401);
/** What the address in the log was good for is over. */
export const closed = (error: unknown): never => { if (error instanceof Trouble && error.code === 'door-closed') forgetDoor(); throw error; };
/** Gives the address of Deft's own page. The person says yes there and comes back with a code. */
export async function signIn(m: Mail, alsoFor?: More): Promise<string> {
  const browser = secret(), { url } = await m.call('signInStart', { in: { way: 'page', browser, ...(alsoFor ? { alsoFor } : {}) }, door: alsoFor ? null : door() }).catch(closed);
  let state: string | null = null;
  try { state = new URL(url).searchParams.get('state'); } catch { /* the server knows it */ }
  m.keeper.ask(state, browser, m.world.now(), alsoFor, alsoFor ? m.session?.who ?? null : null);
  return url;
}
export async function finish(m: Mail, code: string, state: string): Promise<boolean> {
  const asked = m.keeper.asked(m.world.now(), state);
  if (!asked || asked.over) return false;
  m.keeper.answered(state);
  const known = m.keeper.locked();
  try {
    const { session, until } = await m.call('signInFinish', { in: { code, state, browser: asked.browser } }).catch(closed);
    // One more permission is for the same person, so the copy on this device is still theirs, also when the server can not be asked right now.
    const kept = asked.alsoFor ? m.kept() : null;
    // Signed out in another page while the server was asked. It ends what it has just given, with the rest of that sign-in.
    if (asked.alsoFor && !kept) throw signedOut();
    const same = kept?.who && (!asked.who || nameOf(kept.who) === nameOf(asked.who)) ? kept : null;
    m.keeper.begin(session, until, m.world.now(), same?.who ?? null, same?.name ?? '', state, same?.server);
    return true;
  } catch (error) {
    m.out = { why: known ? 'ended' : 'new', locked: known, problem: error instanceof Trouble ? error : null };
    // One more permission was not given: the session is as good as before.
    if (!asked.alsoFor || !m.kept()) m.phase = 'signed-out';
    m.changed();
    return false;
  }
}

/** Asks with a session that is not the one of this page. */
const beside = (m: Mail, session: string) => ({ fetch: (...args: Parameters<typeof fetch>) => m.world.fetch(...args), session: () => session, heard: () => {} });
export const whose = (m: Mail, session: string): Promise<Me> => call(beside(m, session), 'me');
/** Ends a session at the server and waits for nobody: the page can go in this moment. `server`: the number it goes by, where that is known. */
export async function endAtServer(m: Mail, session: string, server?: string): Promise<void> { await call(beside(m, session), 'signOut', { server: server ?? (await whose(m, session)).server }); }

/** Whether the word that they are leaving lies where the other windows look. A browser without such a place has none that could hear it. */
const told = ({ world }: Mail): boolean => { try { return world.storage?.getItem(LEAVING) !== null; } catch { return true; } };
export async function signOut(m: Mail) {
  const { session: mine } = m;
  m.outElsewhere();
  // The sign-in can have been over by the clock just then. Whoever presses this wants nothing left here all the same.
  const { session, life } = m, who = (session ?? (m.out.why === 'ended' ? mine : null))?.who ?? null, atMost = (what: Promise<unknown>, ms: number) => Promise.race([what.catch(() => {}), new Promise((go) => setTimeout(go, ms))]);
  // What was thrown away goes first: without a session nothing can be deleted.
  await atMost(m.drafts.dropNow(), 2000);
  if (life !== m.life) return;
  // The server ends the stream too, and says so. That is not a session that ran out, here or in another page.
  m.leaving = true;
  // What they had begun goes first. Where the browser is full, that makes room for the word to the other windows.
  if (who) m.keeper.forgetWords(nameOf(who));
  if (!m.foreign()) {
    m.keeper.leaving();
    // It still had no room. Then they hear it by the session that is gone, and before the server tells them that it is over.
    if (!told(m)) { m.keeper.forget(); m.keeper.leaving(); }
  }
  m.stream?.stop();
  const over = () => life !== m.life;
  // The call never answers when another tab has heard of the end first and has put this one out with it.
  try { await Promise.race([atMost(m.call('signOut'), 3000), new Promise<void>((go) => { const stop = m.subscribe(() => { if (over()) { stop(); go(); } }); })]); } finally { m.leaving = false; }
  // What is kept here goes all the same.
  if (over()) { if (who) { m.keeper.forgetWords(nameOf(who)); await (await Copy.open(who, m.world.indexedDB)).wipe(); } return; }
  await m.wipe('by-hand', null, who);
}

/** A code in the address is the answer to a sign-in this browser asked for. */
export async function comeBack(mail: Mail, place: Place): Promise<void> {
  const query = new URLSearchParams(place.search), code = query.get('code'), state = query.get('state');
  const asked = state && mail.keeper.asked(mail.world.now(), state);
  if (state && asked) {
    place.clean();
    if (asked.alsoFor && (asked.over || !mail.kept())) {
      mail.keeper.answered(state);
      if (!mail.kept()) return mail.leave(asked.over ? 'by-hand' : 'new', signedOut());
      // Somebody has signed in since.
      place.said?.(BEFORE);
      return mail.enter();
    }
    // Somebody who is signed in and was asked for one more permission stays signed in, whatever Deft says.
    const more = asked.alsoFor !== undefined;
    if (!code) {
      mail.keeper.answered(state);
      if (!more) return mail.leave('new', { text: 'Deft did not sign you in.', fix: 'Try again, or ask an admin of your workspace.' });
      place.said?.({ text: 'Deft did not give the permission.', fix: 'Nothing was saved. You can ask again at any time.' });
    } else if (!(await mail.finish(code, state))) {
      if (!more || !mail.kept()) return;
      const no = mail.out.problem;
      place.said?.(no instanceof Trouble && no.code === 'sign-in' ? BEFORE : no ?? { text: 'Deft did not give the permission.', fix: 'Try again.' });
    }
  }
  await mail.enter();
}

export async function unsentAll(m: Mail): Promise<{ drafts: number; presses: number; open: number; /** Forms with something typed, in other tabs or in none. */ forms: number }> {
  const { visit } = m, who = m.session?.who, kept = await m.copy?.unsent(), held = who ? await m.world.tabs?.held().catch(() => []) ?? [] : [];
  // What came back after a sign-in and waits for its turn, or can not stand in its form any more.
  const lying = m.copy ? await lyingForms(m.copy, await m.open_()) : 0;
  if (visit !== m.visit) return { drafts: 0, presses: 0, open: 0, forms: 0 };
  const forms = held.reduce((sum, one) => { const [, tab, n, whose] = /^typed (\S+) (\d+) (.*)$/s.exec(one) ?? []; return tab && tab !== m.name && whose === nameOf(who!) ? sum + Number(n) : sum; }, lying);
  const risky = new Set<string>([m.name]), others = held.reduce((sum, one) => { const [, tab, n, whose] = /^risk (\S+) (\d+) (.*)$/s.exec(one) ?? []; if (!tab || tab === m.name || whose !== nameOf(who!)) return sum; risky.add(tab); return sum + Number(n); }, 0);
  // What another tab is still bringing into the store: it left a copy of its words (`leaveWords`), and that goes with the sign-out too. What is saved with the very same words is not at risk.
  const coming = who ? m.keeper.words<Writing>(nameOf(who)).flatMap(([tab, all]) => (risky.has(tab) ? [] : all.filter((one) => { const here = m.drafts.all.get(m.drafts.all.now(one.id)); return !here || here.unsaved || !same(here.body, one.body); }).map((one) => one.id))) : [];
  return { drafts: new Set([...m.drafts.unsaved().filter((id) => m.drafts.isMine(id)), ...[...kept?.drafts ?? [], ...coming].map((id) => m.drafts.all.now(id))]).size + others, presses: new Set([...m.waiting.map((one) => one.n), ...kept?.presses ?? []]).size, open: new Set([...m.unsure.map((one) => one.n), ...kept?.open ?? []]).size, forms };
}
