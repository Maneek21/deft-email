/** Who gets a mail, and how often: what goes back to a draft, second tries, chosen hours, the keys of presses, the copy in Sent, and whose the draft is. */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import type { Outgoing } from '../../shared/types.ts';
import { until, type Page } from '../../test/help/server.ts';
import { filesIn, folder } from '../../test/help/store.ts';
import type { FakeOptions } from '../providers/fake/index.ts';
import { restore } from '../store/restore.ts';
import { tidy } from './dispatch.ts';
import { NOT_TO_WHOM, WHOM_CHANGED } from './outgoing.ts';
import { newest, quiet, start, type It } from './test/start.ts';

let it: It;
afterEach(async () => { await it.one.stop(); });
const people = (...names: string[]) => names.map((name) => ({ name: '', email: `${name}@northwind.example` }));
const at = (name: string) => `${name}@northwind.example`;
const names = (draft: { to: { email: string }[]; cc: { email: string }[]; bcc: { email: string }[] }) => [...draft.to, ...draft.cc, ...draft.bcc].map((one) => one.email.split('@')[0]);
const MINUTE = 60_000, HOUR = 60 * MINUTE;

/** Ines has it, Gone got a clear no, and of Bea nobody knows. Then the ones with a clear no get a second mail. */
async function mixed() {
  it = await start();
  it.box.behaviour.people = { [at('gone')]: 'refused', [at('bea')]: 'unsure' };
  const { id } = (await it.send(await it.draft({ to: people('ines', 'bea', 'gone') }))).body;
  it.go();
  await it.state(id, 'unsure');
  it.box.behaviour.people = {};
  return id as string;
}

describe('back to a draft', () => {
  test('leaves out whom a second try is going to, or went to, and says who that is', async () => {
    const id = await mixed(), again = (await it.settle(id, 'send-again')).body.outgoing as Outgoing;
    const { draft } = (await it.settle(id, 'back-to-draft')).body;
    expect(names(draft)).toEqual(['bea']);
    expect(draft.mayHaveGone).toContain('It is no longer to ines@northwind.example, who got it.');
    expect(draft.mayHaveGone).toContain('gone@northwind.example is in a second mail, so not in this one.');
    it.go();
    await it.state(again.id, 'accepted');
    expect(it.box.went.map((mail) => mail.to)).toEqual([[at('bea'), at('ines')], [at('gone')]]);
  });
  test('whoever has the second mail is named as one who got it', async () => {
    const id = await mixed(), again = (await it.settle(id, 'send-again')).body.outgoing;
    it.go();
    await it.state(again.id, 'accepted');
    const { draft } = (await it.settle(id, 'back-to-draft')).body;
    expect([names(draft), draft.mayHaveGone.replace(/^.*?It is/, 'It is')]).toEqual([['bea'], 'It is no longer to gone@northwind.example, ines@northwind.example, who got it.']);
  });
  test.each(['taken back', 'refused'])('a second try that was %s has them in its own draft, and not in both', async (how) => {
    const id = await mixed(), again = (await it.settle(id, 'send-again')).body.outgoing;
    if (how === 'refused') { it.box.behaviour.people = { [at('gone')]: 'refused' }; it.go(); await it.state(again.id, 'refused'); } else await it.takeBack(again.id);
    const { draft } = (await it.settle(id, 'back-to-draft')).body;
    expect([names(draft), draft.mayHaveGone.includes('gone@northwind.example is in another draft, so not in this one.')]).toEqual([['bea'], true]);
    expect((await it.drafts()).map(names).sort()).toEqual([['bea'], ['gone']]);
  });
  test('when the draft of the second try was thrown away, nobody else looks after them: they stay', async () => {
    const id = await mixed(), again = (await it.settle(id, 'send-again')).body.outgoing;
    await it.takeBack(again.id);
    await it.maya.ask('dropDraft', { params: { id: again.draft } });
    expect(names((await it.settle(id, 'back-to-draft')).body.draft)).toEqual(['bea', 'gone']);
  });
});

