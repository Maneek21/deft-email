/**
 * One long story: a mailbox is changed from both sides at once, thousands of times, while lines are cut, a folder is made new, the point from which changes count is lost, the server is
 * stopped and its file is thrown away. At the end both sides must hold the same mail in the same places, and what a person did to mail that nobody else touched must be exactly what the provider has.
 */
import { expect } from 'vitest';
import type { Page, Rig } from '../../../test/help/server.ts';
import { dice } from '../../providers/imap/test/dice.ts';
import type { MailFile } from '../../store/mailbox.ts';
import { labelRefs } from '../wishes.ts';

export type State = { place: string; labels: string[]; unread: boolean; starred: boolean };
export type There = State & { id: string };
/** Somebody told the server to move this mail away from this place, named as our provider names it, and that took from `began` to `ended`. */
export type Move = { id: string; from: string; began: number; ended: number };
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
  /**
   * For a world in which nobody makes copies: how it came that this mail is there twice, in a few words, when the server did it by itself. Null when it was not the server: then it was us.
   * `ours` is every move we told the server. A world that makes copies leaves it out.
   */
  twice?(id: string, ours: Move[]): string | null;
  /** What the other program waits for right now. */
  waits?(): string;
  /** What the server left behind and somebody had to tidy up, and how often. */
  tidied?(): Record<string, number>;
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

/** Every change the provider was told, with its answers. When something is wrong at the end, `how` says how it came. `noes`: what people heard about changes that were not done, and how often. */
function trace(one: Rig): { how(id: string, file: MailFile): string; moves(): Move[]; noes: Record<string, number> } {
  const noes: Record<string, number> = {};
  const all: { at: number; refs: string[]; change: string; answers: string[]; moved: Move[] }[] = [], seen = new WeakSet<object>(), watch = () => {
    const { providers, events } = one.deps, of = providers.of, say = events.say;
    events.say = (event, to) => { if (event.is === 'refused') { const text = event.text.replace(/“.*?”/g, '“…”').replace(/\d+/g, 'n'); noes[text] = (noes[text] ?? 0) + 1; } say(event, to); };
    providers.of = (mailbox) => {
      const provider = of(mailbox);
      if (seen.has(provider)) return provider;
      seen.add(provider);
      const apply = provider.apply.bind(provider);
      provider.apply = async (refs, change, signal) => {
        const note = { at: one.now(), refs, change: JSON.stringify(change), answers: [] as string[], moved: change.place || change.addLabels || change.removeLabels ? refs.map((ref) => ({ id: one.store.mail(mailbox).byRef(ref)?.messageId ?? '', from: ref, began: one.now(), ended: Infinity })) : [] };
        all.push(note);
        try { const answers = await apply(refs, change, signal); note.answers = refs.map((ref) => { const answer = answers.find((it) => it.ref === ref); return answer?.ok ? answer.newRef ?? 'done' : `no: ${answer?.text}`; }); return answers; }
        catch (error) { note.answers = [`broke: ${String(error)}`]; throw error; } finally { for (const move of note.moved) move.ended = one.now(); }
      };
      return provider;
    };
  };
  watch();
  const restart = one.restart.bind(one);
  one.restart = async (between) => { await restart(between); watch(); };
  return { noes, moves: () => all.flatMap((note) => note.moved), how: (id, file) => {
    const mail = file.byMessageId(id)[0];
    if (!mail) return `${id} is not here`;
    const refs = new Set([mail.ref]);
    // The places it has had, back from the one it has now.
    for (let more = true; more;) { more = false; for (const note of all) note.refs.forEach((ref, i) => { if (!refs.has(ref) && refs.has(note.answers[i] ?? '')) { refs.add(ref); more = true; } }); }
    const told = all.flatMap((note) => note.refs.flatMap((ref, i) => (refs.has(ref) ? [`${note.at} ${ref} ${note.change} -> ${note.answers[i] ?? note.answers[0]}`] : [])));
    const pressed = one.store.db.prepare('SELECT a.what, a.at, a.undone_at AS undone, m.before FROM action_messages m JOIN actions a ON a.id = m.action WHERE m.message = ? ORDER BY a.at').all(mail.id) as object[];
    return [`${id} is at ${mail.ref}, here since ${mail.since}`, ...pressed.map((press) => `  pressed ${JSON.stringify(press)}`), ...told.map((text) => `  told ${text}`)].join('\n');
  } };
}

