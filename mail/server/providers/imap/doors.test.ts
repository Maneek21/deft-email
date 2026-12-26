import { createServer, type AddressInfo, type Server } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ImapProvider, type Settings } from './provider.ts';
import { fakeImap, type FakeImap } from './test/fake-imap.ts';
import { mime } from './test/other.ts';
import { HOST, testNet, until } from './test/rig.ts';
import { inWords } from './words.ts';

const never = new AbortController().signal;
const settings = (port: number, more: Partial<Settings> = {}): Settings => ({ email: 'ana@home.example', name: 'Ana', user: 'ana@home.example', password: 'the secret', net: testNet(), imap: { host: HOST, port, tls: 'tls' }, smtp: { host: HOST, port: 1, tls: 'tls' }, ...more });
const closing: (() => unknown)[] = [];
afterEach(async () => { for (const one of closing.splice(0)) await one(); });
const open = (port: number, more: Partial<Settings> = {}) => { const one = new ImapProvider(settings(port, more)); closing.unshift(() => one.close()); return one; };
const fake = async (): Promise<FakeImap> => { const one = await fakeImap(); closing.push(() => one.close()); return one; };

/** A server that speaks without TLS, and writes down everything it hears. */
async function plain(greeting: string, abilities: string, answer: (line: string) => string | null = () => null): Promise<{ port: number; heard: string[] }> {
  const heard: string[] = [];
  const server: Server = createServer((socket) => {
    socket.on('error', () => {}).write(`${greeting}\r\n`);
    socket.on('data', (chunk) => {
      for (const line of chunk.toString('latin1').split('\r\n').filter(Boolean)) {
        heard.push(line);
        const tag = line.split(' ')[0];
        socket.write(answer(line) ?? (/ CAPABILITY$/i.test(line) ? `* CAPABILITY ${abilities}\r\n${tag} OK done\r\n` : `${tag} OK done\r\n`));
      }
    });
  }).listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  closing.push(() => server.close());
  return { port: (server.address() as AddressInfo).port, heard };
}
const secret = /secret|LOGIN|AUTHENTICATE|dGhl/i;