describe('two tabs in which Send was pressed at the same moment', () => {
  test.each(['refused', 'taken back'])('when the first mail was %s before the second press is heard, nothing goes, and the draft says that it changed', async (how) => {
    it = await start();
    const draft = await it.draft(), { id } = (await it.send(draft)).body;
    if (how === 'refused') { it.box.behaviour.people = { [at('ines')]: 'refused' }; it.go(); await it.state(id, 'refused'); it.box.behaviour.people = {}; } else await it.takeBack(id);
    expect((await it.send(draft)).body.error).toMatchObject({ code: 'newer-draft', fix: 'Look at it, then send it.' });
    it.go();
    await quiet();
    expect(it.box.went).toEqual([]);
    // Whoever looks at it as it is now can send it. Saying once more that it is to come back changes nothing about it.
    const [now] = await it.drafts();
    expect((await it.takeBack(id)).body.draft.revision).toBe(now.revision);
    const { id: second } = (await it.send(now)).body;
    it.go();
    await it.state(second, 'accepted');
    expect(it.box.went.length).toBe(1);
  });
  test('a tab that has not heard yet that the draft came back can go on writing: there is one draft', async () => {
    it = await start();
    const draft = await it.draft();
    await it.takeBack((await it.send(draft)).body.id);
    const { also, draft: now } = (await it.save(draft, { html: '<p>The blue one.</p>' })).body;
    expect([also, now.revision, (await it.drafts()).length]).toEqual([null, draft.revision + 2, 1]);
    // From here on it is an older version, like any other.
    expect((await it.save(draft, { html: '<p>The red one.</p>' })).body.also).toMatchObject({ html: '<p>The blue one.</p>' });
  });
  test('the copy in Drafts is still the same one when the draft comes back', async () => {
    it = await start();
    const copy = () => it.one.store.db.prepare('SELECT c.revision, c.mark, d.revision AS now FROM draft_copies c JOIN drafts d ON d.id = c.draft').get() as { revision: number; mark: string | null; now: number } | undefined;
    const draft = await it.draft();
    await until(() => copy()?.mark);
    const calls = it.box.calls.saveDraft;
    await it.takeBack((await it.send(draft)).body.id);
    expect(copy()).toMatchObject({ revision: draft.revision + 1, now: draft.revision + 1 });
    expect(it.box.calls.saveDraft).toBe(calls);
  });
});

