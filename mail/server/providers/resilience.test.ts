import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { Api as GmailApi } from './gmail/api.ts';
import { evictIdleMeters as evictGmail, meterOf as gmailMeterOf, meters as gmailMeters, Meter as GmailMeter } from './gmail/meter.ts';
import type { Heard, Line as GmailLine } from './gmail/line.ts';
import { Line as GraphLine } from './graph/line.ts';
import { evictIdleMeters as evictGraph, meterOf as graphMeterOf, meters as graphMeters, Meter as GraphMeter } from './graph/meter.ts';
import { inWords, TooMuch } from './imap/words.ts';

const servers: Server[] = [];
afterEach(async () => {
  gmailMeters.clear();
  graphMeters.clear();
  while (servers.length) {
    const server = servers.pop()!;
    await new Promise<void>((done) => server.close(() => done()));
  }
});

describe('IMAP transient vs auth refusal wording', () => {
  it('gives shorter backoff and non-sign-in wording for non-auth IMAP throttling', () => {
    const error = inWords({ responseStatus: 'NO', serverResponseCode: 'UNAVAILABLE', responseText: 'Try again later' }, 'imap', 'imap.example');
    expect(error).toBeInstanceOf(TooMuch);
    expect((error as TooMuch).waitMs).toBe(2 * 60_000);
    expect((error as TooMuch).text).toBe('Your mail provider asks us to slow down for a little while.');
  });

  it('keeps 10-minute backoff and sign-in wording for auth throttling', () => {
    const error = inWords({ authenticationFailed: true, serverResponseCode: 'UNAVAILABLE', responseText: 'Temporary authentication failure' }, 'imap', 'imap.example');
    expect(error).toBeInstanceOf(TooMuch);
    expect((error as TooMuch).waitMs).toBe(10 * 60_000);
    expect((error as TooMuch).text).toBe('Your mail provider asks us to wait before we sign in again.');
  });
});

describe('provider meter idle eviction', () => {
  it('evicts idle Gmail meters while preserving active or throttled ones', () => {
    const now = 1_000_000;
    const clock = { now: () => now, after: () => () => {} };
    const idle = new GmailMeter(clock);
    const busy = new GmailMeter(clock);
    busy.hold(60_000);
    gmailMeters.set('idle@example.com', idle);
    gmailMeters.set('busy@example.com', busy);

    expect(evictGmail(now + 10 * 60_000)).toBe(0);
    expect(evictGmail(now + 31 * 60_000)).toBe(2); // busy cooldown expired by +31m

    const freshBusy = new GmailMeter(clock);
    freshBusy.hold(40 * 60_000);
    gmailMeters.set('still-busy@example.com', freshBusy);
    gmailMeters.set('idle2@example.com', new GmailMeter(clock));
    expect(evictGmail(now + 31 * 60_000)).toBe(1);
    expect(gmailMeters.has('still-busy@example.com')).toBe(true);
    expect(gmailMeters.has('idle2@example.com')).toBe(false);

    // Auto-eviction triggers when size exceeds 32.
    let oldNow = Date.now() - 40 * 60_000;
    const oldClock = { now: () => oldNow, after: () => () => {} };
    for (let i = 0; i < 34; i++) gmailMeters.set(`old${i}@example.com`, new GmailMeter(oldClock));
    const held = new GmailMeter(oldClock);
    held.retain();
    gmailMeters.set('held@example.com', held);
    oldNow = Date.now();
    gmailMeterOf('fresh@example.com');
    expect(gmailMeters.has('fresh@example.com')).toBe(true);
    expect(gmailMeters.has('old0@example.com')).toBe(false);
    expect(gmailMeters.has('held@example.com')).toBe(true);
    held.release();
    oldNow += 31 * 60_000;
    expect(evictGmail()).toBeGreaterThanOrEqual(1);
    expect(gmailMeters.has('held@example.com')).toBe(false);
  });

  it('evicts idle Graph meters while preserving active, retained, or throttled ones', async () => {
    const now = 2_000_000;
    const clock = { now: () => now, after: () => () => {} };
    const running = new GraphMeter(clock);
    let release!: () => void;
    let started!: () => void;
    const isRunning = new Promise<void>((done) => { started = done; });
    const work = running.turn('person', AbortSignal.any([]), () => new Promise<void>((done) => { release = done; started(); }));
    await isRunning;
    const throttled = new GraphMeter(clock);
    throttled.hold(40 * 60_000);
    const held = new GraphMeter(clock);
    held.retain();
    graphMeters.set('running@example.com', running);
    graphMeters.set('throttled@example.com', throttled);
    graphMeters.set('held@example.com', held);
    graphMeters.set('idle@example.com', new GraphMeter(clock));

    expect(evictGraph(now + 31 * 60_000)).toBe(1);
    expect(graphMeters.has('idle@example.com')).toBe(false);
    expect(graphMeters.has('running@example.com')).toBe(true);
    expect(graphMeters.has('throttled@example.com')).toBe(true);
    expect(graphMeters.has('held@example.com')).toBe(true);

    release();
    await work;
    held.release();
    expect(evictGraph(now + 31 * 60_000)).toBe(2);
    expect(graphMeters.has('running@example.com')).toBe(false);
    expect(graphMeters.has('held@example.com')).toBe(false);

    // Auto-eviction triggers when size exceeds 32.
    let oldNow = Date.now() - 40 * 60_000;
    const oldClock = { now: () => oldNow, after: () => () => {} };
    for (let i = 0; i < 34; i++) graphMeters.set(`old${i}@example.com`, new GraphMeter(oldClock));
    oldNow = Date.now();
    graphMeterOf('fresh@example.com');
    expect(graphMeters.has('fresh@example.com')).toBe(true);
    expect(graphMeters.has('old0@example.com')).toBe(false);
  });
});

