/**
 * What was pressed goes out from here: one after the other, once, whatever tab it was pressed in, and only as far as it is known that it may. It belongs to `Mail` and works on its fields;
 * it is a file of its own because the first picture does not need it.
 */
import type { Out } from './routes.ts';
import type { DeftLink, Note, Outgoing } from '../../../shared/types.ts';
import { load, Trouble, type Ask } from './client.ts';
import { answer as got } from './copy.ts';
import { noteBack } from '../deft/notes.ts';
import type { Became, Mail } from './mail.ts';
import { named, same } from './versions.ts';
import { ELSEWHERE, laneOf, makes, many, OPEN, pressOf, sends, type Lane, type Pressed, type Saw, type SendRequest, type Waiting } from './waiting.ts';

export { noteBack };
/** Pressed this long ago, the world may have moved on, whether the line was gone or only seemed to be there. */
const OLD_PRESS = 60_000;
/** For so long an answer proves the line. */
const PROVED = 5000;
/** What it is about. Two things about the same go in their order; everything else does not wait for one that has to. */
const about = ({ what }: Waiting): string[] => (what.is === 'act' ? [what.id, ...what.threads.map((one) => one.id)] : what.is === 'undo' ? [what.id, ...Object.keys(what.back)] : what.is === 'send' ? [what.draft] : 'id' in what.ask.at ? [what.ask.at.id] : []);
/** The first one that may go now. */
function nextOf(m: Mail, all: Waiting[]): Waiting | undefined {
  const now = Date.now(), held = new Set<string>();
  return all.find((one) => { const names = about(one), free = (m.aside.get(one.n) ?? 0) <= now && !names.some((name) => held.has(name)); if (!free) names.forEach((name) => held.add(name)); return free; });
}
/** The presses for Deft that were asked once more because their thing was there already. */
const more = new WeakMap<Mail, Set<number>>(), onceMore = (m: Mail) => { const all = more.get(m) ?? new Set<number>(); more.set(m, all); return all; };
/** True when this send's unsaved draft is not safely written down on this device yet. */
const unkept = (m: Mail, draft: string) => { const id = m.drafts.all.now(draft); return m.drafts.pending().some((one) => one.id === id); };
export async function runLane(m: Mail, lane: Lane): Promise<void> {
  const mine = () => m.waiting.filter((one) => laneOf(one) === lane), again = (ms: number) => { clearTimeout(m.retry[lane]); m.retry[lane] = setTimeout(() => void runLane(m, lane), ms); };
  if (m.running.has(lane) || !mine().length) return;
  m.running.add(lane);
  clearTimeout(m.retry[lane]);
  const { life } = m, soon = m.world.hurry ? 5 : 1500;
  try {
    // Without a line nothing is taken, so that it can be stopped in every page. When it is back, this runs again.
    while (life === m.life && m.phase === 'in' && m.session && !m.restoring && m.line.up) {
      const all = mine(), next = nextOf(m, all);
      if (!next) { if (all.length) again(Math.max(5, Math.min(...all.flatMap((one) => m.aside.get(one.n) ?? [])) - Date.now())); return; }
      // The store may have given it another number.
      await m.keeping.get(next.n);
      if (life !== m.life) return;
      const one = m.waiting.find((x) => pressOf(x.what) === pressOf(next.what));
      if (!one) continue;
      // In one step with a look at it: it may have been stopped or done in another page.
      const is = await claim(m, one.n);
      // Signed out meanwhile: what waited belongs to that session and not to the next one.
      if (life !== m.life) return;
      if (is === 'busy') { m.aside.set(one.n, Date.now() + soon); continue; }
      try {
        if (is === 'gone') {
          // Another page has seen to it. What became of a mail is asked, and until then it is not known here.
          const out = one.what.is === 'send' ? await became(m, one.what) : null;
          if (life !== m.life) return;
          m.waiting = m.waiting.filter((x) => x.n !== one.n); m.lay(); m.changed();
          if (out) answered(m, one, out); else m.tell_(one.n, ELSEWHERE);
          continue;
        }
        const answer = await doIt(m, one);
        if (life !== m.life) return;
        m.tries[lane] = 0;
        if (lane === 'mail') m.waitsForDeft(false);
        // As it is now: its thread can have been joined with another one meanwhile.
        const now = m.waiting.find((x) => x.n === one.n) ?? one;
        m.finish_(now);
        answered(m, now, answer);
      } catch (error) {
        if (life !== m.life) return;
        // Stopped by the person while it got ready, here or in another page.
        const now = m.waiting.find((x) => x.n === one.n);
        if (!now) { m.tries[lane] = 0; continue; }
        if (!(error instanceof Trouble)) throw error;
        if (error.code === 'server-restored') return;
        if (error.code === 'busy') { m.aside.set(one.n, Date.now() + soon); continue; }
        // Deft was certainly not asked when the server says that it is away, and nobody was when a part of this page did not come. Any other silence leaves it open what was done.
        const lacks = error.code === 'not-loaded', tried = now.tried || (error.passing && error.code !== 'deft-away' && !lacks), left = sends(one) && now.left;
        if (tried || is === 'gone') { m.waiting = m.waiting.map((x) => (x.n === one.n ? { ...x, tried: true, ...(is === 'gone' ? { left: true } : {}) } : x)); m.changed(); }
        if (error.passing && error.silent) { void m.copy?.release(one.n, m.name, tried); if (m.line.up) again(m.wait(m.tries[lane]++)); return; }
        // Nothing is taken from this person until Deft can be asked again, so nothing is lost by waiting for it.
        if (lane === 'mail' && error.code === 'deft-away') { m.waitsForDeft(true); void m.copy?.release(one.n, m.name, tried); again(m.wait(m.tries[lane]++)); return; }
        // A server that answers but cannot do it is asked a few times, so that it does not hold up the rest for ever.
        // A mail that has left is asked about for as long as it takes, with growing pauses, and the rest goes on meanwhile. So is a part of this page that does not come: that is no answer to what was pressed.
        // A send whose unsaved draft is not kept on this device yet is given back after a few tries, so its editor can open again before the page is left.
        const unkeptSend = lacks && !left && !now.tried && is !== 'gone' && now.what.is === 'send' && !now.what.request && unkept(m, now.what.draft);
        const n = m.fails.get(one.n) ?? 0, retry = unkeptSend ? n < 5 : left || is === 'gone' || lacks || m.tries[lane] < 5;
        if (error.passing && retry) {
          void m.copy?.release(one.n, m.name, tried);
          m.fails.set(one.n, n + 1);
          if ((left || is === 'gone' || lacks) && n >= 2) { m.tries[lane] = 0; m.aside.set(one.n, Date.now() + m.wait(n)); continue; }
          again(m.wait(m.tries[lane]++));
          return;
        }
        m.tries[lane] = 0;
        // Only Deft itself can say no to something that may have been made before. Where our server refuses the press itself, the same again never helps.
        // Whether the permission is there is looked at before that press is looked for, so without it nobody knows either. With it the same again helps.
        // It can have been made with this key in another window: then it is there, or a line that nobody knows of stands here.
        const known = error.code === 'not-known' || error.code === 'cannot-find', needs = needsOf(m, now, error), before = (key: string) => isThere(m, now, key) || m.unsure.some((x) => !x.open!.no && makes(x)!.in.key === key);
        if (makes(now) && (known || (tried && error.code !== 'deft-said-no') || (needs && before(makes(now)!.in.key)))) {
          // The thing is there by now, but it can have the words of the same card in another window. The same press once more, and the server says so.
          if (now.what.is === 'ask' && now.what.card && isThere(m, now, makes(now)!.in.key) && !onceMore(m).has(now.n)) {
            onceMore(m).add(now.n);
            // It may have been made. So from here on only Deft itself can say that it was not.
            m.waiting = m.waiting.map((x) => (x.n === one.n ? { ...x, tried: true } : x)); void m.copy?.release(one.n, m.name, true);
            continue;
          }
          const anew = error.code === 'cannot-find' || (!known && !error.passing && !needs);
          const hears = m.answers_.has(now.n), { in: asked } = makes(now)!, there = lose(m, now, known ? { text: error.text, fix: error.fix, ...(anew ? { anew } : {}) } : anew ? { text: 'Email can not ask Deft for this once more.', fix: 'Look there. If it is missing, make it anew.', anew } : { text: 'Email gave no clear answer, so nobody knows whether this was saved in Deft.', fix: 'Look in Deft, or try the same once more.' });
          if (needs && !there) m.onSay({ text: error.text, fix: error.fix, needs });
          // Whoever pressed it was on another page, or before a reload: nobody waits for the answer, so it is said here.
          else if (!there && !hears) m.onSay({ text: `Nobody knows whether ${'title' in asked ? `“${asked.title}”` : 'a file'} was saved in Deft.`, fix: 'It stands above the mail, with what you can do.' });
          m.changed(); continue;
        }
        refused(m, now, unkeptSend ? new Trouble('not-loaded', 'Not sent yet. Try sending again when Email has loaded.', null, error.status) : error, tried);
      }
    }
  } finally { if (life === m.life) m.running.delete(lane); }
}
/** Takes a waiting thing for this page. A browser that keeps nothing has no other page. */
async function claim(m: Mail, n: number, leaves = false, request?: SendRequest): Promise<'mine' | 'gone' | 'busy'> {
  const kept = await (m.keeping.get(n) ?? true), is = kept ? await m.copy?.claim(n, m.name, m.world.now(), leaves, request, await m.open_()) ?? null : null;
  if (is === 'gone' || is === 'busy') return is;
  // What another page has asked for before counts, and not what this one would ask for.
  const asked = is?.what.is === 'send' ? is.what.request : request;
  if (is?.tried || leaves || asked) { m.waiting = m.waiting.map((one) => (one.n === n ? { ...one, ...(is?.tried ? { tried: true } : {}), ...(leaves || is?.left ? { left: true } : {}), ...(asked && one.what.is === 'send' ? { what: { ...one.what, request: asked } } : {}) } : one)); m.changed(); }
  return 'mine';
}
async function doIt(m: Mail, { n, what, server, offline, at }: Waiting): Promise<unknown> {
  // The first try counts: what was heard since then is newer than any answer. When that try was made in a page that is closed, everything heard here is.
  if (!m.asked_.has(n)) m.asked_.set(n, m.waiting.some((one) => one.n === n && (one.tried || one.left)) ? { beat: 0, drafts: 0, rows: 0 } : { beat: m.beat, drafts: m.drafts.asking(), rows: m.book.asking() });
  switch (what.is) {
    case 'act': return m.call('act', { in: { id: what.id, threads: what.threads.map(({ id, seen }) => ({ id, seen })), ...what.do }, server });
    case 'undo': return m.call('undo', { at: { id: what.id }, server });
    case 'ask': {
      // What goes out as mail must prove the line first, so that it can be stopped for as long as nothing left.
      if (sends({ what })) { if (!m.waiting.find((one) => one.n === n)?.left) await prove(m); await leaves(m, n); }
      return m.call(what.ask.name, { at: what.ask.at, in: what.ask.in, server } as Ask<typeof what.ask.name>);
    }
    case 'send': {
      await m.draftsHere();
      const old = m.waiting.find((one) => one.n === n)?.what, asked = (old?.is === 'send' ? old.request : undefined) ?? await ready(m, n, what, offline, at);
      if (!('in' in asked)) return asked;
      // The same request, word for word. Only when it was pressed is added once that is long ago, so that nobody is surprised by a mail of the day before.
      const ask = asked.in.pressedAt === undefined && m.world.now() - at > OLD_PRESS ? { ...asked.in, pressedAt: at } : asked.in;
      try { return await m.call('send', { at: { id: asked.draft }, server, in: ask }); }
      catch (error) {
        // This press made no mail, and the draft is not there. It can have gone out by another one.
        const out = error instanceof Trouble && error.status === 404 ? await became(m, what) : null;
        if (out) return out;
        // A mailbox that was taken away takes the news of its mail along. What was asked before may have gone.
        const box = what.saw?.body.mailbox, tried = m.waiting.find((one) => one.n === n)?.tried;
        if (tried && box && error instanceof Trouble && error.status === 404 && !(await m.askMe()).mailboxes.some((one) => one.id === box)) throw new Trouble('nobody-knows', 'Nobody can say here whether your mail was sent. The mailbox was taken away meanwhile.', 'Look in its Sent folder, or ask the person.', 404);
        throw error instanceof Trouble && error.status === 404 ? new Trouble('gone', 'Not sent. The draft was deleted.', null, 404) : error;
      }
    }
  }
}
/** Gets a draft ready to leave, and writes down exactly what is asked of the server. Nothing goes when it is another mail by now than the one that was seen. */
async function ready(m: Mail, n: number, what: Extract<Pressed, { is: 'send' }>, offline: boolean, at: number): Promise<SendRequest | Outgoing> {
  // Not in the head of this file: when that part did not come, only this one may be asked for once more.
  // No file goes up without `saving.ts`. Whoever waited for the files then would hold up the rest for as long as that takes.
  if (m.uploads.of(what.draft).length) { const [{ filesReady }] = await Promise.all([load(() => import('./upload.ts')), load(() => import('./saving.ts'))]); await filesReady(m.uploads, what.draft); }
  m.drafts.tidy(what.draft);
  await m.catchUp();
  const saved = await m.drafts.save(what.draft);
  await prove(m);
  const one = m.drafts.all.get(what.draft);
  if (saved === 'gone' || !one?.draft || m.drafts.isGone(one.draft.id)) { const out = await became(m, what); if (out) return out; throw new Trouble('gone', 'Not sent. The draft was deleted.', null, 404); }
  // Whoever saved it, and whenever: as long as there is another version, the person chooses.
  if (saved === 'two' || m.drafts.twins(one.id).length) throw new Trouble('two-drafts', 'Not sent. This draft was also changed somewhere else.', 'Both are kept in Drafts. Choose one, then send it.', 409);
  // A warning that was not on the screen when Send was pressed: the person reads it first, and decides.
  if (one.mayHaveGone && (what.saw?.warning === undefined ? !what.sure : what.saw.warning !== one.mayHaveGone)) throw new Trouble('may-have-gone', `Not sent. ${one.mayHaveGone}`, null, 409);
  const other = what.saw ? differs(what.saw, m.sees(one), { ...one.names, ...Object.fromEntries(m.uploads.names) }) : null;
  if (other) throw new Trouble('changed', other === 'signature' ? 'Not sent. The signature of this mailbox was changed after you pressed Send.' : other === 'words' ? 'Not sent. This draft was changed after you pressed Send.' : `Not sent. ${other.file} is not in it any more.`, typeof other === 'object' ? 'Add it again, then send it.' : 'Look at it, then send it.', 409);
  if (one.unsaved) throw new Trouble('busy', '', null, 409);
  const request: SendRequest = { draft: one.draft.id, in: { revision: one.draft.revision, key: what.key, ...(what.goAt ? { at: what.goAt } : {}), ...(offline || m.world.now() - at > OLD_PRESS ? { pressedAt: at } : {}), ...(what.seen !== null ? { seen: what.seen } : {}), ...(what.sure ? { sureItDidNotGo: true } : {}), ...(what.people ? { people: what.people } : {}), ...(typeof what.saw?.signature === 'string' ? { signature: what.saw.signature } : {}), zone: Intl.DateTimeFormat().resolvedOptions().timeZone } };
  await leaves(m, n, request);
  const now = m.waiting.find((x) => x.n === n)?.what;
  return (now?.is === 'send' ? now.request : undefined) ?? request;
}
/** Until here everything can be stopped. So the line is asked first whether it is there, unless it has just said so. */
async function prove(m: Mail) {
  if (m.line.up && !m.stale && m.world.now() - m.heardAt < PROVED) return;
  const { life } = m, me = await m.askMe();
  if (life === m.life && m.me?.server === me.server) m.take(me);
}
/** What became of the mail of a draft, whichever press it went with. */
async function became(m: Mail, { draft, request }: Extract<Pressed, { is: 'send' }>): Promise<Outgoing | null> {
  const ids = new Set([request?.draft, m.drafts.all.get(draft)?.draft?.id, ...m.drafts.all.every(draft)]);
  return (await m.call('outgoing')).outgoing.find((one) => ids.has(one.draft) && !one.closed && one.state !== 'refused') ?? null;
}
/** Written down before it leaves: also after a reload nobody may believe that it can still be stopped here. */
async function leaves(m: Mail, n: number, request?: SendRequest) {
  const { life } = m, is = m.waiting.some((one) => one.n === n) ? await claim(m, n, true, request) : 'gone';
  if (is === 'mine') return;
  // Its files took their time, and another page has stopped it or is at it meanwhile.
  if (is === 'gone' && life === m.life) m.waiting = m.waiting.filter((one) => one.n !== n);
  throw new Trouble(is === 'busy' ? 'busy' : 'stopped', '', null, 409);
}
function answered(m: Mail, one: Waiting, answer: unknown) {
  const { n, what } = one, asked = m.asked_.get(n) ?? { beat: m.beat, drafts: m.drafts.asking(), rows: m.book.asking() };
  m.asked_.delete(n);
  if (what.is === 'act' || what.is === 'undo' || (what.is === 'ask' && what.ask.name === 'putBack')) {
    const done = answer as Out<'act'>, rows = m.book.still(m.stay(done.rows), asked.rows), not = done.threads.filter((one) => !one.ok);
    if (m.book.tell(rows)) m.countAgain();
    void m.copy?.save({ rows }, m.world.now());
    if (not.length) m.onSay({ text: `${not.length === done.threads.length && not.length === 1 ? 'That did not work.' : `${many(not.length, 'thread')} did not change.`} ${not[0]!.text ?? ''}`.trim() });
    if (what.is === 'undo') m.befores.delete(what.id);
    if (what.is === 'act' && done.offer) { if (m.onOffer) m.onOffer(done.offer, what.id); else m.offered = [done.offer, what.id]; }
  } else if (what.is === 'send') {
    const out = answer as Outgoing, now = m.took(out, asked.beat);
    // Taken back or refused by the time the answer is here: the draft is there again, and stays.
    if (!((!now || now.state === 'refused') && m.drafts.isBack(out.draft, asked.drafts))) m.drafts.forget(what.draft);
    answer = now ?? ELSEWHERE;
  } else {
    const { name } = what.ask;
    if (name === 'addNote') m.cameIn({ note: answer as Note });
    if (name === 'answerInvite') answer = m.took(answer as Outgoing, asked.beat) ?? ELSEWHERE;
    if (name === 'settle' && 'outgoing' in (answer as object)) { const { outgoing } = answer as { outgoing: Outgoing }; answer = { outgoing: m.took(outgoing, asked.beat) ?? { ...outgoing, closed: true } }; }
    if (makes({ what }) && what.thread) { const { earlier, ...link } = answer as DeftLink; if (!m.links.has(what.thread)) m.links.set(what.thread, []); m.cameIn({ link }); if (earlier && what.is === 'ask' && what.card) { slower(m, one, answer as DeftLink); return; } }
  }
  m.changed();
  m.tell_(n, answer);
}
/**
 * The same card was open in another window, and that one was quicker: Deft has the thing with the words of that window (`earlier`).
 * What was typed in this one is not there. It stands above the mail as a press of its own, so it can be saved as well.
 */