describe('after a restore', () => {
  /** The server comes back as it was when `before` ended. */
  const back = async (before: () => Promise<unknown>, after: () => Promise<unknown> = async () => {}, style: FakeOptions['style'] = 'folders') => {
    const place = folder(), backups = join(place.path, 'backups');
    mkdirSync(backups);
    it = await start(style, { rig: { path: place.path, config: { backups } } });
    await before();
    await it.one.deps.backup.run();
    await after();
    await it.one.restart(() => restore(filesIn(place.path), newest(backups), () => {}, it.one.now()));
    return it.one.signIn('u_maya', it.one.page());
  };
  test('a mail from before is not sent again to those with a clear no: it goes back to a draft that warns', async () => {
    let id = '', two = '';
    const maya = await back(async () => {
      it.box.behaviour.people = { [at('gone')]: 'refused' };
      id = (await it.send(await it.draft({ to: people('ines', 'gone') }))).body.id;
      it.go();
      await it.state(id, 'partly');
      it.box.behaviour.people = { [at('gone')]: 'refused', [at('bea')]: 'unsure' };
      two = (await it.send(await it.draft({ to: people('bea', 'gone') }))).body.id;
      it.go();
      await it.state(two, 'unsure');
      it.box.behaviour.people = {};
    }, async () => { const again = (await it.settle(id, 'send-again')).body.outgoing; it.go(); await it.state(again.id, 'accepted'); });
    for (const one of [id, two]) expect((await it.settle(one, 'send-again', undefined, maya)).body.error).toMatchObject({ code: 'may-have-gone', fix: 'Take it back as a draft. It warns.' });
    expect((await maya.ask('outgoing')).body.outgoing.map((one: Outgoing) => [one.state, one.hold]).sort()).toEqual([['partly', 'restored'], ['unsure', 'restored']]);
    const key = crypto.randomUUID(), { draft } = (await it.settle(id, 'back-to-draft', key, maya)).body;
    expect([names(draft), draft.mayHaveGone]).toEqual([['gone'], expect.stringMatching(/^This may have gone out already.*no longer to ines@northwind.example, who got it\.$/)]);
    expect((await it.settle(id, 'back-to-draft', key, maya)).body.draft.id).toBe(draft.id);
    expect((await maya.ask('outgoing')).body.outgoing.map((one: Outgoing) => one.id)).toEqual([two]);
    // The person looked, and sends it all the same.
    expect((await it.send(draft, {}, maya)).body.error.code).toBe('may-have-gone');
    expect((await it.send(draft, { sureItDidNotGo: true }, maya)).status).toBe(200);
  });
  test('what slept before and is due stays where the provider has it', async () => {
    const maya = await back(async () => {
      const row = it.one.store.mail(it.mailbox).row(it.thread)!;
      await it.maya.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: it.thread, seen: row.version }], do: 'snooze', until: it.one.now() + HOUR } });
    }, async () => { it.box.elsewhere(it.box.mails('inbox')[0]!.ref, { place: 'archive' }); });
    await it.one.live(it.mailbox);
    it.one.clock.ahead += 2 * HOUR;
    it.one.deps.inside.emit('check', it.mailbox);
    await until(() => it.one.store.db.prepare('SELECT back_at IS NOT NULL FROM snoozes').pluck().get() === 1, 'it did not wake');
    await quiet(150);
    expect([it.box.mails('archive').length, it.box.mails('inbox').length, it.box.calls.apply ?? 0]).toEqual([1, 0, 0]);
    expect((await maya.ask('thread', { params: { id: it.thread } })).body.places).toEqual(['archive']);
  });
});

test('a mail with an hour still to come keeps it when it is let go; one whose time is over goes now', async () => {
  it = await start();
  const hour = it.one.now() + 5 * HOUR, late = { pressedAt: it.one.now() - 2 * HOUR }, later = (await it.send(await it.draft(), { at: hour, ...late })).body, now = (await it.send(await it.draft(), late)).body;
  expect([later.state, now.state]).toEqual(['on-hold', 'on-hold']);
  const key = crypto.randomUUID(), first = (await it.settle(later.id, 'release', key)).body.outgoing;
  expect([first.state, first.goesAt, (await it.settle(later.id, 'release', key)).body.outgoing.state]).toEqual(['scheduled', hour, 'scheduled']);
  await it.settle(now.id, 'release');
  await it.state(now.id, 'accepted');
  await quiet();
  expect(it.box.went.map((mail) => mail.operation)).toEqual([now.id]);
  it.go(5 * HOUR);
  await it.state(later.id, 'accepted');
});

