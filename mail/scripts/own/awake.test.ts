import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { start } from '../../server/main.ts';
import { fakeImap } from '../../server/providers/imap/test/fake-imap.ts';
import { fakeSmtp } from '../../server/providers/imap/test/fake-smtp.ts';
import { testNet } from '../../server/providers/imap/test/rig.ts';
import { startFakeDeft } from '../../test/fake-deft/index.ts';
import { until } from '../../test/help/server.ts';
import { filesIn } from '../../test/help/store.ts';
import { letter, PLAIN, signIn, threads } from '../test/computer.ts';
import { watch } from './awake.ts';

describe('what is noticed', () => {
  afterEach(() => { vi.useRealTimers(); });
  const world = (during: (it: { at: number; net: string }, pass: (seconds: number) => void) => void) => {
    vi.useFakeTimers();
    const it = { at: 1_000_000, net: '192.0.2.7' }, heard: number[] = [];
    const end = watch(() => heard.push(1), { now: () => it.at, net: () => it.net });
    /** Time goes on, and the clock with it. */
    const pass = (seconds: number) => { for (let i = 0; i < seconds; i++) { it.at += 1000; vi.advanceTimersByTime(1000); } };
    pass(60);
    expect(heard).toEqual([]);
    during(it, pass);
    pass(10);
    const { length } = heard;
    pass(120);
    expect(heard).toHaveLength(length);
    end();
    it.at += 8 * 3_600_000;
    pass(10);
    expect(heard).toHaveLength(length);
    return length;
  };
  test('a quiet day is nothing', () => { expect(world(() => {})).toBe(0); });
  test('a night asleep', () => { expect(world((it) => { it.at += 8 * 3_600_000; })).toBe(1); });
  test('a clock that was set back, or ahead', () => { expect(world((it) => { it.at -= 3_600_000; })).toBe(1); expect(world((it) => { it.at += 90_000; })).toBe(1); });
  test('another network', () => { expect(world((it) => { it.net = '198.51.100.9'; })).toBe(1); });
  test('the network goes and comes back, with the same address or another one', () => {
    for (const net of ['192.0.2.7', '198.51.100.9']) {
      expect(world((it, pass) => { it.net = ''; pass(60); it.net = net; })).toBe(1);
      // As it goes on: after a night asleep the network comes a moment later.
      expect(world((it, pass) => { it.at += 8 * 3_600_000; it.net = ''; pass(20); it.net = net; })).toBe(2);
    }
    expect(world((it) => { it.net = ''; })).toBe(0);
  });
});

/** A wire whose lines all go dead at once, without a word to anybody. New ones work. That is what sleep and another network do. */
async function wire(to: number) {
  const lines: { dead: boolean }[] = [], sockets = new Set<Socket>();
  let shut = false;
  const server = createServer((near) => {
    if (shut) return void near.destroy();
    const far = connect(to, '127.0.0.1'), line = { dead: false };
    lines.push(line);
    for (const [one, other] of [[near, far], [far, near]] as const) { sockets.add(one); one.on('data', (part) => { if (!line.dead) other.write(part); }).on('error', () => {}).on('close', () => { if (!line.dead) other.destroy(); }); }
  });
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
  return { port: (server.address() as AddressInfo).port, die: () => { for (const one of lines) one.dead = true; }, cut: (is: boolean) => { shut = is; }, count: () => lines.length, stop: () => { server.close(); for (const one of sockets) one.destroy(); } };
}
test.each(['at once', 'a moment later'])('after a night asleep new mail comes, though every line to the mail server is dead: the network is there %s, with the same address', async (when) => {
  const path = mkdtempSync(join(tmpdir(), 'deft-email-')), deft = await startFakeDeft(), imap = await fakeImap(), smtp = await fakeSmtp(), line = await wire(imap.port), clock = { at: 0, net: 'x' };
  imap.can = PLAIN;
  const running = await start({ url: 'http://127.0.0.1:8790', deft: { url: deft.url, api: deft.url }, workspace: null, host: '127.0.0.1', port: 0, ...filesIn(path), backups: null, google: null, microsoft: null, net: testNet(), gmailApiAgents: true }, { page: null, log: () => {} });
  const { inside, store } = running.deps, renew = () => { for (const id of store.db.prepare('SELECT id FROM mailboxes').pluck().all() as string[]) inside.emit('mailbox', id); };
  const end = watch(renew, { now: () => Date.now() + clock.at, net: () => clock.net }, 50, 1000);
  try {
    imap.add(letter('Yesterday', 'Good night.'));
    const page = await signIn(running.url, 'u_maya', undefined, 'http://127.0.0.1:8790');
    const answer = await page.ask('connect', { in: { kind: 'password', email: 'maya@home.example', password: 'made up', servers: { imap: { host: 'mail.example', port: line.port, tls: 'tls' }, smtp: { host: 'mail.example', port: smtp.port, tls: 'tls' } } } });
    expect(answer.status).toBe(200);
    await until(async () => (await threads(page)).length === 1);
    // Its own line that waits for news is open too.
    await until(() => line.count() >= 3, 'the line for news did not open');
    line.die();
    const later = when !== 'at once';
    // Without a network nobody gets through to the mail server.
    if (later) { line.cut(true); clock.net = ''; setTimeout(() => { line.cut(false); clock.net = 'x'; }, 3000); }
    imap.add(letter('This morning', 'Good morning.'));
    const woke = Date.now();
    clock.at = 8 * 3_600_000;
    await until(async () => (await threads(page)).length === 2, 'the new mail did not come', 15_000);
    expect(Date.now() - woke).toBeLessThan(15_000);
  } finally { end(); await running.stop(); line.stop(); await Promise.all([deft.stop(), imap.close(), smtp.close()]); rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}, 40_000);
