/** Post-paint async methods of Mail, loaded out of the initial entry bundle. */
import type { Mailbox } from '../../../shared/types.ts';
import { Trouble } from './client.ts';
import type { Me } from './copy.ts';
import type { Mail } from './mail.ts';
import { keyOf } from './rows.ts';
import { pressOf, sends, type Waiting } from './waiting.ts';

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

export async function catchUp(m: Mail): Promise<void> {
  const { life } = m, safe = m.uploads.kept(), all = await m.copy?.written();
  if (!all || life !== m.life) return;
  m.drafts.look(all.writing);
  m.uploads.look(all.files, safe);
}

export function countNow(m: Mail, life: number) {
  const done = new Set<string>();
  for (const q of [...m.wanted.values(), ...m.numbers]) {
    const { group, ...whole } = q, key = keyOf(whole);
    if (done.has(key)) continue;
    done.add(key);
    const asked = m.book.asking();
    void m.call('threads', { in: { ...whole, limit: 1 } }).then((page) => { if (life !== m.life) return; if (!m.book.counts(group ? whole : q, page, asked)) m.countAgain(); m.changed(); }).catch(() => {});
  }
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
