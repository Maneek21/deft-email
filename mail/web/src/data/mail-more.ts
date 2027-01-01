/** What of `Mail` comes after the first list. Whoever needs it asks until it is here (`sure` in mail.ts) or says that it is not. */
import type { Mailbox } from '../../../shared/types.ts';
import type { Mail } from './mail.ts';
import { keyOf } from './rows.ts';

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

export async function check(m: Mail, mailboxes: Mailbox[]) {
  await Promise.all(mailboxes.map((one) => m.call('checkNow', { at: { id: one.id } })));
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
