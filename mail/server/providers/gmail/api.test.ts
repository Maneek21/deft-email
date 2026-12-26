/** Tokens, the way out, what Google refuses, and how much of it is used. */
import { afterEach, describe, expect, it } from 'vitest';
import { frozen } from '../../../test/provider-suite.ts';
import { SignedOut, SlowDown } from '../provider.ts';
import { Broken, Line } from './line.ts';
import { LIMIT, Meter, MINUTE } from './meter.ts';
import { GRACE } from './sign-in.ts';
import { desk, Hours, never, quick, type Desk } from './test/world.ts';

let one: Desk;
afterEach(async () => { await one?.close(); });
const renewals = () => one.google.heard.filter((it) => it.path === '/token').length;
const failed = async (work: Promise<unknown>) => work.then(() => { throw new Error('it did not fail'); }, (error: unknown) => error as { code?: string; text: string; fix: string; waitMs?: number });

describe('the token', () => {
  it('is renewed once for everybody who waits, and kept only in memory', async () => {
    one = await desk();
    one.box.deliver({ subject: 'One' });
    await Promise.all([one.provider.page(null, 5, never), one.provider.changes(null, never), one.provider.check(never), one.provider.search('one', 5, never)]);
    expect(renewals()).toBe(1);
    // An hour later: Google does not take it any more, for two at the same time.
    one.google.old();
    await Promise.all([one.provider.changes(null, never), one.provider.search('one', 5, never), one.provider.page(null, 5, never)]);
    expect(renewals()).toBe(2);
    expect(one.kept).toEqual([]);
  });
  it('goes on for the others when one of them gives up', async () => {
    one = await desk();
    const stop = new AbortController(), leaves = failed(one.provider.changes(null, stop.signal)), stays = one.provider.check(never);
    stop.abort(new Error('enough'));
    expect(String(await leaves)).toContain('enough');
    expect((await stays).email).toBe(one.email);
    expect(renewals()).toBe(1);
  });
  it('a new refresh token is written down before it is used, and the old one never comes again', async () => {
    one = await desk();
    one.google.behaviour.turnsTokens = true;
    await one.provider.check(never);
    one.google.old();
    await one.provider.check(never);
    expect(one.kept).toHaveLength(2);
    const sent = one.google.heard.flatMap((it) => (it.path === '/token' ? [it.form!.get('refresh_token')] : []));
    expect(new Set(sent).size).toBe(2);
    expect(sent[1]).toBe(one.kept[0]!.refresh);
    // After a restart the newest one still opens the mailbox.
    expect((await one.more().check(never)).email).toBe(one.email);
  });
  it('invalid_grant means that the person must sign in again, and nothing else does', async () => {
    one = await desk();
    one.google.behaviour.renew.push({ status: 503, error: 'internal_failure' });
    expect(await failed(one.provider.check(never))).toMatchObject({ code: 'google-away', text: expect.stringMatching(/\w/) });
    one.google.behaviour.renew.push({ status: 401, error: 'invalid_client' });
    expect(await failed(one.provider.check(never))).toMatchObject({ code: 'google-app', fix: expect.stringContaining('person who runs this server') });
    one.google.behaviour.renew.push({ status: 429, error: 'rate_limit_exceeded' });
    expect(await failed(one.provider.check(never))).toBeInstanceOf(SlowDown);
    // The pause counts for whoever asks next, and Google is not asked again.
    const asked = renewals();
    expect(await failed(one.provider.changes(null, never))).toBeInstanceOf(SlowDown);
    expect(renewals()).toBe(asked);
    one.provider = one.more();
    one.google.behaviour.renew.push('cut', 'cut', 'cut');
    const cut = await failed(one.provider.check(never));
    expect([cut instanceof SignedOut, cut.code]).toEqual([false, 'line']);
    one.google.behaviour.renew.splice(0);
    one.google.behaviour.renew.push({ status: 400, error: 'invalid_grant', subtype: 'invalid_rapt' });
    expect(await failed(one.provider.check(never))).toMatchObject({ text: expect.stringContaining('company wants you to sign in') });
    expect((await one.provider.check(never)).email).toBe(one.email);
    one.google.takeAway(one.email);
    const over = await failed(one.provider.check(never));
    expect(over).toBeInstanceOf(SignedOut);
    expect(over).toMatchObject({ text: 'Google does not let us into this mailbox any more.', fix: expect.stringContaining('Sign in with Google again') });
  });
  it('an answer that is on its way when the mailbox is closed is waited for, and kept', async () => {
    one = await desk();
    one.google.behaviour.turnsTokens = true;
    one.google.behaviour.slowRenewMs = 100;
    const stop = new AbortController(), asked = failed(one.provider.check(stop.signal));
    while (!renewals()) await new Promise((done) => setTimeout(done, 5));
    stop.abort(new Error('stopped'));
    await one.provider.close();
    expect(String(await asked)).toContain('stopped');
    expect(one.kept).toEqual([{ refresh: one.google.grants[0]!.refresh }]);
    expect(await failed(one.provider.check(never))).toMatchObject({ code: 'closed' });
    // The new one works, and from then on the old one is worth nothing.
    expect((await one.more().check(never)).email).toBe(one.email);
    // Nobody waits for longer than some seconds.
    const { ms } = GRACE, other = one.more();
    GRACE.ms = 50; one.google.behaviour.slowRenewMs = 3000;
    try { const began = Date.now(), leaves = failed(other.check(never)); await new Promise((done) => setTimeout(done, 20)); await other.close(); expect(await leaves).toMatchObject({ code: 'closed' }); expect(Date.now() - began).toBeLessThan(1500); } finally { GRACE.ms = ms; }
  });
  it('is renewed once when Google does not take it for one part of a batch', async () => {
    one = await quick();
    const ids = Array.from({ length: 4 }, () => one.box.deliver());
    await one.provider.check(never);
    one.google.behaviour.say.push({ status: 401, reason: 'authError', on: /trash/ });
    expect((await one.provider.apply(ids, { place: 'bin' }, never)).every((answer) => answer.ok)).toBe(true);
    expect([renewals(), one.box.mails('bin').length]).toEqual([2, 4]);
    // Not taken after that either: it is no loop, and nobody is signed out for it.
    for (let i = 0; i < 20; i++) one.google.behaviour.say.push({ status: 401, reason: 'authError', on: /untrash/ });
    expect(await failed(one.provider.apply(ids, { place: 'inbox' }, never))).toMatchObject({ code: 'google-away' });
    expect(renewals()).toBe(3);
  });
  it('a server that has lost its app at Google says so, and sends nothing', async () => {
    one = await desk({ client: { id: '', secret: '' } });
    expect(await failed(one.provider.changes(null, never))).toMatchObject({ code: 'google-app', text: 'This server has no app at Google any more.' });
    expect(await one.provider.send(frozen(one, ['ines@northwind.example']), never)).toMatchObject({ is: 'nothing-went', later: true, code: 'google-app' });
  });
  it('nothing secret is in an error', async () => {
    one = await quick();
    const errors: unknown[] = [];
    for (const say of [{ status: 400 }, { status: 403, reason: 'insufficientPermissions' }, { status: 403, reason: 'domainPolicy' }, { status: 403, reason: 'accessNotConfigured' }, { status: 404 }, { status: 500 }]) {
      for (let i = 0; i < 4; i++) one.google.behaviour.say.push(say);
      errors.push(await failed(one.provider.changes(null, never)));
      one.google.behaviour.say.splice(0);
    }
    one.google.takeAway(one.email);
    errors.push(await failed(one.provider.check(never)));
    expect(errors.every((error) => (error as { text?: string }).text && (error as { fix?: string }).fix)).toBe(true);
    const all = errors.map((error) => `${String((error as Error).stack)} ${JSON.stringify(error)} ${JSON.stringify(Object.getOwnPropertyNames(error as object).map((name) => (error as Record<string, unknown>)[name]))}`).join('\n');
    for (const secret of one.google.secrets) expect(all).not.toContain(secret);
  });
});