describe('graph/line.ts incremental onlyHead scan', () => {
  const serve = async (chunks: string[]) => {
    const server = createServer((_, res) => {
      res.writeHead(200, { 'Content-Type': 'message/rfc822' });
      let i = 0;
      const send = () => {
        if (i >= chunks.length) { res.end(); return; }
        res.write(chunks[i++]);
        setTimeout(send, 2);
      };
      send();
    });
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as { port: number };
    return new GraphLine({}, `http://127.0.0.1:${port}`);
  };

  it('finds CRLFCRLF and LFLF boundaries split across chunk edges', async () => {
    for (const [chunks, expected] of [
      [['Subject: Split1\r\n', '\r\nBody here'], 'Subject: Split1\r\n\r\n'],
      [['Subject: Split2\r', '\n\r\nBody here'], 'Subject: Split2\r\n\r\n'],
      [['Subject: Split3\r\n\r', '\nBody here'], 'Subject: Split3\r\n\r\n'],
      [['Subject: Split4\n', '\nBody here'], 'Subject: Split4\n\n'],
    ] as const) {
      const line = await serve([...chunks]);
      try {
        const res = await line.ask({ to: 'mail', method: 'GET', path: '/head', onlyHead: true, most: 1024 }, AbortSignal.any([]));
        expect(res.body.toString('utf8')).toBe(expected);
      } finally {
        line.close();
      }
    }
  });

  it('enforces most cap when header boundary lands past the limit', async () => {
    const line = await serve(['X-Big: ' + 'a'.repeat(500) + '\r\n', '\r\nBody']);
    try {
      await expect(line.ask({ to: 'mail', method: 'GET', path: '/head', onlyHead: true, most: 100 }, AbortSignal.any([]))).rejects.toMatchObject({ code: 'too-long' });
    } finally {
      line.close();
    }
  });
});

describe('gmail/api.ts batch 429 missing-part guard', () => {
  it('does not burn sick retries on missing parts when a sibling returned 429', async () => {
    let batchCalls = 0;
    let now = Date.UTC(2026, 11, 30, 12, 0, 0);
    const clock = { now: () => now, after: (ms: number, work: () => void) => { now += ms; queueMicrotask(work); return () => {}; } };
    const line = {
      async ask(): Promise<Heard> {
        batchCalls++;
        const boundary = 'resp_boundary';
        if (batchCalls <= 4) {
          // On rounds 1..4, call 0 is omitted and call 1 returns 429; if missing parts counted as sick (SICK=3), call 0 would fail with 502 before round 5.
          const part1 = `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <response-c1>\r\n\r\nHTTP/1.1 429 Too Many Requests\r\nContent-Type: application/json\r\n\r\n{"error":{"errors":[{"reason":"rateLimitExceeded"}],"message":"slow"}}\r\n`;
          return { status: 200, headers: { 'content-type': `multipart/mixed; boundary=${boundary}` }, body: Buffer.from(`${part1}--${boundary}--\r\n`) };
        }
        const okPart = (id: number) => `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <response-c${id}>\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{"id":"m${id}"}\r\n`;
        return { status: 200, headers: { 'content-type': `multipart/mixed; boundary=${boundary}` }, body: Buffer.from(`${okPart(0)}${okPart(1)}--${boundary}--\r\n`) };
      },
    } as unknown as GmailLine;
    const key = { token: async () => 'tok' } as never;
    const api = new GmailApi(line, key, new GmailMeter(clock));
    const results = await api.many<{ id: string }>([
      { is: 'minimal', path: 'messages/0' },
      { is: 'minimal', path: 'messages/1' },
    ], 'fill', AbortSignal.any([]));
    expect(results).toEqual([{ id: 'm0' }, { id: 'm1' }]);
    expect(batchCalls).toBe(5);
  });
});
