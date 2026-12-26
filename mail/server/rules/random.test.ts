/**
 * A long story by chance: thousands of mails come in and thirty rules file them, while other programs move mail, people put some back, lines are cut, the server ends and begins again, also with a file of the mailbox that is
 * some steps behind. A model of a few lines says where each mail should lie. At the end nothing is missing, nothing lies in the wrong place, and no rule had more than one turn with a mail.
 * `MAILS=20000 SEED=7 npx vitest run server/rules/random.test.ts` for a longer one.
 */
import { randomUUID } from 'node:crypto';
import { copyFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { RuleThen, RuleWhen } from '../../shared/types.ts';
import { until } from '../../test/help/server.ts';
import { dice } from '../providers/imap/test/dice.ts';
import { mailboxFolder } from '../store/index.ts';
import { mustCompare } from '../sync/changes.ts';
import { sound } from '../sync/test/same.ts';
import { PAUSE } from '../sync/keep.ts';
import { world, type World } from './test/world.ts';

const MAILS = Number(process.env.MAILS ?? 2000), SEED = Number(process.env.SEED ?? 1), soon = PAUSE.ms, MINUTE = 60_000;
let it: World;
afterEach(async () => { await it.stop(); PAUSE.ms = soon; });

type State = { place: string; labels: string[]; unread: boolean; starred: boolean };
type Mail = { id: string; from: number; word: string; list: boolean; base: number | null; now: State; /** As it was before a rule. */ before: State | null };
type Plain = { id: string; on: boolean; when: { from?: number; word?: string; list?: true }; then: RuleThen; label: string | null };

test.each(['labels', 'folders'] as const)('everything lies where a plain model has it, with %s', async (style) => {
  PAUSE.ms = 5;
  const chance = dice(SEED + (style === 'labels' ? 0 : 1000)), some = <T>(all: readonly T[]): T => all[chance.below(all.length)]!, often = (percent: number) => chance.below(100) < percent;
  const FOLDERS = ['studio', 'clients', 'bills', 'club'], WORDS = ['report', 'invoice', 'plan', 'lunch', 'party', 'notes'], sender = (n: number) => ({ name: `Person ${n}`, email: `p${n}@house${n % 4}.example` });
  it = await world(style, {}, { labels: FOLDERS.map((ref) => ({ ref, name: ref, color: null })) });
  // Threads that somebody takes over now and then.
  for (let n = 0; n < 8; n++) it.box.deliver({ from: sender(n), subject: `Base ${n}`, messageId: `base${n}@x.example`, at: it.one.now() - 86_400_000 });
  await it.live();
  const mails: Mail[] = [], taken = new Set<number>();
  let rules: Plain[] = [], count = 0;
  const apply = (mail: Mail) => {
    if (mail.now.place !== 'inbox') return;
    const fit = rules.filter(({ on, when }) => on && (when.from === undefined || when.from === mail.from) && (when.word === undefined || when.word === mail.word) && (!when.list || mail.list));
    if (!fit.length) return;
    const held = mail.base !== null && taken.has(mail.base), was = structuredClone(mail.now);
    let where: string | null = null, folder: string | null = null;
    for (const { then, label } of fit) {
      const place = style === 'folders' && label ? 'out' : then.place ?? null;
      if (place && (!held || place === 'needs') && (where === null || where === place)) { where = place; if (style === 'folders' && label) folder ??= label; }
      if (style === 'labels' && label && !mail.now.labels.includes(label)) mail.now.labels.push(label);
      if (then.star) mail.now.starred = true;
      if (then.read && !held) mail.now.unread = false;
    }
    if (where === 'out') { mail.now.place = 'archive'; if (folder) mail.now.labels = [folder]; }
    mail.before = JSON.stringify(was) === JSON.stringify(mail.now) ? null : was;
  };
  const comes = () => {
    // Whoever wrote the first mail of a thread writes in it again.
    const base = often(10) ? chance.below(8) : null, from = base ?? chance.below(12), word = some(WORDS), list = often(20), id = `m${count++}@x.example`, place = often(8) ? 'archive' as const : 'inbox' as const, labels = place === 'archive' ? [some(FOLDERS)] : [];
    it.box.deliver({ from: sender(from), subject: `${word} ${count}`, messageId: id, at: it.one.now(), place, labels, unread: often(80), ...(list ? { headers: { 'List-Id': '<l.example>' } } : {}), ...(base === null ? {} : { answers: [`base${base}@x.example`] }) });
    const { unread } = it.box.mails().find((one) => one.messageId === id)!, mail: Mail = { id, from, word, list, base, now: { place, labels: [...labels], unread, starred: false }, before: null };
    mails.push(mail); apply(mail);
  };
  const path = () => join(mailboxFolder(it.one.config.data), `${it.id}.db`), kept = join(it.one.config.data, 'before.db');
  const all = () => (it.one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() as number) === 0;
  const settle = async () => { await until(async () => { if (!all()) return false; await it.looked(); return all() && !mustCompare(it.file()) && it.file().refs().length === it.box.mails().length; }, 'the two did not become alike', 40_000); it.one.clock.ahead += 20 * MINUTE; };
  const change = async () => {
    // The rules change: one more, another order, off and on, away, other words.
    const what = chance.below(6), one = rules.length ? some(rules) : null, ask = (name: 'changeRule' | 'dropRule', given: object) => it.maya.ask(name, { params: { id: one!.id }, in: given });
    if (rules.length < 30 || !one) {
      const when: Plain['when'] = { ...(often(60) ? { from: chance.below(12) } : {}), ...(often(40) ? { word: some(WORDS) } : {}), ...(often(15) ? { list: true as const } : {}) };
      if (!Object.keys(when).length) when.word = some(WORDS);
      const label = often(45) ? some(FOLDERS) : null, then: RuleThen = { ...(often(60) ? { place: style === 'folders' && label ? 'out' as const : some(['out', 'out', 'needs', 'rest'] as const) } : {}), ...(often(20) ? { star: true as const } : {}), ...(often(20) ? { read: true as const } : {}), ...(label ? { label: it.label(label).id } : {}) };
      if (!Object.keys(then).length) then.star = true;
      const given: RuleWhen = { ...(when.from === undefined ? {} : { from: sender(when.from) }), ...(when.word ? { subject: when.word } : {}), ...(when.list ? { list: true } : {}) }, { rule } = await it.make(given, then);
      rules.unshift({ id: rule.id, on: true, when, then, label });
    } else if (what < 2) { const on = !one.on; await ask('changeRule', { on }); one.on = on; }
    else if (what < 4) { const before = some(rules); if (before === one) return; await ask('changeRule', { before: before.id }); rules = rules.filter((other) => other !== one); rules.splice(rules.indexOf(before), 0, one); }
    else { await ask('dropRule', { seen: (await it.rules()).find((other) => other.id === one.id)!.version }); rules = rules.filter((other) => other !== one); }
  };
  const elsewhere = (mail: Mail) => {
    const ref = it.box.mails().find((one) => one.messageId === mail.id)!.ref;
    mail.before = null;
    if (often(30)) { mail.now.starred = !mail.now.starred; it.box.elsewhere(ref, { starred: mail.now.starred }); }
    else if (often(30)) { mail.now.unread = !mail.now.unread; it.box.elsewhere(ref, { unread: mail.now.unread }); }
    else { const place = some(['inbox', 'inbox', 'archive', 'bin'] as const); if (place === mail.now.place && !(style === 'folders' && mail.now.labels.length)) return; mail.now.place = place; if (style === 'folders') mail.now.labels = []; it.box.elsewhere(ref, { place }); }
  };
  const putBack = async (mail: Mail) => {
    const { body, status } = await it.maya.ask('putBack', { params: { id: it.file().byMessageId(mail.id)[0]!.thread }, in: { id: randomUUID() } });
    // It is done to all that rules have done in the thread.
    const thread = mails.filter((one) => one.before && (one === mail || (mail.base !== null && one.base === mail.base)));
    if (status === 200) for (const one of thread) { one.now = one.before!; one.before = null; } else expect(body.error.code).toBe('nothing-left');
  };

  const line = ({ place, labels, unread, starred }: State) => `${place} [${[...labels].sort().join()}]${unread ? ' unread' : ''}${starred ? ' star' : ''}`;
  /** Every mail that is not where the model has it, at the provider and here, and every one that is there twice or that nobody has sent. */
  const wrong = () => {
    const names = new Map(it.file().labels().map((label) => [label.id, label.name])), model = new Map(mails.map((one) => [one.id, line(one.now)])), there = it.box.mails().filter((one) => one.messageId!.startsWith('m')).map((one): [string, string] => [one.messageId!, line(one)]);
    const here = it.file().refs().map((ref) => it.file().byRef(ref)!).filter((one) => one.messageId!.startsWith('m')).map((one): [string, string] => [one.messageId!, line({ place: one.remotePlace, labels: one.labels.map((id) => names.get(id)!), unread: one.unread, starred: one.starred })]);
    return [['there', there], ['here', here]].flatMap(([where, all]) => { const its = new Map(all as [string, string][]); return [...(its.size === all!.length && its.size === model.size ? [] : [`${where}: ${all!.length} mails, and not ${model.size}`]), ...[...model].flatMap(([id, want]) => (its.get(id) === want ? [] : [`${id} should be ${want}, and is ${its.get(id)} ${where}`]))]; });
  };

  while (rules.length < 30) await change();
  for (let round = 0; count < MAILS; round++) {
    const settled = [...mails], n = Math.min(MAILS - count, 20 + chance.below(60)), luck = chance.below(6);
    // For the power that goes off in the middle of this round.
    if (luck === 0) await it.restart(() => { copyFileSync(path(), kept); });
    // In this round, in any order: mail comes, other programs change what has settled, the line breaks, the server ends and begins again.
    const steps = [...Array.from({ length: n }, () => comes), ...Array.from({ length: settled.length ? 6 : 0 }, () => () => elsewhere(some(settled))), ...Array.from({ length: 3 }, () => () => { it.box.behaviour.cut.push(some(['before', 'after'] as const)); })];
    for (let left = steps.length; left; left--) { steps.splice(chance.below(left), 1)[0]!(); if (often(4)) await new Promise((done) => setTimeout(done, 5)); }
    // The power went off: the file of the mailbox lacks its last steps, and the other one has them.
    if (luck === 0) await it.restart(() => { for (const end of ['-wal', '-shm']) rmSync(path() + end, { force: true }); copyFileSync(kept, path()); });
    if (luck === 1) await it.restart();
    if (luck === 2) it.box.resetFolder(some(['inbox', 'archive'] as const));
    await settle();
    expect(wrong(), `round ${round}, ${['the power went off', 'a new start', 'a folder began anew'][luck] ?? 'as always'}`).toEqual([]);
    // What changes for the rules, and what people do about them, happens between the rounds: then the model knows its order.
    if (often(60)) await change();
    if (often(40)) { const n = chance.below(8), own = taken.has(n) ? null : 'u_maya', row = it.row(`Base ${n}`)!; if (own) taken.add(n); else taken.delete(n); await it.maya.ask('act', { in: { id: randomUUID(), threads: [{ id: row.id, seen: row.version }], do: 'own', person: own } }); }
    const filed = mails.filter((one) => one.before && one.base === null);
    if (filed.length && often(50)) await putBack(some(filed));
    await settle();
    expect(wrong(), `round ${round}, after people`).toEqual([]);
  }

  expect(it.box.mails().filter((one) => one.messageId!.startsWith('m')).length).toBe(MAILS);
  // One turn for each mail, and no more than one record of it.
  expect(it.one.store.db.prepare("SELECT count(*) FROM (SELECT n.message FROM action_messages n JOIN actions a ON a.id = n.action WHERE a.what ->> 'do' = 'rule' AND n.message <> n.thread GROUP BY n.message HAVING count(*) > 1)").pluck().get()).toBe(0);
  sound(it.file());
}, Math.max(110_000, MAILS * 60));
