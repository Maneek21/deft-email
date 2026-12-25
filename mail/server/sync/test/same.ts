/**
 * One long story: a mailbox is changed from both sides at once, thousands of times, while lines are cut, a folder is made new, the point from which changes count is lost, the server is
 * stopped and its file is thrown away. At the end both sides must hold the same mail in the same places, and what a person did to mail that nobody else touched must be exactly what the provider has.
 */
import { expect } from 'vitest';
import { until, type Page, type Rig } from '../../../test/help/server.ts';
import { dice } from '../../providers/imap/test/dice.ts';
import type { MailFile } from '../../store/mailbox.ts';
import { labelRefs } from '../wishes.ts';

export type State = { place: string; labels: string[]; unread: boolean; starred: boolean };
export type There = State & { id: string };
export type World = {
  /** Folders or labels a mail can be put into, by the names the provider has for them. */
  labels: string[];
  deliver(id: string, answers: string[], state: Partial<State>): Promise<void>;
  /** One random change in another program, to a mail whose Message-ID does not begin with `keep`. */
  change(chance: ReturnType<typeof dice>): Promise<void>;
  /** One such mail goes somewhere else and comes back at once. */
  back(chance: ReturnType<typeof dice>): Promise<void>;
  /** Everything that is there, true copies one by one. */
  all(): Promise<There[]>;
  cut(): void; lose(): Promise<void>; reset(): Promise<void>;
};
const line = ({ id, place, labels, unread, starred }: There) => `${id} ${place}${labels.length ? ` [${[...labels].sort().join()}]` : ''}${unread ? ' unread' : ''}${starred ? ' starred' : ''}`;
export const lines = (all: There[]) => all.map(line).sort();
export const here = (file: MailFile): There[] => file.refs().map((ref) => { const mail = file.byRef(ref)!; return { id: mail.messageId ?? '', place: mail.remotePlace, labels: labelRefs(file, mail), unread: mail.unread, starred: mail.starred }; });

/** The lists, their numbers and the counts of people, made once more from the mail itself. */
export function sound(file: MailFile): void {
  const { db } = file, numbers = (sql: string) => JSON.stringify(db.prepare(sql).all());
  expect(numbers('SELECT list, grp, count, unread FROM counts WHERE count <> 0 OR unread <> 0 ORDER BY list, grp')).toBe(numbers('SELECT list, grp, count(*) AS count, sum(unread) AS unread FROM lists GROUP BY list, grp ORDER BY list, grp'));
  expect(numbers("SELECT thread, place AS list FROM messages GROUP BY thread, place ORDER BY thread, list")).toBe(numbers("SELECT thread, list FROM lists WHERE list IN ('inbox', 'snoozed', 'archive', 'spam', 'bin', 'sent') ORDER BY thread, list"));
  expect(numbers('SELECT id FROM threads WHERE id NOT IN (SELECT thread FROM messages)')).toBe('[]');
  expect(numbers('SELECT email, wrote, got FROM core_people WHERE wrote <> 0 OR got <> 0 ORDER BY email')).toBe(numbers(`SELECT p.email, sum(m.mine) AS wrote, sum(1 - m.mine) AS got FROM message_people p JOIN messages m ON m.id = p.message JOIN core_signs s ON s.message = m.id
    WHERE s.robot = 0 AND m.place NOT IN ('spam', 'bin') AND CASE m.mine WHEN 1 THEN p.email <> s.sender ELSE p.email = s.sender END GROUP BY p.email ORDER BY p.email`));
  expect(numbers('SELECT count(*) AS n FROM messages')).toBe(numbers('SELECT count(*) AS n FROM core_signs'));
}