describe('before a password leaves', () => {
  it.each([
    ['offers no STARTTLS', '* OK ready', 'IMAP4rev1 AUTH=PLAIN', undefined],
    ['refuses STARTTLS', '* OK ready', 'IMAP4rev1 STARTTLS AUTH=PLAIN', (line: string) => / STARTTLS$/.test(line) ? `${line.split(' ')[0]} NO not today\r\n` : null],
    ['says that we are signed in already', '* PREAUTH welcome', 'IMAP4rev1 STARTTLS AUTH=PLAIN', undefined],
    ['answers STARTTLS with something put in behind it', '* OK ready', 'IMAP4rev1 STARTTLS AUTH=PLAIN', (line: string) => / STARTTLS$/.test(line) ? `${line.split(' ')[0]} OK go\r\n* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\n` : null],
  ] as const)('turns away from a server that %s', async (_, greeting, abilities, answer) => {
    const server = await plain(greeting, abilities, answer), one = open(server.port, { imap: { host: HOST, port: server.port, tls: 'starttls' } });
    await expect(one.page(null, 1, never)).rejects.toMatchObject({ code: 'not-safe', text: expect.stringContaining('not safe') });
    expect(server.heard.join('\n')).not.toMatch(secret);
  });
  it('turns away from a certificate of a stranger', async () => {
    const server = await fake();
    await expect(open(server.port, { net: { ...testNet(), ca: undefined } }).page(null, 1, never)).rejects.toMatchObject({ code: 'not-safe' });
    expect(server.heard).toEqual([]);
  });
  // Letters of a name that look like a word for a broken line say nothing.
  it.each(['other.example', 'stovepipe.example'])('turns away from a certificate with another name than %s', async (host) => {
    const server = await fake();
    await expect(open(server.port, { imap: { host, port: server.port, tls: 'tls' }, net: { ...testNet(), allowPrivate: [host] } }).page(null, 1, never)).rejects.toMatchObject({ code: 'not-safe' });
    expect(server.heard).toEqual([]);
  });
  it.each([['tls', 'broken'], ['tls', 'closed'], ['tls', 'gone at once'], ['starttls', 'broken'], ['starttls', 'closed'], ['starttls', 'gone at once']] as const)('a line that is lost before it is secret (%s, %s) is a lost line, and no bad certificate', async (tls, how) => {
    let hello = 0;
    const server: Server = createServer((socket) => {
      const cut = () => { hello++; if (how === 'broken') socket.resetAndDestroy(); else socket.end(); };
      socket.on('error', () => {});
      if (tls === 'tls') { if (how === 'gone at once') cut(); else socket.once('data', cut); return; }
      socket.write('* OK ready\r\n');
      socket.on('data', (chunk) => {
        for (const line of chunk.toString('latin1').split('\r\n').filter(Boolean)) {
          const tag = line.split(' ')[0];
          if (/ STARTTLS$/.test(line)) { socket.removeAllListeners('data').once('data', cut).write(`${tag} OK go\r\n`); if (how === 'gone at once') cut(); return; }
          socket.write(/ CAPABILITY$/i.test(line) ? `* CAPABILITY IMAP4rev1 STARTTLS AUTH=PLAIN\r\n${tag} OK done\r\n` : `${tag} OK done\r\n`);
        }
      });
    }).listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    closing.push(() => server.close());
    const { port } = server.address() as AddressInfo;
    await expect(open(port, { imap: { host: HOST, port, tls } }).page(null, 1, never)).rejects.toMatchObject({ code: 'line' });
    expect(hello).toBeGreaterThan(0);
  });
  it('a server that never answers while the two agree is one that does not answer', () => {
    const late = Object.assign(new Error('Failed to upgrade connection in required time'), { code: 'UPGRADE_TIMEOUT', tlsFailed: true });
    expect(inWords(late, 'imap', HOST)).toMatchObject({ code: 'not-reached' });
  });
  it('goes to no private address unless its name is allowed, and does not even knock', async () => {
    const server = await fake();
    await expect(open(server.port, { net: { ...testNet(), allowPrivate: [] } }).page(null, 1, never)).rejects.toMatchObject({ code: 'private-host' });
    await expect(open(server.port, { imap: { host: '127.0.0.1', port: server.port, tls: 'tls' } }).page(null, 1, never)).rejects.toMatchObject({ code: 'private-host' });
    expect(server.most).toBe(0);
  });
  it('looks a name up once for each line and goes to that very address', async () => {
    const server = await fake();
    let asked = 0;
    // The second answer would lead somewhere else, as when somebody plays with DNS.
    const lookup = async () => [{ address: ++asked === 1 ? '127.0.0.1' : '192.0.2.1', family: 4 }], one = open(server.port, { net: { ...testNet(), lookup } });
    server.add(mime('a'));
    expect((await one.page(null, 5, never)).messages).toHaveLength(1);
    expect((await one.page(null, 5, never)).messages).toHaveLength(1);
    expect(asked).toBe(1);
  });
  it('tries the next address when the first does not answer', async () => {
    const server = await fake();
    server.add(mime('a'));
    const one = open(server.port, { net: { ...testNet(), lookup: async () => [{ address: '127.0.0.9', family: 4 }, { address: '127.0.0.1', family: 4 }] } });
    expect((await one.page(null, 5, never)).messages).toHaveLength(1);
  });
});

describe('waiting for news', () => {
  it('renews its call on one line, and the clock wakes too', async () => {
    const server = await fake(), one = open(server.port, { times: { renew: 60, clock: 40 } }), stop = new AbortController();
    let woken = 0;
    const watching = one.watch(() => { woken++; }, stop.signal);
    await until(() => server.heard.filter((line) => / IDLE$/.test(line)).length >= 4);
    expect(woken).toBeGreaterThan(1);
    expect(server.heard.filter((line) => /AUTHENTICATE/.test(line))).toHaveLength(1);
    stop.abort();
    await watching;
    const before = woken;
    await new Promise((done) => setTimeout(done, 100));
    expect(woken).toBe(before);
  });
  it('asks a server that cannot call every few seconds, and one that can once when it begins to listen and then only now and then', async () => {
    const server = await fake();
    server.can = server.can.replace(' IDLE', '');
    const one = open(server.port, { times: { look: 30, clock: 100_000 } }), stop = new AbortController();
    let woken = 0;
    const watching = one.watch(() => { woken++; }, stop.signal);
    await until(() => woken >= 3);
    stop.abort();
    await watching;
    const quiet = await fake(), two = open(quiet.port, { times: { look: 30, clock: 100_000 } }), end = new AbortController();
    let heard = 0;
    const listening = two.watch(() => { heard++; }, end.signal);
    await until(() => quiet.heard.some((line) => / IDLE$/.test(line)));
    await new Promise((done) => setTimeout(done, 150));
    expect(heard).toBe(1);
    end.abort();
    await listening;
  });
  it('waits longer and longer for a server that is away', async () => {
    const server = await fake(), one = open(server.port, { times: { back: 20, clock: 100_000 } }), stop = new AbortController();
    server.greeting = '* BYE not now';
    const watching = one.watch(() => {}, stop.signal);
    await new Promise((done) => setTimeout(done, 700));
    expect(server.most).toBe(1);
    stop.abort();
    await watching;
  });
});