describe('what is said about people', () => {
  test('"It went" on a mail that somebody refused: that person still did not get it', async () => {
    const id = await mixed();
    expect((await it.settle(id, 'it-went')).body.outgoing.state).toBe('partly');
  });
  test('of somebody the mail server said nothing about nobody can say that they have it, also when it lies in Sent', async () => {
    it = await start('labels');
    const provider = it.one.deps.providers.of(it.mailbox), real = provider.send.bind(provider);
    provider.send = async (mail, signal) => { const said = await real(mail, signal); return said.is === 'answered' ? { ...said, ref: null, people: said.people.filter((one) => one.email !== at('bea')) } : said; };
    const { id } = (await it.send(await it.draft({ to: people('ines', 'bea') }))).body;
    it.go();
    await until(() => it.row(id).copy === 'filed', 'it was not found in Sent');
    expect((await it.out(id)).people.map((one: { email: string; is: string }) => [one.email, one.is]).sort()).toEqual([[at('bea'), 'unsure'], [at('ines'), 'accepted']]);
    expect(it.row(id).state).toBe('unsure');
  });
  test('when somebody has changed at the provider to whom it goes, nobody is said to have it, also when it was written to one alone and lies in Sent', async () => {
    it = await start('labels');
    const provider = it.one.deps.providers.of(it.mailbox), real = provider.send.bind(provider);
    provider.send = async (mail, signal) => { const said = await real(mail, signal); return said.is === 'answered' ? { ...said, people: [], others: true } : said; };
    const { id } = (await it.send(await it.draft({ to: people('ines') }))).body;
    it.go();
    await it.state(id, 'unsure');
    it.one.deps.inside.emit('check', it.mailbox);
    await quiet();
    expect([it.row(id).state, it.row(id).text, (await it.out(id)).people.map((one: { is: string }) => one.is)]).toEqual(['unsure', NOT_TO_WHOM, ['unsure']]);
  });
  test('as long as such a one is not found in Sent, nobody says that it lies there, and it is looked for', async () => {
    it = await start('labels');
    const provider = it.one.deps.providers.of(it.mailbox), real = provider.send.bind(provider), said = () => [it.row(id).state, it.row(id).copy, it.row(id).text];
    let goes = async () => {};
    provider.send = async (mail) => { goes = async () => { await real(mail, new AbortController().signal); }; return { is: 'answered', ref: null, people: [], others: true }; };
    const { id } = (await it.send(await it.draft({ to: people('ines') }))).body;
    it.go();
    await it.state(id, 'unsure');
    await quiet();
    expect(said()).toEqual(['unsure', 'waiting', WHOM_CHANGED]);
    await goes();
    it.go();
    await until(() => it.row(id).copy === 'filed', 'it was not found in Sent');
    expect([said(), (await it.out(id)).people.map((one: { is: string }) => one.is)]).toEqual([['unsure', 'filed', NOT_TO_WHOM], ['unsure']]);
  });
});

describe('the time to take it back', () => {
  /** Something happens while the mail is built: the clock goes on, or mail comes in. */
  const during = (what: () => void | Promise<void>) => {
    const { auth } = it.one.deps, real = auth.settings.bind(auth);
    let done = false;
    auth.settings = (person) => { if (!done) { done = true; void Promise.resolve().then(what); } return real(person); };
  };
  test('counts from when the mail is written down', async () => {
    it = await start();
    const draft = await it.draft();
    during(() => { it.one.clock.ahead += 9000; });
    const out = (await it.send(draft)).body;
    expect(out.goesAt - it.one.now()).toBeGreaterThan(9000);
  });
  test('new mail that came while it was built holds one that was pressed offline', async () => {
    it = await start();
    const draft = await it.draft({ mode: 'reply', answers: it.message, thread: it.thread }), seen = it.one.store.mail(it.mailbox).row(it.thread)!.version, { db } = it.one.store.mail(it.mailbox);
    during(() => { db.prepare('UPDATE messages SET since = ?').run(seen + 10); });
    expect((await it.send(draft, { pressedAt: it.one.now() - MINUTE, seen })).body).toMatchObject({ state: 'on-hold', hold: 'newer-mail' });
  });
});