function slower(m: Mail, one: Waiting, answer: DeftLink) {
  const { n, what } = one, hears = m.answers_.has(n), text = 'An earlier one is there already, without what you typed here.';
  m.tell_(n, answer);
  apart(m, one, text);
  if (!hears) m.onSay({ text: `“${what.is === 'ask' ? what.card!.kept.title : ''}” was not saved in Deft. ${text}`, fix: 'It stands above the mail, with what you can do.' });
  m.changed();
}
/** What was typed on this card stands above the mail, with a key of its own from now on. */
function apart(m: Mail, one: Waiting, text: string) {
  const what = one.what as Extract<Pressed, { is: 'ask' }>, key = crypto.randomUUID(), { instead: _, first: __, ...kept } = what.card!.kept;
  // The old press goes from the store first: otherwise it would lie there beside this one, and go out again after a reload.
  void m.copy?.dropWaiting(one.n);
  lose(m, { ...one, what: { ...what, ask: { ...what.ask, in: { ...what.ask.in, key } }, card: { ...what.card, kept: { ...kept, key, was: kept.key } } } as Pressed }, { text, fix: 'Open it again to save this one as well.', no: true });
}
const FROM_ANOTHER = 'One from another window is there already. What you typed here can be missing in it.';
/** The same wish once more. The server looks for it first. Deft has no key for a file, so there the person says that they have looked. */
export function sameAgain(m: Mail, one: Waiting): Promise<Became> {
  const ask = makes(one)!, { thread, card } = one.what as Extract<Pressed, { is: 'ask' }>;
  // The new row first: whatever happens between the two, one of them lies in the store.
  const work = ask.name === 'keepFile' ? m.make({ ...ask, in: { ...ask.in, key: crypto.randomUUID(), sure: true } }, thread ?? '') : m.make(ask, thread ?? '', card, true);
  m.settled(one);
  return work;
}
/**
 * Deft has the thing of this card now, by this press or by another window. Only the server can say whether it was made with these words: it is asked once more, and makes nothing twice. The same where Deft had refused this one: it can be there since with the very same words.
 * Where another window has seen to this one, it took it out of the store, and nothing is left to do.
 */
