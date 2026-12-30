/**
 * The crash test. The real server runs as a process of its own and is killed again and again, at any moment and at the worst ones. People write, press Send twice or in two tabs, take back, and answer its questions.
 * Meanwhile lines break, people are refused, backups are made and brought back. The mail server outside writes down everything it takes for each person, and every word of our server is held against that.
 *   node server/send/test/crash.ts [operations, 10000] [seed]
 */
import { fork, type ChildProcess } from 'node:child_process';
import { mkdirSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Api } from '../../../shared/api.ts';
import type { Draft, Outgoing } from '../../../shared/types.ts';
import { startFakeDeft } from '../../../test/fake-deft/index.ts';
import { filesIn, folder } from '../../../test/help/store.ts';
import { Page, type Answered, type Asking } from '../../../test/help/server.ts';
import type { Config } from '../../config.ts';
import { dice } from '../../providers/imap/test/dice.ts';
import { freePort } from '../../providers/imap/test/rig.ts';
import { filesFolder, namedFiles } from '../../store/files.ts';
import { openStore } from '../../store/index.ts';
import { restore } from '../../store/restore.ts';
import { tidy } from '../dispatch.ts';
import { migrations } from '../index.ts';
import { NOT_TO_WHOM } from '../outgoing.ts';
import type { Birth, Do, Say } from './child.ts';
import { DOUBT, STAGES, world, type Fault } from './world.ts';

const SPEED = 40, MINUTE = 60_000, HOUR = 60 * MINUTE;
const sleep = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
const uuid = () => crypto.randomUUID();
const add = (one: Record<string, number>, name: string, count = 1) => { one[name] = (one[name] ?? 0) + count; };

export type Result = {
  operations: number; presses: number; mails: number; people: number; kills: number; stops: number; restores: number; twins: number; backups: number; seconds: number;
  /** What must be nothing. */
  doubles: number; wrong: string[]; unsureWithoutFault: string[]; mostUnsurePerKill: number;
  unsure: { byKill: number; byLine: number }; found: number; faults: Record<string, number>; did: Record<string, number>;
};
export type Options = { operations: number; seed: number; /** How many people write at once. */ people?: number; /** The mean time between two kills. */ pause?: number; /** How often a backup comes back after a kill, from 0 to 1. */ restores?: number; /** Nothing new is begun after this, when enough has happened. On a busy machine that takes longer, and it goes on until then. */ seconds?: number; filesSent?: boolean; say?: (line: string) => void };