describe('the copy in Sent', () => {
  const copyOf = async (id: string) => (await it.out(id))?.copy;
  test('after ten tries the page says that it is missing. It is tried on, at least once a day, and until then the mail stays in its thread', async () => {
    it = await start();
    it.box.behaviour.noSentCopy = true;
    const { id } = (await it.send(await it.draft({ mode: 'reply', answers: it.message, thread: it.thread }))).body, gaps: number[] = [];
    it.go();
    await it.state(id, 'accepted');
    for (let tries = 1; tries <= 16; tries++) {
      await until(() => it.row(id).tries === tries, `no try ${tries}`);
      expect(it.row(id).copy).toBe(tries < 10 ? 'waiting' : 'failed');
      gaps.push(it.row(id).next_at! - it.one.now());
      it.one.clock.ahead += gaps.at(-1)! + 50;
      tidy(it.one.deps);
      it.go(0);
    }
    expect([Math.max(...gaps) <= 24 * HOUR, gaps.at(-1)! > 23 * HOUR, gaps.every((gap, i) => !i || gap >= gaps[i - 1]! - 1000)]).toEqual([true, true, true]);
    expect((await it.show()).messages.map((one: { mine: boolean; outgoing: Outgoing | null }) => one.outgoing?.copy ?? null)).toEqual([null, 'failed']);
    it.box.behaviour.noSentCopy = false;
    it.go(25 * HOUR);
    await until(() => it.box.mails('sent').length === 1 && it.row(id).copy === 'filed', 'it was not tried on');
  });
  test('what the person said about it does not take the mail out of its thread before its copy lies in Sent', async () => {
    it = await start();
    it.box.behaviour.loseSendAnswer = true; it.box.behaviour.noSentCopy = true;
    const { id } = (await it.send(await it.draft({ mode: 'reply', answers: it.message, thread: it.thread }))).body;
    it.go();
    await it.state(id, 'unsure');
    await it.settle(id, 'it-went');
    it.one.clock.ahead += 30 * HOUR;
    tidy(it.one.deps);
    expect([(await it.show()).messages.length, it.row(id).mail !== null]).toEqual([2, true]);
  });
  test('where the provider files by itself, nothing is called filed that nobody saw', async () => {
    it = await start('labels');
    it.box.behaviour.noSentCopy = true;
    const { id } = (await it.send(await it.draft())).body;
    it.go();
    await it.state(id, 'accepted');
    expect(await copyOf(id)).toBe('waiting');
    // It came late, and now it is there.
    const wire = it.box.went[0]!.wire;
    it.box.deliver({ raw: wire, place: 'sent' });
    it.go(MINUTE);
    await until(async () => await copyOf(id) === 'filed', 'it was not seen');
  });
  test('mail that is to go out has its turn first', async () => {
    it = await start();
    it.box.behaviour.noSentCopy = true;
    const first = (await it.send(await it.draft())).body;
    it.go();
    await it.state(first.id, 'accepted');
    await until(() => it.row(first.id).tries === 1);
    const second = (await it.send(await it.draft())).body, provider = it.one.deps.providers.of(it.mailbox), order: string[] = [], { fileCopy, send } = provider;
    provider.fileCopy = async (...given) => { order.push('copy'); return fileCopy!(...given); };
    provider.send = async (...given) => { order.push('mail'); return send(...given); };
    it.go(HOUR);
    await it.state(second.id, 'accepted');
    await until(() => order.includes('copy'));
    expect(order[0]).toBe('mail');
  });
  test('a mail server that hangs holds up nobody but its own mailbox', async () => {
    it = await start();
    const other = it.one.connect('u_maya', 'maya@second.example', { style: 'folders' });
    await it.one.live(other.id);
    it.box.behaviour.loseSendAnswer = true; other.box.behaviour.loseSendAnswer = true;
    const hanging = (await it.send(await it.draft())).body, fine = (await it.send(await it.draft({ mailbox: other.id, from: 'maya@second.example' }))).body;
    const hang = it.one.deps.providers.of(it.mailbox);
    hang.findSent = () => new Promise(() => {});
    it.go();
    await it.state(hanging.id, 'unsure'); await it.state(fine.id, 'unsure');
    other.box.deliver({ raw: other.box.went[0]!.wire, place: 'sent' });
    for (const _ of [1, 2]) { it.go(10_000); await quiet(20); }
    await it.state(fine.id, 'accepted');
    hang.findSent = async () => ({ is: 'absent' });
    // The one that hangs would wait for the end of the server.
    void it.one.deps.stopping;
  });
});

