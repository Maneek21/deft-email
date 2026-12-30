/**
 * What is read from the server for the threads: the open one, what stands beside it, the pictures of a draft, and the texts that are kept on this device.
 * It belongs to `Mail` and works on its fields; it is a file of its own because the first picture does not need it.
 */
import type { DeftLink, Message, Thread } from '../../../shared/types.ts';
import { begunIn, moveNote } from '../deft/notes.ts';
import { load, Trouble } from './client.ts';
import { answer } from './copy.ts';
import { KEEP_IN_MEMORY, type Mail } from './mail.ts';
import { missing as textsFor } from './tidy.ts';
import { keysOf, pressOf, type Waiting } from './waiting.ts';

const TEXTS = 25;
/** So often the copy is put in order. */
const TIDY = 10 * 60_000;

/** `n`: how often it came older than what is known of it. The server gives an older one on purpose while it cannot fetch a mail, so the pauses grow. */
export async function fetchThread(m: Mail, id: string, n = 0) {
  const key = `thread ${id}`, life = m.life, asked = m.book.asking();
  if (m.loading.has(key) || !m.session) return;
  m.loading.add(key);
  try {
    const thread = await m.call('thread', { at: { id } });
    if (life !== m.life || m.isGone(thread.mailbox)) return;
    // Gone while it was read. When it is on the screen the server is asked again what became of it.
    if (!m.book.still([thread], asked).length) { m.loading.delete(key); if (m.current === id && n < 5) void fetchThread(m, id, n + 1); return; }
    m.put(thread);
    const { messages: _, ...row } = thread;
    m.book.show([row]);
    if (thread.id !== id) { m.drafts.moved(id, thread.id); follow(m, id, thread.id); if (m.current === id) m.current = thread.id; m.onJoined(id, thread.id); m.threads.delete(id); }
    void m.copy?.keepThreads([thread], m.world.now(), true);
    m.changed();
    // It has changed while it was read.
    if (n < 5 && thread.version < (m.book.base.get(thread.id)?.version ?? 0)) setTimeout(() => { if (life === m.life && m.current === thread.id && (m.threads.get(thread.id)?.version ?? 0) < (m.book.base.get(thread.id)?.version ?? 0)) void fetchThread(m, thread.id, n + 1); }, n ? m.wait(n) : 0);
  } catch (error) {
    if (life !== m.life || !(error instanceof Trouble)) return;
    if (error.status === 404) m.threads.delete(id);
    if (!m.threads.has(id)) { m.missing.set(id, error); m.changed(); }
  } finally { m.loading.delete(key); }
}

/** Two threads are one now: what this person has begun beside the first, and what they gave from there, stands beside the other. */
function follow(m: Mail, from: string, to: string) {
  moveNote(m, from, to);
  const moved = (one: Waiting): Waiting => (one.what.is === 'ask' && one.what.thread === from ? { ...one, what: { ...one.what, thread: to } } : one), stands = m.unsure;
  // What still goes out is written down only by the page that has it in hand.
  m.waiting = m.waiting.map(moved); m.unsure = stands.map(moved);
  m.unsure.forEach((one, i) => { if (one !== stands[i]) m.keepWaiting(one); });
}
/** A note was begun beside a thread that is in no list here, or something for Deft stands there. It can be one with another by now, and the server knows both names. */
function lookAfter(m: Mail) {
  const all = new Set([...begunIn(m), ...m.unsure.flatMap(({ what }) => (what.is === 'ask' && what.thread ? [what.thread] : []))]);
  for (const id of all) if (!m.book.base.has(id) && m.missing.get(id)?.status !== 404) void fetchThread(m, id);
}

/** Texts for the inbox, a few at a time while nothing else is going on, so that opening does not wait and works offline. */
export async function fill(m: Mail) {
  if (m.line.up && m.phase === 'in') lookAfter(m);
  if (m.filling || !m.copy) return;
  m.filling = true;
  const life = m.life;
  try {
    await new Promise((go) => setTimeout(go, m.world.hurry ? 0 : 400));
    for (;;) {
      if (life !== m.life || !m.line.up || m.phase !== 'in' || !m.copy) return;
      const { copy } = m, now = m.world.now(), missing = textsFor(copy, m.book.base.values(), now, TEXTS), known = missing.map((id) => m.book.base.get(id)!.version);
      if (!missing.length) break;
      const asked = m.book.asking(), all = m.stay((await m.call('threadsById', { in: { ids: missing } })).threads);
      if (life !== m.life) return;
      const threads = m.book.still(all, asked);
      await copy.keepThreads(threads, now);
      if (life !== m.life) return;
      for (const thread of threads) if (m.threads.size < KEEP_IN_MEMORY || m.threads.has(thread.id)) m.put(thread);
      // What the server does not give, or what the copy does not keep, is not asked for again and again. What came in meanwhile is.
      if (missing.some((id, i) => (copy.texts.get(id) ?? -1) < known[i]!)) break;
      m.changed();
    }
    // The clock of the device can go back too.
    if (Math.abs(m.world.now() - m.trimmedAt) < TIDY) return;
    m.trimmedAt = m.world.now();
    await m.copy?.trim(m.trimmedAt);
  } catch { /* the next event starts it again */ } finally { m.filling = false; }
}