export async function run({ operations, seed, people = 24, pause = 1200, restores = 0.09, seconds = Infinity, filesSent = seed % 2 === 0, say = () => {} }: Options): Promise<Result> {
  const chance = dice(seed), place = folder(), backups = join(place.path, 'backups'), zero = Date.now(), began = performance.now(), now = () => Math.round(zero + (Date.now() - zero) * SPEED);
  mkdirSync(backups);
  const deft = await startFakeDeft({ now }), outside = await world(chance, now, { filesSent, faults: 0.2, heard: (subject, words) => note(subject, words) });
  const config: Config = { url: 'http://localhost:8790', deft: { url: deft.url, api: deft.url }, workspace: null, host: '127.0.0.1', port: await freePort(), ...filesIn(place.path), backups, google: null, microsoft: null, net: {}, gmailApiAgents: true };
  const result: Result = { operations, presses: 0, mails: 0, people: 0, kills: 0, stops: 0, restores: 0, twins: 0, backups: 0, seconds: 0, doubles: 0, wrong: [], unsureWithoutFault: [], mostUnsurePerKill: 0, unsure: { byKill: 0, byLine: 0 }, found: 0, faults: outside.faults, did: {} };
  /** What happened to each mail, to be read when something is wrong with it. */
  const trace = new Map<string, string[]>(), note = (subject: string, words: string) => { const all = trace.get(subject) ?? []; if (all.at(-1)?.split(' ms ')[1] !== words) all.push(`${Math.round(performance.now() - began)} ms ${words}`); trace.set(subject, all); };
  const wrong = (words: string) => { if (result.wrong.length < 50 && !result.wrong.includes(words)) { result.wrong.push(words); say([`WRONG ${words}`, ...trace.get(/M\d+-\d+/.exec(words)?.[0] ?? '') ?? []].join('\n    ')); } }, did = (what: string) => add(result.did, what);

  // ── The server, and its end ───────────────────────────────────
  let child: ChildProcess | null = null, epoch = 0;
  /** When each server was started, by its own clock. What it found in the middle it wrote down after that, and before the next one. */
  const born: number[] = [];
  const env = { ...process.env, CRASH_BIRTH: JSON.stringify({ config, smtp: outside.smtp, mailbox: outside.mailbox, ca: outside.ca, filesSent, zero, speed: SPEED } satisfies Birth) };
  /** One process. Null when it was not let in. */
  const spawnOne = () => new Promise<ChildProcess | null>((done, fail) => {
    const one = fork(join(import.meta.dirname, 'child.ts'), [], { env, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    one.on('message', (what: Say) => {
      if ('ready' in what) done(one);
      if ('cannot' in what) { if (!/Another server already works with/.test(what.cannot)) wrong(`it did not start: ${what.cannot}`); done(null); }
      if ('did' in what) result.backups++;
      if ('log' in what && /^(error|send:)/.test(what.log)) { did('faults in the log'); say(what.log); }
    });
    one.once('error', fail).once('exit', () => done(null));
  });
  const birth = async () => {
    born.push(now());
    // Now and then two are started at the same moment. One of them gets the data, the other says so and ends.
    const twins = chance.chance(0.15), all = (await Promise.all(twins ? [spawnOne(), spawnOne()] : [spawnOne()])).filter((one) => one !== null);
    if (twins) result.twins++;
    if (all.length !== 1) wrong(`${all.length} servers work with the same data`);
    child = all[0] ?? null;
    if (!child) throw new Error('the server did not start');
  };
  const gone = (one: ChildProcess) => new Promise<void>((done) => { if (one.exitCode !== null || one.signalCode !== null) done(); else one.once('exit', () => done()); });
  const kill = async () => { const one = child!; child = null; one.kill('SIGKILL'); await gone(one); result.kills++; };
  const stop = async () => { const one = child!; child = null; one.send('stop' satisfies Do); await gone(one); result.stops++; };

  // ── The page of one person ────────────────────────────────────
  const page = new Page(`http://127.0.0.1:${config.port}`);
  let signing: Promise<void> | null = null;
  const signIn = () => signing ??= (async () => {
    for (;;) {
      try {
        const start = await page.ask('signInStart', { session: null, in: { way: 'page', browser: page.browser } });
        if (start.status === 200) {
          const back = await deft.agree(start.body.url, 'u_maya'), end = await page.ask('signInFinish', { session: null, in: { code: back.searchParams.get('code'), state: back.searchParams.get('state'), browser: page.browser } });
          if (end.status === 200) { page.session = end.body.session; const me = await page.ask('me'); if (me.status === 200) { page.server = me.body.server; return; } }
        }
      } catch { /* The server or Deft is away. */ }
      await sleep(40);
    }
  })().finally(() => { signing = null; });
  /** Null: no answer came, and nobody knows what was done. */
  const ask = async (name: keyof Api, asking: Asking = {}): Promise<Answered | null> => {
    const session = page.session;
    let answer: Answered;
    try { answer = await page.ask(name, asking); } catch { await sleep(30); return null; }
    if (answer.status === 401) { if (page.session === session) await signIn(); return null; }
    if (answer.status >= 500) { did(`answered ${answer.body.error?.code}`); await sleep(30); return null; }
    return answer;
  };

  // ── What the server says, held against the truth ──────────────
  type View = { outgoing: Outgoing[]; drafts: Draft[]; epoch: number };
  const byKill = new Map<string, number>(), byLine = new Set<string>(), seen = new Set<string>(), back = new Set<string>();
  const STOPPED = 'The server stopped while this was going out.';
  const hold = (out: Outgoing, asked: number) => {
    seen.add(out.id);
    note(out.subject, `says ${out.id} ${out.state} ${out.hold ?? ''} ${out.copy} ${out.people.map((one) => `${one.email.split('@')[0]}:${one.is}`).join(' ')} (${out.text ?? ''})`);
    const truth = outside.byOperation.get(out.id), has = (email: string) => truth?.people.has(email) ?? false;
    for (const one of out.people) {
      if (one.is === 'accepted' && !has(one.email)) wrong(`${out.subject} ${out.id}: says ${one.email} has it, and that is not true`);
      if (one.is === 'refused' && has(one.email)) wrong(`${out.subject} ${out.id}: says ${one.email} does not have it, and that is not true`);
    }
    const waits = ['held', 'scheduled', 'queued'].includes(out.state) || (out.state === 'on-hold' && out.hold !== 'restored');
    if ((waits || out.state === 'refused') && truth && truth.at < asked) wrong(`${out.subject} ${out.id}: says ${out.state}, and it has gone`);
    if (out.state === 'accepted' && out.people.some((one) => one.is !== 'accepted') && !settled.has(out.id)) wrong(`${out.subject} ${out.id}: accepted, and not by everyone`);
    if (out.state === 'unsure') {
      if (out.text === STOPPED || (out.text === NOT_TO_WHOM && !byLine.has(out.id))) { byKill.set(out.id, born.findLastIndex((at) => at <= out.settledAt!)); }
      else if (outside.doubt.has(out.id)) byLine.add(out.id);
      else if (!result.unsureWithoutFault.includes(out.id)) result.unsureWithoutFault.push(out.id);
    } else if (out.state === 'accepted' && (byKill.has(out.id) || outside.doubt.has(out.id)) && !settled.has(out.id)) found.add(out.id);
  };
  const settled = new Set<string>(), found = new Set<string>();
  let over = false, waiting: ((view: View) => void)[] = [];
  /** How everything stands, asked for after this call. */
  const look = () => new Promise<View>((done) => { waiting.push(done); });
  const looking = (async () => {
    while (!over) {
      const some = waiting, at = epoch, asked = performance.now();
      waiting = [];
      if (some.length) {
        // First what is on its way, then the drafts: what comes back in between is seen twice and never not at all.
        const outgoing = await ask('outgoing'), drafts = outgoing && await ask('drafts');
        if (outgoing?.status === 200 && drafts?.status === 200 && at === epoch) {
          for (const out of outgoing.body.outgoing as Outgoing[]) hold(out, asked);
          for (const done of some) done({ outgoing: outgoing.body.outgoing, drafts: drafts.body.drafts, epoch: at });
        } else waiting.push(...some);
      }
      await sleep(25);
    }
  })();

  // ── What a person does with one mail ──────────────────────────
  const words = new Map<string, string>();
  /** For whom each mail is, and whom the person gave up on. After a restore the server can ask about a mail that was over long ago. */
  const minds = new Map<number, { wanted: Set<string>; given: Set<string>; spare: number; version: number }>();
  const life = async (n: number): Promise<void> => {
    const known = minds.get(n), mind = known ?? { wanted: new Set<string>(), given: new Set<string>(), spare: 0, version: 0 }, { wanted, given } = mind;
    minds.set(n, mind);
    const subject = `M${seed}-${n}`, has = (email: string) => (outside.got.get(subject)?.get(email) ?? 0) > 0;
    let backs = known ? 2 : 0, stuck = 0;
    const somebody = (bad = false) => { const email = `p${n}-${++mind.spare}@far.example`; if (bad) outside.unknown.add(email); wanted.add(email); return email; };
    if (!known) for (let i = 0, count = 1 + chance.below(3); i < count; i++) somebody(chance.chance(0.12));
    const to = (all: Iterable<string>) => { const [first, ...rest] = all; return { to: first ? [{ name: '', email: first }] : [], cc: rest.slice(0, 1).map((email) => ({ name: '', email })), bcc: rest.slice(1).map((email) => ({ name: '', email })) }; };
    const everybody = (draft: Draft) => [...draft.to, ...draft.cc, ...draft.bcc].map((one) => one.email), mark = () => `W${n}-${++mind.version}-`;
    /** What was pressed and had no answer. It is pressed again exactly as it was, also with the old number of the server. */
    let open: { name: keyof Api; asking: Asking; done?: (answer: Answered) => void } | null = null, saved: { id: string; revision: number; epoch: number } | null = null;
    const press = async (name: keyof Api, asking: Asking, done?: (answer: Answered) => void) => {
      const whole = { ...asking, server: asking.server ?? page.server };
      const answer = await ask(name, whole);
      note(subject, `${name} ${JSON.stringify({ ...asking.params, ...(asking.in as object), html: undefined, mailbox: undefined })} → ${answer ? `${answer.status} ${answer.body.error?.code ?? ''}` : 'no answer'}`);
      if (!answer) { open = { name, asking: whole, ...(done ? { done } : {}) }; return null; }
      open = null;
      if (answer.body.error?.code === 'server-restored') { did('refused after a restore'); return null; }
      if (answer.status === 200) done?.(answer);
      return answer;
    };
    const send = async (draft: Draft, marked: string, how: object = {}) => {
      const key = uuid(), one = (more: object = {}) => press('send', { params: { id: draft.id }, in: { revision: draft.revision, key, ...(draft.mayHaveGone ? { sureItDidNotGo: true } : {}), ...how, ...more } }, ({ body }) => { words.set(body.id, marked); });
      result.presses++;
      const kind = chance.next();
      if (kind < 0.6) { await one(); return; }
      did(kind < 0.8 ? 'double presses' : 'presses in two tabs');
      result.presses++;
      const both = await Promise.all([one(), one(kind < 0.8 ? {} : { key: uuid() })]), ids = new Set(both.flatMap((answer) => (answer?.status === 200 ? [answer.body.id as string] : [])));
      if (ids.size > 1) wrong(`${subject}: two presses made two mails`);
    };

    for (;;) {
      // The page asks again until it has an answer.
      if (open) { const { name, asking, done } = open; open = null; await press(name, asking, done); continue; }
      const view = await look(), mine = view.outgoing.filter((one) => one.subject === subject), [draft] = view.drafts.filter((one) => one.subject === subject);
      if (++stuck > 3000) { wrong(`${subject} does not come to an end: ${JSON.stringify({ mine, draft })}`); return; }
      const live = mine.find((one) => ['held', 'scheduled', 'queued', 'sending'].includes(one.state));
      if (live) {
        if (live.state !== 'sending' && backs < 2 && chance.chance(0.02)) {
          backs++;
          await press('takeBack', { params: { id: live.id } }, () => { did('taken back'); back.add(live.id); if (outside.byOperation.has(live.id)) wrong(`${subject}: taken back, and it has gone`); });
        }
        continue;
      }
      const question = mine.find((one) => ['partly', 'unsure', 'on-hold'].includes(one.state));
      if (question) {
        const { id, state, hold: why } = question, settle = (say: string, done?: (answer: Answered) => void) => press('settle', { params: { id }, in: { key: uuid(), say } }, (answer) => { did(say); done?.(answer); });
        const no = question.people.filter((one) => one.is === 'refused').map((one) => one.email), open_ = question.people.filter((one) => one.is !== 'refused').map((one) => one.email);
        /** From before a restore: the others may have been sent it again since. Nothing sends it to them from here. */
        const old = why === 'restored', draftBack = () => settle('back-to-draft', ({ body }) => { if (!body.draft.mayHaveGone) wrong(`${subject}: back from ${why ?? state} without a warning`); });
        if (old && no.length && chance.chance(0.1)) { if ((await settle('send-again'))?.status === 200) wrong(`${subject}: sent again to people of whom nobody knows after a restore`); continue; }
        const again = state === 'partly' ? !old : state === 'unsure' && !old && no.length > 0 && chance.chance(0.3);
        if (state === 'partly' && (no.some(has) || chance.chance(0.3))) { settled.add(id); no.forEach((one) => given.add(one)); await settle('it-went'); continue; }
        if (state === 'partly' && old) { await draftBack(); continue; }
        if (again) {
          if (chance.chance(0.8)) no.forEach((one) => outside.unknown.delete(one));
          const key = uuid(), once = (more = key) => press('settle', { params: { id }, in: { key: more, say: 'send-again' } }, ({ body }) => { did(`send-again, ${state}`); result.presses++; if (body.outgoing.people.some((one: { email: string }) => !no.includes(one.email))) wrong(`${subject}: sent again to somebody who had no clear no`); if (words.has(id)) words.set(body.outgoing.id, words.get(id)!); });
          const ids = new Set((await Promise.all(chance.chance(0.3) ? [once(), once(chance.chance(0.5) ? key : uuid())] : [once()])).flatMap((answer) => (answer?.status === 200 ? [answer.body.outgoing.id as string] : [])));
          if (ids.size > 1) wrong(`${subject}: sent again twice`);
          continue;
        }
        if (state === 'unsure' || why === 'restored') {
          // Sometimes the person waits: the server looks in Sent by itself. Then they ask around, and say what is true.
          if (state === 'unsure' && stuck % 4 && chance.chance(0.7)) continue;
          if (open_.some(has)) { settled.add(id); no.forEach((one) => given.add(one)); question.people.filter((one) => !has(one.email)).forEach((one) => given.add(one.email)); await settle('it-went'); } else await draftBack();
          continue;
        }
        if (chance.chance(0.6)) await settle('release'); else await settle('back-to-draft');
        continue;
      }
      if (draft) {
        if (saved && saved.id === draft.id && saved.epoch === view.epoch && draft.revision < saved.revision) wrong(`${subject}: words that were saved are gone`);
        // The draft warns, so the person asks around first. Without a warning they simply send it.
        const got = draft.mayHaveGone ? everybody(draft).filter(has) : [], refused = mine.some((one) => one.state === 'refused') ? everybody(draft).filter((one) => outside.unknown.has(one)) : [];
        if (got.length === everybody(draft).length) { await press('dropDraft', { params: { id: draft.id } }, () => did('dropped')); continue; }
        let ready = draft, marked = /W\d+-\d+-/.exec(draft.html)?.[0] ?? '';
        if (got.length || refused.length || chance.chance(0.3)) {
          // An address was wrong: the person corrects it, or lets it be.
          const rest = everybody(draft).filter((one) => !got.includes(one) && !refused.includes(one));
          for (const one of refused) { given.add(one); if (chance.chance(0.7) || !rest.length) rest.push(somebody()); }
          const next = mark(), answer = await press('saveDraft', { params: { id: draft.id }, in: { revision: draft.revision, html: `<p>${next}</p>`, ...to(rest) } });
          if (answer?.status !== 200) continue;
          if (answer.body.also) wrong(`${subject}: one save made two versions`);
          ready = answer.body.draft; marked = next; saved = { id: ready.id, revision: ready.revision, epoch: view.epoch };
        }
        const kind = chance.next();
        await send(ready, marked, kind < 0.06 ? { pressedAt: now() - 2 * HOUR } : kind < 0.12 ? { at: now() + 12_000 } : kind < 0.2 ? { pressedAt: now() - MINUTE } : {});
        continue;
      }
      // Nothing is left of it. Either all have it, or it was written after the backup that came back.
      const missing = [...wanted].filter((one) => !given.has(one) && !has(one));
      if (!missing.length) return;
      if (mind.version && view.epoch === 0) wrong(`${subject}: nothing is left of it, and ${missing.join(', ')} did not get it`);
      await press('newDraft', { in: { mode: 'new', mailbox, key: uuid(), subject, html: `<p>${mark()}</p>`, ...to(missing) } });
    }
  };

  // ── Begin ─────────────────────────────────────────────────────
  const parts = { send: migrations }, open = () => openStore(config, { now, parts });
  await birth();
  await signIn();
  await ask('settings', { in: { undoSeconds: 5 } });
  await stop();
  const store = open(), person = store.db.prepare("SELECT id FROM people WHERE person = 'u_maya'").pluck().get() as string;
  const mailbox = store.addMailbox({ person, kind: 'fake', name: 'Maya', email: 'maya@studio.example', signIn: { box: 'maya@studio.example' }, sendAs: [{ name: 'Maya', email: 'maya@studio.example', from: 'provider' }] });
  store.close();
  // The copies from before there was a mailbox. With one of those nobody could write anything.
  for (const name of readdirSync(backups)) rmSync(join(backups, name), { recursive: true });
  Object.assign(result, { stops: 0, kills: 0 });
  await birth();

  let next = 0, ended = 0;
  const enough = () => ended > 60 && result.kills > 7 && Object.values(outside.faults).reduce((sum, times) => sum + times) > 10;
  const more = () => { const spent = (performance.now() - began) / 1000; return next < operations && (spent < seconds || !enough()); };
  const writers = Promise.all(Array.from({ length: people }, async () => { while (more()) { await life(++next); if (++ended % 250 === 0) say(`${ended} of ${operations}, ${result.kills} kills, ${result.restores} restores, ${Math.round((performance.now() - began) / 1000)} s`); } }));

  // ── And everything that goes wrong ────────────────────────────
  while (more()) {
    await Promise.race([sleep(pause * (0.2 + chance.next() * 1.6)), writers]);
    if (!more()) break;
    const what = chance.next();
    if (what < 0.12) { child!.send('backup' satisfies Do); await sleep(chance.below(150)); if (chance.chance(0.6)) continue; }
    if (what > 0.96) { did('Deft away'); await deft.unreachable(); await sleep(150); await deft.reachable(); continue; }
    if (what > 0.9) { await stop(); await birth(); continue; }
    if (what > 0.5) {
      // At the next mail, at the worst moment of it.
      const at = chance.one(STAGES), one = child!;
      await Promise.race([new Promise<void>((done) => outside.when(at, () => { one.kill('SIGKILL'); did(`killed at ${at}`); done(); })), sleep(1500)]);
      outside.forget();
    }
    await kill();
    // A backup is a picture of an earlier moment. What went out since is not in it.
    const copies = readdirSync(backups).filter((name) => name.endsWith('.backup')).sort().slice(-4);
    if (copies.length > 1 && chance.chance(restores)) { epoch++; for (const subject of trace.keys()) note(subject, 'a backup came back'); restore(config, join(backups, chance.one(copies)), () => {}, now()); result.restores++; }
    await birth();
  }
  outside.calm();
  await writers;
  // The last restore can bring back questions about mail that was over. The person answers those too.
  for (;;) {
    const view = await look(), open = new Set([...view.outgoing.filter((one) => !['accepted', 'refused'].includes(one.state)), ...view.drafts].map((one) => Number(one.subject.split('-')[1])));
    if (open.size) { await Promise.all([...open].map(life)); continue; }
    // Mail goes before copies, so the last copies for Sent come after it.
    if (view.outgoing.every((one) => one.state !== 'accepted' || one.copy === 'filed')) break;
  }
  for (const [n, { wanted }] of minds) { const got = outside.got.get(`M${seed}-${n}`); result.mails++; result.people += [...wanted].filter((one) => got?.has(one)).length; }
  over = true;
  result.operations = next;
  await looking;
  await stop();
  result.stops--;

  // ── At the end: every row against the truth ───────────────────
  const last = open(), { db } = last;
  const rows = db.prepare('SELECT o.id, o.subject, o.state, o.hold, o.closed_at, o.copy, p.email, p.state AS "is" FROM outgoing o JOIN outgoing_people p ON p.outgoing = o.id').all() as { id: string; subject: string; state: string; hold: string | null; closed_at: number | null; copy: string; email: string; is: string }[];
  for (const row of rows) {
    const has = outside.byOperation.get(row.id)?.people.has(row.email) ?? false;
    if (row.is === 'accepted' && !has) wrong(`${row.subject} at the end ${row.id} says ${row.email} has it`);
    if (row.is === 'refused' && has) wrong(`${row.subject} at the end ${row.id} says ${row.email} does not have it`);
    if (has && row.is === 'waiting' && row.hold !== 'restored' && !settled.has(row.id) && row.closed_at === null) wrong(`${row.subject} at the end ${row.id} knows nothing of ${row.email}`);
    if (row.closed_at === null && !['accepted', 'refused'].includes(row.state)) wrong(`${row.subject} at the end ${row.id} is still ${row.state}`);
    if (row.state === 'accepted' && !filesSent && !settled.has(row.id) && (row.copy !== 'filed' || outside.sent.get(row.id)?.length !== 1)) wrong(`${row.subject} at the end ${row.id} has ${outside.sent.get(row.id)?.length ?? 0} copies in Sent (${row.copy})`);
  }
  for (const id of back) if (outside.byOperation.has(id)) wrong(`${id} was taken back, and it has gone`);
  for (const [id, one] of outside.byOperation) { if (one.times > 1) wrong(`${id} went ${one.times} times`); if (words.has(id) && one.words !== words.get(id)) wrong(`${id} went with other words: ${one.words}, not ${words.get(id)}`); }
  for (const [id, copies] of outside.sent) if (copies.length > 1) wrong(`${id} lies in Sent ${copies.length} times`);
  for (const [subject, one] of outside.got) for (const [email, times] of one) if (times > 1) { result.doubles += times - 1; wrong(`${email} got ${subject} ${times} times`); }
  tidy({ store: last, config });
  const lie = readdirSync(filesFolder(config.data)).length, named = namedFiles(db).length;
  if (lie !== named) wrong(`${lie} files lie in the folder, and ${named} are named`);
  last.close();

  const perKill = [...Map.groupBy(byKill.values(), (one) => one).values()].map((one) => one.length);
  Object.assign(result, { mostUnsurePerKill: Math.max(0, ...perKill), unsure: { byKill: byKill.size, byLine: byLine.size }, found: found.size, seconds: Math.round((performance.now() - began) / 1000) });
  await outside.close(); await deft.stop(); place.remove();
  return result;
}

/** One after the other everything is right. */
export const verdict = (all: Result[]) => all.every((one) => !one.doubles && !one.wrong.length && !one.unsureWithoutFault.length && one.mostUnsurePerKill <= 1);

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const operations = Number(process.argv[2] ?? 10_000), seed = Number(process.argv[3] ?? 1), part = process.env.CRASH_PART;
  if (part) process.send!(await run({ operations: Number(part), seed, say: (line) => console.log(`[${seed}] ${line}`) }));
  else {
    // Many small worlds, some of them beside each other, each with one server and one mailbox: then a kill can leave at most one mail in doubt.
    const SHARE = 625, count = Math.max(1, Math.ceil(operations / SHARE)), all: Result[] = [], left = Array.from({ length: count }, (_, i) => i);
    const one = (i: number) => new Promise<Result>((done, fail) => {
      const share = Math.floor(operations / count) + (i < operations % count ? 1 : 0), world = fork(fileURLToPath(import.meta.url), [String(share), String(seed + i)], { env: { ...process.env, CRASH_PART: String(share) }, execArgv: [] });
      let told = false;
      world.once('message', (result) => { told = true; done(result as Result); world.disconnect(); }).once('exit', (code) => { if (!told) fail(new Error(`world ${seed + i} ended with ${code}`)); });
    });
    await Promise.all(Array.from({ length: Math.max(1, availableParallelism()) }, async () => { for (let i = left.shift(); i !== undefined; i = left.shift()) all.push(await one(i)); }));
    const sum = (pick: (one: Result) => number) => all.reduce((total, one) => total + pick(one), 0), merged = (pick: (one: Result) => Record<string, number>) => { const out: Record<string, number> = {}; for (const one of all) for (const [name, times] of Object.entries(pick(one))) add(out, name, times); return out; };
    const faults = merged((one) => one.faults);
    console.log(JSON.stringify({
      worlds: count, operations: sum((one) => one.operations), mails: sum((one) => one.mails), people: sum((one) => one.people), presses: sum((one) => one.presses), kills: sum((one) => one.kills), stops: sum((one) => one.stops), restores: sum((one) => one.restores), twins: sum((one) => one.twins), backups: sum((one) => one.backups),
      faults, leftInDoubt: Object.entries(faults).reduce((total, [name, times]) => total + (DOUBT.has(name as Fault) ? times : 0), 0), did: merged((one) => one.did),
      doubles: sum((one) => one.doubles), wrongWords: sum((one) => one.wrong.length), unsureWithoutFault: sum((one) => one.unsureWithoutFault.length), unsureByKill: sum((one) => one.unsure.byKill), mostUnsurePerKill: Math.max(...all.map((one) => one.mostUnsurePerKill)), unsureByLine: sum((one) => one.unsure.byLine), foundInSent: sum((one) => one.found), seconds: Math.round(performance.now() / 1000),
    }, null, 1));
    for (const words of all.flatMap((one) => one.wrong)) console.log(`WRONG ${words}`);
    if (!verdict(all)) process.exitCode = 1;
  }
}