describe('the way out', () => {
  it('goes only to public addresses, whatever the name says', async () => {
    one = await desk();
    for (const address of ['127.0.0.1', '10.0.0.7', '169.254.169.254', '::1', '::ffff:10.0.0.1']) {
      const asked: string[] = [], line = new Line({ allowPrivate: ['gmail.googleapis.com'], lookup: async (host) => { asked.push(host); return [{ address, family: address.includes(':') ? 6 : 4 }]; } });
      expect(await failed(line.ask({ to: 'mail', method: 'GET', path: '/gmail/v1/users/me/profile' }, never))).toMatchObject({ code: 'private-host' });
      expect(asked).toEqual(['gmail.googleapis.com']);
      line.close();
    }
  });
  it('has a limit in size and in time, and stops when it is told to', async () => {
    one = await desk();
    const id = one.box.deliver({ subject: 'Long', text: 'x'.repeat(200_000) }), line = new Line({}, one.google.url), headers = { Authorization: `Bearer ${await token()}` }, path = `/gmail/v1/users/me/messages/${id}?format=raw`;
    expect((await line.ask({ to: 'mail', method: 'GET', path, headers }, never)).status).toBe(200);
    expect(await failed(line.ask({ to: 'mail', method: 'GET', path, headers, most: 10_000 }, never))).toMatchObject({ code: 'too-long' });
    one.google.behaviour.slowMs = 5000;
    const began = Date.now();
    expect(await failed(line.ask({ to: 'mail', method: 'GET', path, headers, ms: 80 }, never))).toBeInstanceOf(Broken);
    await expect(line.ask({ to: 'mail', method: 'GET', path, headers }, AbortSignal.timeout(80))).rejects.toMatchObject({ name: 'TimeoutError' });
    const closed = failed(line.ask({ to: 'mail', method: 'GET', path, headers }, never));
    line.close();
    expect(await closed).toMatchObject({ code: 'closed' });
    expect(Date.now() - began).toBeLessThan(1500);
  });
  it('an answer that is cut in the middle is asked for again, and never taken for the whole', async () => {
    one = await quick();
    one.box.deliver({ subject: 'Whole' });
    await one.provider.check(never);
    for (const how of ['before', 'middle', 'after'] as const) {
      one.google.behaviour.cut.push({ how }, { how });
      expect((await one.provider.page(null, 5, never)).messages).toHaveLength(1);
    }
    for (let i = 0; i < 3; i++) one.google.behaviour.cut.push({ how: 'middle' });
    expect(await failed(one.provider.changes(null, never))).toMatchObject({ code: 'line' });
  });
});
const token = async () => { await one.provider.check(never); return [...one.google.secrets].findLast((it) => it.startsWith('ya29.'))!; };