export async function elsewhere(m: Mail, one: Waiting) {
  const { life } = m, { storing } = m.uploads;
  // What the store had no room for is not there either, and nobody else can have seen to it.
  const kept = await (m.keeping.get(one.n) ?? true), now = m.unsure.find((x) => pressOf(x.what) === pressOf(one.what));
  // Without the permission for events the server does not say it either, and would only be asked for that again. So a line of which nobody knows stays then, unless another window has seen to it.
  const asks = !now?.open?.no && now?.what.is === 'ask' && now.what.card?.kind === 'event' && m.deft?.eventsAsk;
  // Between the old row and the new one it lies nowhere but here.
  storing.add(one);
  const left = !now || life !== m.life || !kept ? null : asks ? await m.copy?.in(['waiting'], 'readonly', async (store) => { const row = await got(store('waiting').get(now.n)) as Waiting | undefined; return row !== undefined && pressOf(row.what) === pressOf(now.what); }) : await m.copy?.withdraw(now.n, pressOf(now.what));
  storing.delete(one);
  if (!now || life !== m.life || !m.unsure.includes(now)) return;
  // It stands there until the new one has its number: `wait_` goes above it.
  if (left !== false) { if (!asks) void sameAgain(m, now); }
  // Another window with the same line was quicker, and has the words under the same number. That row is not touched.
  else { m.unsure = m.unsure.filter((x) => x !== now); m.changed(); }
}
/** The server said no: what was shown goes back, and the person hears why. */
function refused(m: Mail, one: Waiting, trouble: Trouble, tried = false) {
  const { n, what } = one, { text, fix } = trouble, card = what.is === 'ask' && what.card, needs = needsOf(m, one, trouble);
  m.asked_.delete(n);
  // What was typed for Deft stays above its mail, until the person has seen to it. Where it was made anew, nobody knows of the first one still: the line says both, and it is never only a refusal.
  if (!card) m.finish_(one);
  // It is there all the same, by the stream.
  else if (lose(m, one, card.kept.instead && !isThere(m, one, card.kept.instead) ? { text: 'Email can not ask Deft for the first one any more.', fix: 'Look there. If it is missing, make it anew.', anew: true, again: [text, fix].filter(Boolean).join(' ') } : { text, fix, no: true })) { m.changed(); return; }
  // It may have been done all the same. Then its undo still goes to the server.
  if (what.is === 'act' && !(tried && trouble.passing)) { m.waiting.filter((one) => one.what.is === 'undo' && one.what.id === what.id).forEach((one) => m.finish_(one)); m.befores.delete(what.id); }
  if (what.is === 'send') { const key = what.goAt && m.drafts.all.get(m.drafts.all.now(what.draft))?.key; if (key) m.hours.set(key, what.goAt!); if (trouble.people !== null) m.counted.set(what.draft, trouble.people); m.drafts.known(what.draft); }
  noteBack(m, one);
  m.lay(); m.changed();
  // The action was never done there, so there is nothing to take back.
  if (what.is === 'undo' && trouble.status === 404) { m.tell_(n, null); return; }
  // It can be long ago that it was given, and on another page.
  m.onSay({ text: card ? `${card.kept.instead ? 'The new ' : ''}“${card.kept.title}” was not saved in Deft. ${text}` : text, fix, ...(needs ? { needs } : {}), ...(what.is === 'act' ? { not: [what.id] } : {}) });
  m.tell_(n, null);
}
/** The permission that Deft asks for before it takes this. The cards say so from now on, before Deft is asked for its places again. */
function needsOf(m: Mail, one: Waiting, { code }: Trouble) {
  const need = code === 'needs-files' ? 'files' : code === 'needs-events' ? 'events' : null, ask = makes(one), { what } = one;
  if (need && m.deft) m.deft = { ...m.deft, [need === 'files' ? 'filesAsk' : 'eventsAsk']: true };
  return need && ask && what.is === 'ask' && what.thread ? { for: need, ask, thread: what.thread } as const : null;
}