describe('the moment before the first byte', () => {
  test('the rights are looked at after the file was read', async () => {
    it = await start();
    it.one.share(it.mailbox, 'u_jonas', 'reply');
    const jonas = await it.one.signIn('u_jonas'), draft = await it.draft({}, jonas);
    await it.addFile(draft, 'film.bin', new Uint8Array(2_000_000).fill(7), undefined, jonas);
    const { id } = (await it.send((await it.drafts(jonas))[0], {}, jonas)).body, { vault, db } = it.one.store, open = vault.open.bind(vault);
    // The right is taken away while the finished mail comes from the disk.
    vault.open = (sealed, what) => { if (what.startsWith('file ')) db.prepare('DELETE FROM access').run(); return open(sealed, what); };
    it.go();
    await until(() => it.row(id).state === 'refused' || it.box.went.length);
    expect([it.row(id).text, it.box.went.length]).toEqual(['You may not send from this mailbox any more.', 0]);
  });
  test('the clock was set back: what never began and what was let go does not wait for the difference', async () => {
    it = await start();
    it.go(3 * HOUR);
    const hour = it.one.now() + HOUR, away = (await it.send(await it.draft())).body, later = (await it.send(await it.draft(), { at: hour })).body, { auth } = it.one.deps, real = auth.check.bind(auth);
    const { Refusal } = await import('../http.ts');
    auth.check = async (person, why) => { if (why === 'send') throw new Refusal(403, 'not-allowed', 'Not now.'); return real(person, why); };
    const held = (await it.send(await it.draft(), { pressedAt: it.one.now() - 2 * HOUR })).body;
    it.go();
    await until(() => it.row(away.id).next_at !== null && it.row(away.id).state === 'queued');
    await it.settle(held.id, 'release');
    await until(() => it.row(held.id).next_at !== null);
    // Its hour comes, and it waits for Deft like the others.
    it.go(HOUR);
    await until(() => it.row(later.id).state === 'queued');
    it.one.clock.ahead -= 4 * HOUR;
    auth.check = real;
    it.go(0);
    await it.state(away.id, 'accepted'); await it.state(held.id, 'accepted');
    await quiet();
    expect([it.row(later.id).state, it.row(later.id).goes_at]).toEqual(['scheduled', hour]);
    it.go(4 * HOUR + MINUTE);
    await it.state(later.id, 'accepted');
  });
});

describe('the key of a press', () => {
  const invited = async () => { it = await start('folders', { mail: { raw: readFileSync(join(import.meta.dirname, '../content/test/mails/invite-request.eml')) } }); };
  const answer = (say: string, key: string) => it.maya.ask('answerInvite', { params: { id: it.message }, in: { key, answer: say } });
  test('belongs to one draft, one mail and one kind: with another one it is refused', async () => {
    await invited();
    const key = crypto.randomUUID(), said = (await answer('yes', key)).body;
    expect(said.state).toBe('held');
    const other = await it.draft(), sent = crypto.randomUUID(), out = (await it.send(other, { key: sent })).body;
    const code = async (answered: Promise<{ status: number; body: { error?: { code: string } } }>) => { const { status, body } = await answered; return [status, body.error?.code]; };
    expect(await code(answer('no', key))).toEqual([409, 'not-understood']);
    expect(await code(answer('yes', sent))).toEqual([409, 'not-understood']);
    expect(await code(it.send(await it.draft(), { key }))).toEqual([409, 'not-understood']);
    expect(await code(it.maya.ask('unsubscribe', { params: { id: it.message }, in: { key, to: 'x@x.example' } }))).toEqual([409, 'not-understood']);
    it.box.behaviour.people = { [at('ines')]: 'accepted', [at('gone')]: 'refused' };
    const some = (await it.send(await it.draft({ to: people('ines', 'gone') }))).body;
    it.go();
    await it.state(some.id, 'partly');
    expect(await code(it.settle(some.id, 'send-again', sent))).toEqual([409, 'not-understood']);
    expect(it.row(out.id).state).toBe('accepted');
  });
  test('two equal answers to an invitation at the same moment are one mail', async () => {
    await invited();
    const both = await Promise.all([answer('yes', crypto.randomUUID()), answer('yes', crypto.randomUUID())]);
    expect(new Set(both.map((one) => one.body.id)).size).toBe(1);
    it.go();
    await it.state(both[0]!.body.id, 'accepted');
    expect(it.box.went.length).toBe(1);
  });
  test('one that got the mail of another press keeps that answer and never makes a mail of its own', async () => {
    await invited();
    const [a, b, c] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()], first = (await answer('yes', a)).body;
    expect((await answer('yes', b)).body.id).toBe(first.id);
    const no = (await answer('no', c)).body;
    expect((await answer('yes', b)).body.error.code).toBe('taken-back');
    it.go();
    await it.state(no.id, 'accepted');
    expect((await answer('yes', b)).body.error.code).toBe('taken-back');
    await quiet();
    expect(it.box.went.map((mail) => mail.operation)).toEqual([no.id]);
  });
});