export async function story(one: Rig, page: Page, mailbox: string, world: World, { mails, changes, seed }: { mails: number; changes: number; seed?: number }) {
  const chance = dice(seed), { below, one: some } = chance, file = () => one.store.mail(mailbox), began = performance.now(), { how, moves, noes } = trace(one);
  const told = { elsewhere: 0, ours: 0, undone: 0, cuts: 0, resets: 0, lost: 0, restarts: 0, thrownAway: 0 };
  let made = 0, done = 0, waits = 'the first mails';
  /** What the test is doing. When it stands still for a minute it says so and ends: no single step takes that long. And so it does shortly before its time is over. */
  let stuck!: (error: Error) => void, last = '', still = performance.now();
  const stall = new Promise<never>((_, reject) => { stuck = reject; }), looking = setInterval(() => {
    const now = `${made} mails, ${done} changes, ${waits}`;
    if (now !== last) { last = now; still = performance.now(); }
    const why = performance.now() - still > 60_000 ? 'stands still' : performance.now() - began > 280_000 ? 'takes too long' : null;
    if (why) stuck(new Error(`the story ${why}: ${now}, the other program: ${world.waits?.() ?? '-'}, health ${JSON.stringify(one.store.mailbox(mailbox)?.health)}\n${one.lines.slice(-10).join('\n')}`));
  }, 1000);
  stall.catch(() => {});
  /** Does one step under this watch. */
  const step = <T>(what: string, work: Promise<T>): Promise<T> => { waits = what; return Promise.race([work, stall]); };
  /** Three of ten mails are touched by nobody else: for them it is certain how they must end. */
  const deliver = async () => { const n = made++, alone = n % 10 < 3, answers = !alone && n > 20 && below(3) === 0 ? [`free-${(Math.floor(below(n) / 10) * 10) + 3 + below(7)}@made-up.example`] : []; await world.deliver(`${alone ? 'keep' : 'free'}-${n}@made-up.example`, answers, { place: some(['inbox', 'inbox', 'inbox', 'archive', 'sent']), unread: below(2) === 0 }); };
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
    const stay = new Set(file().labels().filter((label) => world.labels.includes(label.name)).map((label) => label.id)), ends = new Map<string, string | null>();
    for (const mail of touched.flatMap((thread) => file().messages(thread))) {
      if (!mail.messageId?.startsWith('keep-')) continue;
      names.set(mail.id, mail.messageId);
      // A folder that is being made new has another name for a moment, and then one that nobody here knows. Then the story cannot say how the mail must end. Nor can it while a mail stands here twice and not in the same way.
      const end = mail.labels.every((label) => stay.has(label)) ? line({ id: mail.messageId, place: mail.remotePlace, labels: labelRefs(file(), mail), unread: mail.unread, starred: mail.starred }) : null;
      ends.set(mail.messageId, ends.has(mail.messageId) && ends.get(mail.messageId) !== end ? null : end);
    }
    for (const [id, end] of ends) if (end) wanted.set(id, end); else wanted.delete(id);
    // An undo also counts for mail that is not here yet, while the file is filled again. What comes out of it is seen only later.
    if (undo) for (const name of one.store.db.prepare('SELECT message FROM action_messages WHERE action = ?').pluck().all(undo) as string[]) if (!file().hasMessage(name)) wanted.delete(names.get(name) ?? '');
    return true;
  };
  const filled = () => file().state<{ over: boolean }>('fill')?.over === true;
  /** While a folder that was made new is compared, a mail can stand here twice: as it was, and as it is now. Each has a name of its own, and what was done under the second one waits longer when the file is filled again. */
  const two = () => file().db.prepare("SELECT 1 FROM messages WHERE message_id LIKE 'keep-%' GROUP BY plain HAVING count(*) > 1 LIMIT 1").get() !== undefined || one.store.db.prepare("SELECT 1 FROM wishes WHERE mailbox = ? AND message GLOB '*~*' LIMIT 1").get(mailbox) !== undefined;

  /** How far it is after the last change. Two looks that say the same mean that nothing moved in between. */
  let now = '';
  const settled = async () => {
    one.deps.inside.emit('check', mailbox);
    const { health } = one.store.mailbox(mailbox)!, wishes = one.store.db.prepare('SELECT count(*) FROM wishes WHERE mailbox = ?').pluck().get(mailbox) as number, says = `${health.state}${'text' in health ? `: ${health.text}` : ''}`;
    if (wishes || !filled()) { now = `${wishes} wishes wait, ${file().state<{ done: number }>('fill')?.done ?? 0} mails are filled, ${says}`; return null; }
    const there = lines(await step('what is there', world.all())), mine = lines(here(file()));
    // After a no of the provider the mailbox can say for a while that something was not done. Whether both are alike does not depend on it.
    if (JSON.stringify(there) === JSON.stringify(mine) && health.state !== 'filling') return { there, mine, health: says };
    const a = new Set(there), b = new Set(mine), odd = mine.find((text) => !a.has(text))?.split(' ')[0];
    now = `only there: ${there.filter((text) => !b.has(text)).slice(0, 5).join(' | ')} — only here: ${mine.filter((text) => !a.has(text)).slice(0, 5).join(' | ')} — ${there.length} and ${mine.length}, ${says}${odd ? `\n${how(odd, file())}` : ''}`;
    return null;
  };

  try {
    for (let i = 0; i < mails; i++) await step('the first mails', deliver());
    one.deps.inside.emit('mailbox', mailbox);
    while (done < changes) {
      if (below(100) < 65) { if (below(20) === 0) await step('a new mail', deliver()); else if (below(15) === 0) await step('a mail that goes away and comes back', world.back(chance)); else await step('a change of the other program', world.change(chance)); told.elsewhere++; done++; }
      else if (await step('a press', press()).catch((error: unknown) => { if (/database connection is not open/.test(String(error))) return false; throw error; })) done++;
      else await new Promise((next) => setTimeout(next, 5));
      if (below(120) === 0) { world.cut(); told.cuts++; }
      if (done % 4 === 0) await new Promise((next) => setImmediate(next));
      const at = done / changes;
      if (at > 0.3 && !told.lost) { await step('losing the point', world.lose()); told.lost++; }
      if (at > 0.45 && !told.resets) { await step('making a folder new', world.reset()); told.resets++; }
      if (at > 0.6 && !told.restarts) { await step('the restart', one.restart()); page = one.page(page.session); page.server = one.store.server(); told.restarts++; }
      if (at > 0.7 && told.resets < 2) { await step('making a folder new again', world.reset()); told.resets++; }
      // Not while presses for mail that is not here yet wait, or for the second self of a mail, whose name a new file does not know: the story could not say then how those mails must end.
      // When that moment does not come by itself, both sides rest a little for it. What stands here twice after that must be there twice as well.
      if (at > 0.9 && !told.thrownAway) for (let i = 0; i < 1000 && (!filled() || two()); i++) await step(`a moment to throw the file away ${now}`, new Promise((next) => setTimeout(next, 20)));
      if (at > 0.8 && !told.thrownAway && filled() && (!two() || (at > 0.9 && await settled()))) { one.store.emptyMailbox(mailbox); one.deps.inside.emit('mailbox', mailbox); told.thrownAway++; }
    }

    // A slow machine may take its time, as long as something moves.
    let both = await settled();
    for (let before = '', since = performance.now(); !both; both = await settled()) {
      if (now !== before) { before = now; since = performance.now(); } else if (performance.now() - since > 25_000) throw new Error(`the two did not become alike: ${now}\n${one.lines.slice(-10).join('\n')}`);
      waits = `both sides to become alike: ${now}`;
      await new Promise((next) => setTimeout(next, 100));
    }
    // A folder is not there for a moment while another program makes it new. What the provider refused then went back, and the answer to that press says so.
    const no = new Set((one.store.db.prepare('SELECT a.answer, m.message, m.thread FROM actions a JOIN action_messages m ON m.action = a.id').all() as { answer: string; message: string; thread: string }[]).flatMap(({ answer, message, thread }) => ((JSON.parse(answer) as { threads: { id: string; ok: boolean }[] }).threads.some((it) => it.id === thread && !it.ok) ? [file().message(message)?.messageId ?? ''] : [])));
    for (const id of no) wanted.delete(id);
    // What was done here to mail that nobody else touched. Where the server made a second one, one of the two stands as it must.
    const end = Map.groupBy(both.there, (text) => text.split(' ')[0]!), wrong = [...wanted].filter(([id, text]) => !end.get(id)?.includes(text)).map(([id, text]) => `${text} -> ${end.get(id)?.join(' and ')}\n${how(id, file())}`);
    if (wrong.length) throw new Error(`${wrong.length} mails that only a person here touched stand in another way:\n${wrong.slice(0, 3).join('\n')}`);
    // Nobody has made a copy, so no mail is there twice. Where the server did it by itself it is said how, and counted.
    const twice: Record<string, number> = {};
    if (world.twice) for (const [id, copies] of Map.groupBy(both.there.map((text) => text.split(' ')[0]!), (id) => id)) if (copies.length > 1) {
      const way = world.twice(id, moves());
      if (!way) throw new Error(`${id} is there ${copies.length} times, and it was not the server that did it:\n${both.there.filter((text) => text.startsWith(`${id} `)).join('\n')}\n${how(id, file())}`);
      twice[way] = (twice[way] ?? 0) + 1;
    }
    expect(new Set(both.mine).size).toBeGreaterThan(mails / 2);
    sound(file());
    return { ...told, refused: no.size, noes, mails: both.there.length, certain: wanted.size, ...(world.twice ? { twice } : {}), ...(world.tidied ? { tidied: world.tidied() } : {}), ...(both.health === 'live' ? {} : { health: both.health }), seconds: Math.round((performance.now() - began) / 100) / 10 };
  } finally { clearInterval(looking); }
}