/** The stream has told of it before, or it stands beside the thread: then it is there. */
const isThere = (m: Mail, { what }: Waiting, key: string) => [...m.came.map((x) => x.link), ...m.beside_(what.is === 'ask' ? what.thread ?? '' : '')].find((link) => link?.key === key);
/** Nobody can say whether it was made, or Deft has refused it (`no`). It is kept with these words, and goes out no more by itself. True: it is there, and nothing is open. */
export function lose(m: Mail, one: Waiting, how: NonNullable<Waiting['open']>): boolean {
  // A certain no is about the key, so an earlier try with it has made nothing either.
  const { taken: _, tried, ...rest } = one, open: Waiting = { ...rest, ...(tried && !how.no ? { tried } : {}), open: how }, { key } = makes(one)!.in;
  m.waiting = m.waiting.filter((x) => x.n !== one.n);
  const there = isThere(m, one, key);
  // Then what is there came from another window. With which words, only the server can say, and it says so when this one is saved again. So it keeps its key, and nothing is made twice.
  if (there && how.no && one.what.is === 'ask' && one.what.card) open.open = { ...how, text: FROM_ANOTHER, fix: 'Open it again to save this one as well.' };
  // With a card nobody knows whose words it has: then it stands above the mail.
  else if (there && !(one.what.is === 'ask' && one.what.card)) { void m.copy?.dropWaiting(one.n); m.tell_(one.n, there); return true; }
  // Two pages can come to this for the same press. Two that were refused with other words are two.
  m.unsure = [...m.unsure.filter((x) => makes(x)!.in.key !== key || (x.open?.no && pressOf(x.what) !== pressOf(one.what))), open];
  m.keepWaiting(open);
  m.tell_(one.n, how.no ? null : OPEN);
  return false;
}

// ── What was seen when Send was pressed ─────────────────────────
type Seen = Pick<Saw, 'body' | 'files' | 'signature'>;
/**
 * Why the draft is not the one that was seen any more, or null when it is. What the page does by itself after the press is no difference: the ids that files get when they are up,
 * a picture that is not in the text any more and is taken out, the revision each file makes.
 */
export function differs(saw: Seen, now: Seen, names: Record<string, string>): 'words' | 'signature' | { file: string } | null {
  const plain = ({ body, files }: Seen) => { const html = named(body.html ?? '', names), all = files.map((one) => ({ ...one, id: names[one.id] ?? one.id })).filter((one) => !one.inline || html.includes(`mail-file:${one.id}`)); return { body: { ...body, html }, files: new Map(all.map((one) => [one.id, one.name])) }; };
  const then = plain(saw), is = plain(now), lost = [...then.files].find(([id]) => !is.files.has(id));
  if (lost) return { file: lost[1] };
  // What the page left open was filled in by the server.
  if (!same({ ...is.body, ...then.body }, is.body, false) || then.files.size !== is.files.size) return 'words';
  return (then.body.signature ?? true) && (saw.signature ?? '') !== (now.signature ?? '') ? 'signature' : null;
}