/**
 * What was pressed in a page that was closed before it had left. A page that starts finds it in the store, and so does one that stays open: otherwise nobody would see it, and it would not go out. It looks each time, for a page can have come and gone since the last look.
 * A browser that can not say which pages are open leaves it to the next one that starts.
 */
export async function left(m: Mail) {
  const { life } = m, here = () => [...m.waiting, ...m.unsure], had = here(), open = await m.open_();
  if (!open || m.phase !== 'in') return;
  const all = await m.copy?.in(['waiting'], 'readonly', (store) => answer(store('waiting').getAll()) as Promise<Waiting[]>);
  if (!all || life !== m.life) return;
  const theirs = (one: Waiting) => {
    if (one.by === undefined || one.by === m.name) return false;
    // What is here already is left alone. Only a line that stands here can have been tried again in that page, and has another number there, a higher one when it has its answer already. A no that it has heard makes certain what nobody knows here only when it was heard about this very line, which has left the store then: another press can have been refused for want of the permission. With the same number it is that very line, before the store had heard what became of it.
    const same = [...had, ...here()].filter((x) => pressOf(x.what) === pressOf(one.what)), later = same.every((x) => x.open && (one.open ? x.n < one.n && (x.open.no || !one.open.no || !all.some((y) => y.n === x.n)) : x.n !== one.n));
    // A page that is open sees to its own. Only what it has heard about a line that stands here counts here too.
    return later && (!open.has(one.by) || (!!one.open && same.length > 0));
  };
  if (!all.some(theirs)) return;
  // The words and the files of a mail that goes with it.
  await m.catchUp();
  if (life !== m.life) return;
  const mine = all.filter(theirs);
  for (const old of m.unsure) if (mine.some((one) => pressOf(one.what) === pressOf(old.what))) m.settled(old);
  const sorted = (some: Waiting[]) => some.sort((a, b) => a.n - b.n);
  m.waiting = sorted([...m.waiting, ...mine.filter((one) => !one.open)]); m.unsure = sorted([...m.unsure, ...mine.filter((one) => one.open)]);
  // What is there already was told while nobody held these lines. A page that is open has asked for its own: two that ask because of each other's answers would never end.
  if (mine.some((one) => one.open && !open.has(one.by!))) found(m, [...[...m.links.values()].flat(), ...m.came.flatMap(({ link }) => link ?? [])]);
  m.lay(); m.changed();
  void m.run();
}

/**
 * These are in Deft. What nobody knew about a file is settled. Where another one was made anew for it and was refused, only that is left to say.
 * What was typed on a card can be missing in it, because the same card can have been saved in another window with other words: `elsewhere` in out.ts sees to that.
 */
export function found(m: Mail, links: DeftLink[]) {
  for (const one of m.unsure) {
    const [key, instead] = keysOf(one).map((key) => links.some((link) => link.key === key));
    if (key && one.what.is === 'ask' && one.what.card) void load(() => import('./out.ts')).then((out) => out.elsewhere(m, one)).catch(() => { /* It stands there as it is. */ });
    else if (key) m.settled(one);
    else if (instead && one.open?.again) { const now: Waiting = { ...one, open: { text: one.open.again, fix: null, no: true } }; m.unsure = m.unsure.map((x) => (x === one ? now : x)); m.keepWaiting(now); m.changed(); }
  }
}
export async function beside(m: Mail, id: string) {
  const { life, beat } = m, turn = (m.asks.get(id) ?? 0) + 1;
  m.asks.set(id, turn); m.unasked.delete(id);
  // An answer to an older question comes too late. And what came in since this one was asked is newer than the answer.
  const quiet = async <T>(ask: Promise<T>, take: (one: T) => void) => {
    try { const one = await ask; if (life !== m.life || m.asks.get(id) !== turn) return; take(one); for (const it of m.came) if (it.at > beat) m.put_(it); m.changed(); }
    catch (error) { if (life === m.life && error instanceof Trouble && error.passing) m.unasked.add(id); /* shown as not known */ }
  };
  await Promise.all([
    quiet(m.call('panel', { at: { id } }).then((one) => { m.unknown.delete(id); return one; }, (error: unknown) => { if (life === m.life && error instanceof Trouble && !error.silent && !m.unknown.has(id)) { m.unknown.add(id); m.changed(); } throw error; }), (one) => m.panels.set(id, one)),
    quiet(m.call('notes', { at: { id } }), ({ notes }) => m.notes.set(id, notes)),
    quiet(m.call('links', { at: { id } }), ({ links }) => { m.links.set(id, links); found(m, links); }),
  ]);
}