describe('what one person may use', () => {
  it('waits longer each time when Google is busy, and then says how long', async () => {
    const time = new Hours(() => false);
    try {
      one = await desk({ time });
      await one.provider.check(never);
      const began = time.at;
      one.google.behaviour.say.push({ status: 403, reason: 'rateLimitExceeded' }, { status: 429, reason: 'rateLimitExceeded', message: 'Too many concurrent requests for user' }, { status: 403, reason: 'userRateLimitExceeded' });
      await one.provider.changes(null, never);
      expect(time.at - began).toBeGreaterThanOrEqual(7000);
      expect(time.at - began).toBeLessThan(9000);
      // A time in its words counts, and a long one is for whoever asked.
      one.google.behaviour.say.push({ status: 429, reason: 'rateLimitExceeded', message: `User-rate limit exceeded.  Retry after ${new Date(time.at + 3 * 60 * MINUTE).toISOString()}` });
      const long = await failed(one.provider.changes(null, never));
      expect(long).toBeInstanceOf(SlowDown);
      expect(long.waitMs! / MINUTE).toBeCloseTo(180, 0);
      time.at += 180 * MINUTE;
      one.google.behaviour.say.push({ status: 503, reason: 'backendError', headers: {} });
      expect((await one.provider.changes(null, never)).state).toMatch(/^\d+$/);
    } finally { time.stop(); }
  });
  it('a long pause counts for everybody who asks for this mailbox, also for whoever comes later, and nobody asks Google before it is over', async () => {
    const time = new Hours(() => false), meter = new Meter(time), asked = () => one.google.heard.length;
    try {
      one = await desk({ time, meter });
      await one.provider.check(never);
      // With a full stop after the time, as in a sentence.
      one.google.behaviour.say.push({ status: 429, reason: 'rateLimitExceeded', message: `User-rate limit exceeded.  Retry after ${new Date(time.at + 60 * MINUTE).toISOString()}.` });
      expect((await failed(one.provider.changes(null, never))).waitMs! / MINUTE).toBeCloseTo(60, 0);
      const before = asked();
      time.at += 20 * MINUTE;
      // The one that was there, and one that is opened anew.
      for (const provider of [one.provider, one.more({ meter })]) for (const work of [() => provider.changes(null, never), () => provider.get(['a'], never), () => provider.send(frozen(one, ['ines@northwind.example']), never)]) {
        const error = await failed(work());
        expect(error).toBeInstanceOf(SlowDown);
        expect(error.waitMs! / MINUTE).toBeCloseTo(40, 0);
      }
      expect(asked()).toBe(before);
      time.at += 41 * MINUTE;
      expect((await one.provider.check(never)).email).toBe(one.email);
      // The limit for sending says nothing about reading.
      one.google.behaviour.say.push({ status: 429, reason: 'rateLimitExceeded', message: `User-rate limit exceeded (Mail sending).  Retry after ${new Date(time.at + 5 * 60 * MINUTE).toISOString()}`, on: /send$/ });
      for (let i = 0; i < 2; i++) expect((await failed(one.provider.send(frozen(one, ['ines@northwind.example']), never))).waitMs! / MINUTE).toBeCloseTo(300, 0);
      expect(one.google.heard.filter((it) => it.path.endsWith('/send'))).toHaveLength(1);
      expect((await one.provider.check(never)).email).toBe(one.email);
    } finally { time.stop(); }
  });
  it('inside of a batch a pause counts too: nothing more is sent, and the time Google named is kept', async () => {
    const time = new Hours(() => (one?.google.running ?? 0) > 0), batches = () => one.google.heard.filter((it) => it.path === '/batch').length;
    try {
      one = await desk({ time });
      const ids = Array.from({ length: 120 }, () => one.box.deliver());
      await one.provider.check(never);
      one.google.behaviour.say.push({ status: 403, reason: 'dailyLimitExceeded', on: /trash/ });
      const day = await failed(one.provider.apply(ids, { place: 'bin' }, never));
      expect(day.waitMs! / MINUTE).toBeCloseTo(60, 0);
      expect(batches()).toBe(1);
      time.at += 61 * MINUTE;
      const until = time.at + 90 * MINUTE;
      for (let i = 0; i < 400; i++) one.google.behaviour.say.push({ status: 429, reason: 'rateLimitExceeded', on: /trash/ });
      one.google.behaviour.say.splice(5, 0, { status: 429, reason: 'rateLimitExceeded', message: `Retry after ${new Date(until).toISOString()}`, on: /trash/ });
      const long = await failed(one.provider.apply(ids.slice(0, 1), { place: 'bin' }, never));
      expect((time.at + long.waitMs! - until) / MINUTE).toBeCloseTo(0, 0);
    } finally { time.stop(); }
  });
  it('a clock that is set back makes no pause longer', async () => {
    const time = { at: 1_000_000_000, waits: [] as { at: number; work: () => void }[] }, meter = new Meter({ now: () => time.at, after: (ms, work) => { const one = { at: time.at + ms, work }; time.waits.push(one); return () => { time.waits.splice(time.waits.indexOf(one), 1); }; } }), went: number[] = [];
    const ring = (ms: number) => { time.at += ms; for (const one of time.waits.filter((it) => it.at <= time.at)) { time.waits.splice(time.waits.indexOf(one), 1); one.work(); } };
    await meter.turn(LIMIT, 'person', never);
    meter.hold(9_999.4);
    // Whoever asks how long that is writes it down, in whole milliseconds.
    expect(meter.rests).toBe(10_000);
    time.at -= 60 * MINUTE;
    void meter.turn(1, 'person', never).then(() => went.push(time.at));
    for (let i = 0; i < 9; i++) ring(1000);
    await Promise.resolve();
    expect(went).toEqual([]);
    // The pause is over, and the minute that was used up goes on counting to its end.
    for (let i = 0; i < 51; i++) ring(1000);
    await Promise.resolve();
    expect(went).toHaveLength(1);
  });
  it('never uses more than Google allows, and whoever is waited for goes first', async () => {
    const time = new Hours(() => false), meter = new Meter(time), went: { rank: string; at: number; units: number }[] = [], take = async (units: number, rank: 'person' | 'news' | 'fill') => { await meter.turn(units, rank, never); went.push({ rank, at: time.at, units }); };
    try {
      const began = time.at, filling = Promise.all(Array.from({ length: 200 }, () => take(60, 'fill')));
      for (let i = 0; i < 12; i++) { await new Promise<void>((done) => { time.after(9_700, done); }); const asked = time.at; await take(100, 'person'); expect(time.at - asked).toBeLessThan(3000); }
      await filling;
      const sums = went.map(({ at }) => went.reduce((sum, it) => (it.at > at - MINUTE && it.at <= at ? sum + it.units : sum), 0));
      expect(Math.max(...sums)).toBeLessThanOrEqual(LIMIT);
      expect((time.at - began) / MINUTE).toBeLessThan(2.4);
      // Told to wait, nobody goes. Somebody who gives up leaves the row.
      meter.hold(5000);
      const at = time.at, stop = new AbortController(), leaves = meter.turn(1, 'person', stop.signal);
      stop.abort(new Error('enough'));
      await expect(leaves).rejects.toThrow('enough');
      await take(1, 'person');
      expect(time.at - at).toBe(5000);
    } finally { time.stop(); }
  });
  it('fills a mailbox of 5,000 as fast as the limits of Google let anybody', { timeout: 120_000 }, async () => {
    const time = new Hours(() => (one?.google.running ?? 0) > 0), COUNT = 5000;
    try {
      one = await desk({ time });
      for (let i = 0; i < COUNT; i++) one.box.deliver({ subject: `Mail ${i}`, at: time.at - i * MINUTE });
      const began = time.at, seen = new Set<string>(), screen: number[] = [], done: number[] = [];
      let cursor: string | null = null;
      do {
        const page: Awaited<ReturnType<typeof one.provider.page>> = await one.provider.page(cursor, cursor === null ? 50 : 100, never);
        for (const { ref, raw } of page.messages) { expect(raw).not.toBeNull(); seen.add(ref); }
        cursor = page.cursor;
        screen.push(time.at - began);
        if (time.at - began <= 10 * MINUTE) done.push(seen.size);
      } while (cursor);
      const minutes = (time.at - began) / MINUTE, units = one.box.units();
      console.log(`5,000 mails: the first 50 after ${screen[0]! / 1000} s, ${done.at(-1)} after ten minutes, all after ${minutes.toFixed(1)} minutes; ${units} units, at most ${one.google.most.units} in a minute, ${one.google.most.refused} refused, at most ${one.google.most.atOnce} at once`);
      expect(seen.size).toBe(COUNT);
      expect(one.google.most.refused).toBe(0);
      expect(one.google.most.units).toBeLessThanOrEqual(LIMIT);
      expect(screen[0]).toBeLessThan(10_000);
      // 60 units for each whole mail and 6,000 in a minute: nobody can do it in less than fifty minutes. We need no more than a tenth longer.
      expect(minutes).toBeLessThan(55);
    } finally { time.stop(); }
  });
});