describe('what is said is so', () => {
  test('"sent again already" only when it was: a second try that came back is a draft', async () => {
    it = await start();
    it.box.behaviour.people = { [at('gone')]: 'refused' };
    const { id } = (await it.send(await it.draft({ to: people('ines', 'gone') }))).body;
    it.go();
    await it.state(id, 'partly');
    const again = (await it.settle(id, 'send-again')).body.outgoing;
    expect((await it.settle(id, 'send-again')).body.error.code).toBe('sent-again');
    await it.takeBack(again.id);
    expect((await it.settle(id, 'send-again')).body.error).toMatchObject({ code: 'taken-back', fix: 'Look in Drafts.' });
  });
  test('while the mailbox fills nobody says that the answered mail is gone', async () => {
    it = await start();
    const draft = await it.draft({ mode: 'reply', answers: it.message, thread: it.thread }), file = it.one.store.mail(it.mailbox);
    file.setState('fill', { cursor: 'x', done: 0, over: false });
    file.drop(file.refs());
    expect((await it.send(draft)).body.error).toMatchObject({ code: 'still-filling', text: 'The mail you answer is still being fetched.' });
    file.setState('fill', { cursor: null, done: 0, over: true });
    expect((await it.send(draft)).body.error.code).toBe('answered-gone');
  });
});

test('a server that is told to stop while a copy is being put into Sent ends', async () => {
  it = await start();
  const { id } = (await it.send(await it.draft())).body, provider = it.one.deps.providers.of(it.mailbox);
  let asked = false;
  provider.fileCopy = (_mail, signal) => new Promise((_, fail) => { asked = true; signal.addEventListener('abort', () => fail(new Error('stopped'))); });
  it.go();
  await until(() => asked);
  await it.one.restart();
  expect([it.row(id).state, it.row(id).copy]).toEqual(['accepted', 'waiting']);
});