/** The mail's own pictures: from the copy, or from the server and then into the copy. */
export async function pictures(m: Mail, message: Message, files: string[], show: (file: string, blob: Blob) => void): Promise<void> {
  const missing: string[] = [], { life } = m;
  for (const file of files) { const blob = await m.copy?.picture(message, file); if (life !== m.life) return; if (blob) show(file, blob); else missing.push(file); }
  // A mail of ours can be asked for its files once it lies in the mailbox. It is drawn anew then.
  if (!missing.length || (message.outgoing && message.id.endsWith(`.${message.outgoing.id}`))) return;
  const { files: addresses } = await m.call('addresses', { at: { id: message.id }, in: { outside: false } });
  await Promise.all(missing.map(async (file) => {
    if (!addresses[file]) return;
    const answer = await m.world.fetch(addresses[file]);
    if (!answer.ok) return;
    const blob = await answer.blob();
    if (life !== m.life) return;
    show(file, blob);
    await m.copy?.keepPicture(message, file, blob);
  }));
}

/** A picture that stands in the text of a draft. */
export async function draftPicture(m: Mail, draft: string, file: string): Promise<string | null> {
  const { urls } = m.uploads, id = m.drafts.all.get(draft)?.draft?.id, name = m.uploads.names.get(file) ?? m.drafts.all.get(draft)?.names?.[file] ?? file, known = urls.get(file) ?? urls.get(name), life = m.life;
  if (known || !id) return known ?? null;
  try {
    const { show } = await m.call('draftFile', { at: { id, file: name } }), answer = show ? await m.world.fetch(show) : null;
    if (!answer?.ok) return null;
    const bytes = await answer.blob();
    return life === m.life && m.drafts.all.has(draft) ? urls.get(name) ?? m.uploads.show(draft, name, bytes) : null;
  } catch { return null; }
}
/** Shows a thread: from here when it is here, and from the server when that is newer. */
export async function open(m: Mail, id: string): Promise<void> {
  const row = m.book.base.get(id);
  if (row) void m.copy?.open(row, m.world.now());
  const { life } = m, here = m.threads.get(id) ?? await bring(m, id);
  if (life === m.life && (!here || here.version < (row?.version ?? 0) || here.messages.some((one) => one.missing))) await fetchThread(m, id);
}
/** From the disk into memory. Used ahead for the threads next to the open one. */
export async function bring(m: Mail, id: string): Promise<Thread | null> {
  const here = m.threads.get(id);
  if (here) return here;
  const { life } = m, thread = await m.copy?.thread(id) ?? null;
  if (life !== m.life) return null;
  if (thread && !m.threads.has(id)) { m.put(thread); m.changed(); }
  return thread;
}
/** A mail that could not be read is read once more at once when it is asked for by itself. */
export async function tryAgain(m: Mail, id: string): Promise<void> {
  const { life } = m;
  m.missing.delete(id); m.changed();
  await Promise.all((m.threads.get(id)?.messages ?? []).map((one) => one.missing && m.call('message', { at: { id: one.id } }).catch(() => {})));
  if (life === m.life) await fetchThread(m, id);
}
/** The saved replies. This device keeps them, so that they can be called without a line. */
export async function askReplies(m: Mail): Promise<void> {
  const { life, copy } = m, n = ++m.asksReplies;
  try { const { replies } = await m.call('replies'); if (life !== m.life || n !== m.asksReplies) return; m.replies = replies; void copy?.keepReplies(replies); }
  catch (error) { if (!(error instanceof Trouble)) throw error; const kept = await copy?.replies(); if (life !== m.life) return; m.replies ??= kept ?? null; }
  m.changed();
}
