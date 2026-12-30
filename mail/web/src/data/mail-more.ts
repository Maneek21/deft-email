/** Post-paint async methods of Mail, loaded out of the initial entry bundle. */
import type { Mailbox } from '../../../shared/types.ts';
import { request, Trouble } from './client.ts';
import { bringWritten, type Me } from './copy.ts';
import type { Mail } from './mail.ts';
import { listen } from './stream.ts';
import { pressOf, sends, type Waiting } from './waiting.ts';

const AWAY = 60_000;

export async function follow(m: Mail) {
  m.stream?.stop();
  clearInterval(m.clock);
  let last = m.world.now();
  m.clock = setInterval(() => { const now = m.world.now(), slept = now - last > AWAY; last = now; if (slept) m.back_(); void m.reading('left'); }, m.world.hurry ? 20 : 15_000);
  const life = m.life;
  m.stream = listen({
    after: () => m.event ?? 0,
    open: (after, signal) => request(m.wire, 'events', { in: { after }, signal }, null),
    tell: (one) => { if (life === m.life) m.hear(one); },
    opened: (reopen) => { if (reopen && life === m.life) void again(m, false); },
    cut: (error) => life === m.life && !(error instanceof Trouble && !error.passing && error.status > 0),
    ...(m.world.hurry ? { wait: () => 5 } : {}),
  });
  if (!m.line.up) m.beat_();
  void m.run();
  m.drafts.saveAll(); m.uploads.run();
  m.countAgain();
  void import('./reading.ts').catch(() => {}); void bringWritten();
  await Promise.all([...[...m.wanted.values()].map((q) => m.load(q)), others(m)]);
  void m.fill();
  for (const part of [import('./out.ts'), import('./saving.ts'), import('./upload.ts'), import('./signing.ts')]) void part.catch(() => {});
  if (m.copy && m.world.indexedDB) { const { indexedDB, now } = m.world, { who } = m.copy; void import('./tidy.ts').then(({ sweep }) => sweep(indexedDB, who, now())).catch(() => {}); }
}

export async function others(m: Mail) {
  const life = m.life, was = new Map(m.outgoing);
  m.deftAsked = m.world.now();
  const quiet = async <T>(ask: Promise<T>, take: (one: T) => void) => { try { const one = await ask; if (life === m.life) { take(one); m.changed(); } } catch { /* the screen says when there is no line */ } };
  await Promise.all([
    readDrafts(m).catch(() => {}),
    quiet(m.call('outgoing'), ({ outgoing }) => {
      const same = (id: string) => m.outgoing.get(id) === was.get(id);
      for (const id of was.keys()) if (same(id) && !outgoing.some((one) => one.id === id)) m.outgoing.delete(id);
      for (const one of outgoing) { if (same(one.id)) m.outgoing.set(one.id, one); m.drafts.known(one.draft); }
    }),
    quiet(m.call('places'), (one) => { m.deft = one; }),
  ]);
  if (life === m.life && !m.written) { m.written = true; m.changed(); }
}

export function readDrafts(m: Mail): Promise<void> {
  const { life } = m, asked = m.drafts.asking(), run: Promise<void> = m.call('drafts').then(({ drafts, server }) => {
    if (life !== m.life) return;
    if (m.me && server !== m.me.server) return void m.restored();
    if (m.drafting !== run) return m.drafted ? undefined : m.drafting ?? readDrafts(m);
    m.drafts.toldAll(drafts, asked); m.drafted = true; m.changed();
  }).finally(() => { if (m.drafting === run) m.drafting = null; });
  return m.drafting = run;
}

export async function again(m: Mail, all: boolean) {
  const life = m.life;
  try {
    const me = await m.askMe();
    if (life !== m.life) return;
    if (m.me && me.server !== m.me.server) return await m.restored();
    if (all) { m.event = me.event; m.drafted = false; m.book.forgetLists(); }
    m.take(me);
    void m.run();
    if (all) { m.repliesAgain(); m.countAgain(); await Promise.all([...[...m.wanted.values()].map((q) => m.load(q)), others(m)]); if (m.current) { void m.fetchThread(m.current); void m.beside(m.current); } }
  } catch { /* the stream tries again, and then this does too */ }
}

export async function network_(m: Mail): Promise<void> {
  const { life } = m;
  try { const me = await m.askMe(); if (life !== m.life || !m.me) return; if (me.server === m.me.server) m.take(me); else void m.restored(); } catch (error) { if (!(error instanceof Trouble)) throw error; }
}

export async function withdraw(m: Mail, one: Waiting): Promise<boolean> {
  const kept = await m.keeping.get(one.n) ?? true, now = m.waiting.find((x) => pressOf(x.what) === pressOf(one.what)) ?? one;
  return (kept ? await m.copy?.withdraw(now.n) : null) ?? !(now.left || (!sends(now) && now.tried));
}

export async function check(m: Mail, mailboxes: Mailbox[]) {
  await Promise.all(mailboxes.map((one) => m.call('checkNow', { at: { id: one.id } })));
}

export async function setting(m: Mail, change: Partial<Me['settings']>) {
  if (!m.me) return;
  const old = m.me.settings, mine = ++m.choices, last = () => mine === m.choices;
  m.choosing++;
  m.patchMe((me) => ({ settings: { ...me.settings, ...change } })); m.changed();
  try { const settings = await m.call('settings', { in: change }); if (last()) m.patchMe(() => ({ settings })); }
  catch (error) {
    if (!(error instanceof Trouble)) throw error;
    m.patchMe(({ settings }) => ({ settings: { ...settings, ...Object.fromEntries(Object.entries(change).filter(([name, value]) => settings[name as keyof typeof settings] === value).map(([name]) => [name, old[name as keyof typeof old]])) } }));
    m.onSay({ text: `This setting was not saved. ${error.text}`, fix: error.silent ? 'Choose it again when Email can be reached.' : error.fix });
  } finally { m.choosing--; }
  m.changed();
}