/** Every change the provider was told, with its answers. When something is wrong at the end, this says how it came. */
function trace(one: Rig): (id: string, file: MailFile) => string {
  const all: { at: number; refs: string[]; change: string; answers: string[] }[] = [], seen = new WeakSet<object>(), watch = () => {
    const { providers } = one.deps, of = providers.of;
    providers.of = (mailbox) => {
      const provider = of(mailbox);
      if (seen.has(provider)) return provider;
      seen.add(provider);
      const apply = provider.apply.bind(provider);
      provider.apply = async (refs, change, signal) => {
        const note = { at: one.now(), refs, change: JSON.stringify(change), answers: [] as string[] };
        all.push(note);
        try { const answers = await apply(refs, change, signal); note.answers = refs.map((ref) => { const answer = answers.find((it) => it.ref === ref); return answer?.ok ? answer.newRef ?? 'done' : `no: ${answer?.text}`; }); return answers; }
        catch (error) { note.answers = [`broke: ${String(error)}`]; throw error; }
      };
      return provider;
    };
  };
  watch();
  const restart = one.restart.bind(one);
  one.restart = async (between) => { await restart(between); watch(); };
  return (id, file) => {
    const mail = file.byMessageId(id)[0];
    if (!mail) return `${id} is not here`;
    const refs = new Set([mail.ref]);
    // The places it has had, back from the one it has now.
    for (let more = true; more;) { more = false; for (const note of all) note.refs.forEach((ref, i) => { if (!refs.has(ref) && refs.has(note.answers[i] ?? '')) { refs.add(ref); more = true; } }); }
    const told = all.flatMap((note) => note.refs.flatMap((ref, i) => (refs.has(ref) ? [`${note.at} ${ref} ${note.change} -> ${note.answers[i] ?? note.answers[0]}`] : [])));
    const pressed = one.store.db.prepare('SELECT a.what, a.at, a.undone_at AS undone, m.before FROM action_messages m JOIN actions a ON a.id = m.action WHERE m.message = ? ORDER BY a.at').all(mail.id) as object[];
    return [`${id} is at ${mail.ref}, here since ${mail.since}`, ...pressed.map((press) => `  pressed ${JSON.stringify(press)}`), ...told.map((text) => `  told ${text}`)].join('\n');
  };
}