test('another hour for a mail that waits, or none: it stays the same mail word for word, only its date is another one, and it goes once', async () => {
  it = await start();
  const day = 24 * HOUR, soon = it.one.now() + day, draft = await it.draft({ bcc: people('bea') }), first = (await it.send(draft, { at: soon })).body as Outgoing;
  const hour = (id: string, given: { at?: number } = {}, page: Page = it.maya) => page.ask('hour', { params: { id }, in: given }), wire = () => Buffer.from(it.box.went.at(-1)!.wire).toString(), next = Math.floor((soon + 2 * day) / 1000) * 1000;
  expect((await hour(first.id, { at: next })).body).toMatchObject({ id: first.id, state: 'scheduled', goesAt: next });
  it.go(day + MINUTE);
  await quiet();
  expect([it.box.went.length, it.row(first.id).state]).toEqual([0, 'scheduled']);
  it.go(2 * day);
  await it.state(first.id, 'accepted');
  expect(it.box.went.length).toBe(1);
  expect(wire()).toContain(`\r\nDate: ${new Date(next).toUTCString().replace('GMT', '+0000')}\r\n`);
  expect(wire()).not.toContain('bea@');
  expect(it.box.went[0]!.to.length).toBe(2);
  // Now: with the time to take it back. The same word twice does no harm, and what was taken back or has gone hears no other hour.
  const other = (await it.send(await it.draft({ subject: 'Second' }), { at: it.one.now() + day })).body as Outgoing, now = (await hour(other.id)).body as Outgoing;
  expect([now.state, now.id, now.goesAt - it.one.now() <= 30_000, (await hour(other.id)).body.goesAt]).toEqual(['held', other.id, true, now.goesAt]);
  expect((await hour(other.id, { at: it.one.now() + day })).body.error.code).toBe('too-late');
  expect((await it.takeBack(other.id)).body.draft.subject).toBe('Second');
  expect((await hour(other.id)).body.error.code).toBe('taken-back');
  it.go();
  await quiet();
  expect(it.box.went.length).toBe(1);
  // An hour that is over by now means now.
  const third = (await it.send(await it.draft({ subject: 'Third' }), { at: it.one.now() + day })).body as Outgoing;
  expect((await hour(third.id, { at: it.one.now() - day })).body.state).toBe('held');
  it.go(MINUTE);
  await it.state(third.id, 'accepted');
  expect(Math.abs(Date.parse(/^Date: (.*)$/m.exec(wire())![1]!) - it.one.now())).toBeLessThan(2 * MINUTE);
});

test('whoever may see to a mailbox sends the mail of somebody else at once: it goes, and no draft comes back', async () => {
  it = await start();
  it.one.share(it.mailbox, 'u_jonas', 'manage');
  it.one.share(it.mailbox, 'u_hanne', 'reply');
  const jonas = await it.one.signIn('u_jonas'), hanne = await it.one.signIn('u_hanne'), out = (await it.send(await it.draft(), { at: it.one.now() + HOUR })).body as Outgoing, now = (page: Page) => page.ask('hour', { params: { id: out.id }, in: {} });
  expect((await now(hanne)).status).toBe(404);
  expect((await now(jonas)).body).toMatchObject({ id: out.id, state: 'held' });
  it.go(MINUTE);
  await it.state(out.id, 'accepted');
  expect([it.box.went.length, await it.drafts()]).toEqual([1, []]);
});

test('a mail goes back to the one who wrote it, and whoever takes it back is told who that is', async () => {
  it = await start();
  it.one.share(it.mailbox, 'u_jonas', 'manage');
  const jonas = await it.one.signIn('u_jonas'), draft = await it.draft(), { id } = (await it.send(draft)).body, back = (await jonas.ask('takeBack', { params: { id } })).body;
  expect(back).toEqual({ draft: null, writer: it.one.deps.auth.person(it.one.person('u_maya'))!.name });
  expect([(await it.drafts()).map((one: { id: string }) => one.id), await it.drafts(jonas)]).toEqual([[draft.id], []]);
  // A second try that somebody else pressed is a mail of the same writer.
  it.box.behaviour.people = { [at('gone')]: 'refused' };
  const some = (await it.send(await it.draft({ to: people('ines', 'gone') }))).body, settle = (page: Page, say: string) => it.settle(some.id, say, undefined, page);
  it.go();
  await it.state(some.id, 'partly');
  const again = (await settle(jonas, 'send-again')).body.outgoing;
  expect((await jonas.ask('takeBack', { params: { id: again.id } })).body.draft).toBeNull();
  expect((await it.drafts()).map(names).sort()).toEqual([['gone'], ['ines']]);
});