export async function story(one: Rig, page: Page, mailbox: string, world: World, { mails, changes, seed }: { mails: number; changes: number; seed?: number }) {
  const chance = dice(seed), { below, one: some } = chance, file = () => one.store.mail(mailbox), began = performance.now(), how = trace(one);
  const told = { elsewhere: 0, ours: 0, undone: 0, cuts: 0, resets: 0, lost: 0, restarts: 0, thrownAway: 0 };
  let made = 0;
  /** Three of ten mails are touched by nobody else: for them it is certain how they must end. */
  const deliver = async () => { const n = made++, alone = n % 10 < 3, answers = !alone && n > 20 && below(3) === 0 ? [`free-${(Math.floor(below(n) / 10) * 10) + 3 + below(7)}@made-up.example`] : []; await world.deliver(`${alone ? 'keep' : 'free'}-${n}@made-up.example`, answers, { place: some(['inbox', 'inbox', 'inbox', 'archive', 'sent']), unread: below(2) === 0 }); };
  for (let i = 0; i < mails; i++) await deliver();
  one.deps.inside.emit('mailbox', mailbox);

  const wanted = new Map<string, string>(), names = new Map<string, string>(), presses: string[] = [];
  const press = async () => {
    const rows = file().list({ list: some(['inbox', 'inbox', 'archive', 'archive', 'all', 'starred', 'sent', 'bin', 'spam']), after: { at: Date.now() + 1000 - below(mails * 60_000), id: '' }, limit: 1 + below(4) });
    if (!rows.length) return false;
    const labels = file().labels().filter((label) => world.labels.includes(label.name)), what = some<() => object>([() => ({ do: 'move', to: some(['inbox', 'archive', 'bin', 'spam']) }), () => ({ do: 'move', to: 'archive' }), () => ({ do: 'read', read: below(2) === 0 }), () => ({ do: 'star', star: below(2) === 0 }), () => (labels.length ? { do: 'label', label: some(labels).id, on: below(3) > 0 } : { do: 'read', read: true })])();
    const undo = presses.length > 0 && below(8) === 0 ? some(presses.slice(-20)) : null;
    const { status, body } = undo ? await page.ask('undo', { params: { id: undo } }) : await page.ask('act', { in: { id: crypto.randomUUID(), threads: rows.map((row) => ({ id: row.id, seen: row.version })), ...what } });
    // The file may have been thrown away between looking and pressing.
    if (status === 404 || status === 503) return false;
    expect(status, JSON.stringify(body)).toBe(200);
    if (undo) told.undone++; else { told.ours++; presses.push(body.id); }
    const touched = undo ? (one.store.db.prepare('SELECT DISTINCT thread FROM action_messages WHERE action = ?').pluck().all(undo) as string[]) : rows.map((row) => row.id);
    for (const mail of touched.flatMap((thread) => file().messages(thread))) {
      if (!mail.messageId?.startsWith('keep-')) continue;
      names.set(mail.id, mail.messageId);
      const labels = labelRefs(file(), mail);
      // For a moment nobody here knows the name of a folder that is being made new. Then the story cannot say either how the mail must end.
      if (labels.length === mail.labels.length) wanted.set(mail.messageId, line({ id: mail.messageId, place: mail.remotePlace, labels, unread: mail.unread, starred: mail.starred })); else wanted.delete(mail.messageId);
    }
    // An undo also counts for mail that is not here yet, while the file is filled again. What comes out of it is seen only later.
    if (undo) for (const name of one.store.db.prepare('SELECT message FROM action_messages WHERE action = ?').pluck().all(undo) as string[]) if (!file().hasMessage(name)) wanted.delete(names.get(name) ?? '');
    return true;
  };
  const filled = () => file().state<{ over: boolean }>('fill')?.over === true;

  for (let done = 0; done < changes;) {
    if (below(100) < 65) { if (below(20) === 0) await deliver(); else if (below(15) === 0) await world.back(chance); else await world.change(chance); told.elsewhere++; done++; }
    else if (await press().catch((error: unknown) => { if (/database connection is not open/.test(String(error))) return false; throw error; })) done++;
    else await new Promise((next) => setTimeout(next, 5));
    if (below(120) === 0) { world.cut(); told.cuts++; }
    if (done % 4 === 0) await new Promise((next) => setImmediate(next));
    const at = done / changes;
    if (at > 0.3 && !told.lost) { await world.lose(); told.lost++; }
    if (at > 0.45 && !told.resets) { await world.reset(); told.resets++; }
    if (at > 0.6 && !told.restarts) { await one.restart(); page = one.page(page.session); page.server = one.store.server(); told.restarts++; }
    if (at > 0.7 && told.resets < 2) { await world.reset(); told.resets++; }
    // Not while presses for mail that is not here yet wait: the story could not say then how those mails must end.
    if (at > 0.8 && !told.thrownAway && filled()) { one.store.emptyMailbox(mailbox); one.deps.inside.emit('mailbox', mailbox); told.thrownAway++; }
  }

  let last = '';
  const settled = async () => {
    one.deps.inside.emit('check', mailbox);
    if (one.store.db.prepare('SELECT 1 FROM wishes WHERE mailbox = ?').get(mailbox) || !filled() || one.store.mailbox(mailbox)!.health.state !== 'live') { last = `wishes ${one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get()}, ${JSON.stringify(one.store.mailbox(mailbox)!.health)}`; return false; }
    const there = lines(await world.all()), mine = lines(here(file()));
    if (JSON.stringify(there) === JSON.stringify(mine)) return { there, mine };
    const a = new Set(there), b = new Set(mine);
    const odd = mine.find((one_) => !a.has(one_))?.split(' ')[0];
    last = `only there: ${there.filter((one_) => !b.has(one_)).slice(0, 5).join(' | ')} — only here: ${mine.filter((one_) => !a.has(one_)).slice(0, 5).join(' | ')} — ${there.length} and ${mine.length}${odd ? `\n${how(odd, file())}` : ''}`;
    await new Promise((next) => setTimeout(next, 200));
    return false;
  };
  const both = await until(settled, 'the two did not become alike', 25_000).catch((error: Error) => { throw new Error(`${error.message}: ${last}\n${one.lines.slice(-10).join('\n')}`); });
  // A folder is not there for a moment while another program makes it new. What the provider refused then went back, and the answer to that press says so.
  const no = new Set((one.store.db.prepare('SELECT a.answer, m.message, m.thread FROM actions a JOIN action_messages m ON m.action = a.id').all() as { answer: string; message: string; thread: string }[]).flatMap(({ answer, message, thread }) => ((JSON.parse(answer) as { threads: { id: string; ok: boolean }[] }).threads.some((it) => it.id === thread && !it.ok) ? [file().message(message)?.messageId ?? ''] : [])));
  for (const id of no) wanted.delete(id);
  // What was done here to mail that nobody else touched.
  const now = new Map(both.there.map((text) => [text.split(' ')[0]!, text])), wrong = [...wanted].filter(([id, text]) => now.get(id) !== text).map(([id, text]) => `${text} -> ${now.get(id)}\n${how(id, file())}`);
  if (wrong.length) throw new Error(`${wrong.length} mails that only a person here touched stand in another way:\n${wrong.slice(0, 3).join('\n')}`);
  expect(new Set(both.mine).size).toBeGreaterThan(mails / 2);
  sound(file());
  return { ...told, refused: no.size, mails: both.there.length, certain: wanted.size, seconds: Math.round((performance.now() - began) / 100) / 10 };
}
