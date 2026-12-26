import { createServer, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SlowDown, type FrozenMail, type SendResult } from '../provider.ts';
import { send, signIn, type Smtp } from './send.ts';
import { CUTS, fakeSmtp, type FakeSmtp, type Plan } from './test/fake-smtp.ts';
import { HOST, testNet } from './test/rig.ts';

let fake: FakeSmtp;
beforeAll(async () => { fake = await fakeSmtp(); });
afterAll(() => fake.close());

const never = new AbortController().signal;
const smtp = (plan: Plan = {}): Smtp => {
  Object.assign(fake, { plan, taken: [], heard: [], plainHeard: [] });
  return { server: { host: HOST, port: fake.port, tls: plan.tls?.startsWith('starttls') ? 'starttls' : 'tls' }, user: 'ana@home.example', password: 'secret', net: testNet(), waits: { before: 1500, answer: 600, person: 10 } };
};
let count = 0;
export const letter = (to: string[], size = 100): FrozenMail => {
  const operation = `op-${++count}`, head = `From: Ana <ana@home.example>\r\nTo: ${to[0]}\r\nSubject: Hello\r\nMessage-ID: <${operation}@home.example>\r\nX-Deft-Operation: ${operation}\r\n`;
  const body = `\r\n.starts with a dot\r\n${'line of text\r\n'.repeat(Math.ceil(size / 14))}`;
  return { operation, draft: `draft-${count}`, messageId: `<${operation}@home.example>`, from: { name: 'Ana', email: 'ana@home.example' }, to, wire: Buffer.from(head + body), copy: Buffer.from(`${head}Bcc: ${to.at(-1)}\r\n${body}`), utf8: false, thread: { threadRef: null, answers: null } };
};
const ben = 'ben@far.example', cleo = 'cleo@far.example', dan = 'dan@far.example';
const states = (result: SendResult) => result.is === 'answered' ? result.people.map((one) => one.is).join(' ') : `${result.is} ${result.code}${result.later ? ' later' : ''}`;

describe('sending', () => {
  it('sends the wire form to the envelope, and names each person', async () => {
    for (const plan of [{}, { pipelining: true }, { tls: 'starttls' as const }]) {
      const mail = letter([ben, cleo]), result = await send(mail, smtp(plan), never);
      expect(result).toEqual({ is: 'answered', ref: null, people: [{ email: ben, is: 'accepted', text: null }, { email: cleo, is: 'accepted', text: null }] });
      expect(fake.taken).toHaveLength(1);
      expect(fake.taken[0]).toMatchObject({ from: 'ana@home.example', to: [ben, cleo] });
      expect(fake.taken[0]!.body).toBe(Buffer.from(mail.wire).toString('latin1'));
      expect(fake.taken[0]!.body).not.toContain('Bcc');
    }
  });
  it('gives a clear no to one person and a yes to the other', async () => {
    for (const pipelining of [false, true]) {
      const result = await send(letter([ben, cleo, dan]), smtp({ pipelining, people: { [cleo]: '550 5.1.1 unknown user', [dan]: '450 4.2.0 busy' } }), never);
      expect(states(result)).toBe('accepted refused refused');
      expect(result).toMatchObject({ people: [{}, { text: 'There is no such address. It said: “550 5.1.1 unknown user”' }, { text: 'The mail server does not take it right now. Try again later. It said: “450 4.2.0 busy”' }] });
      expect(fake.taken[0]!.to).toEqual([ben]);
    }
  });
  it('knows a clear no for everyone, at every step', async () => {
    for (const pipelining of [false, true]) {
      expect(states(await send(letter([ben, cleo]), smtp({ pipelining, people: { [ben]: '550 no', [cleo]: '550 no' } }), never))).toBe('refused refused');
      expect(states(await send(letter([ben, cleo]), smtp({ pipelining, end: '554 5.7.1 spam' }), never))).toBe('refused refused');
      for (const mail of [letter([ben]), letter([ben, cleo])]) {
        expect(states(await send(mail, smtp({ pipelining, mail: '550 5.7.1 not you' }), never))).toBe('nothing-went sender');
        expect(states(await send(mail, smtp({ pipelining, mail: '451 4.7.1 slow' }), never))).toBe('nothing-went not-now later');
        expect(states(await send(mail, smtp({ pipelining, mail: '552 5.3.4 too big' }), never))).toBe('nothing-went too-big');
      }
      expect(fake.taken).toHaveLength(0);
    }
  });
  it('tries again later when nobody was accepted and every no is a temporary one', async () => {
    const busy = { [ben]: '450 4.2.0 busy', [cleo]: '451 4.7.1 come back in five minutes' };
    for (const pipelining of [false, true]) {
      expect(await send(letter([ben, cleo]), smtp({ pipelining, people: busy }), never)).toEqual({ is: 'nothing-went', code: 'not-now', text: 'Your mail server does not take this mail right now. It said: “450 4.2.0 busy”', fix: 'It is tried again by itself.', later: true });
      for (const plan of [{ data: '451 4.3.0 later' }, { end: '451 4.3.0 later' }, { end: '421 4.3.0 closing' }, { end: '452 4.3.1 no room now', people: { [cleo]: '450 busy' } }]) expect(states(await send(letter([ben, cleo]), smtp({ pipelining, ...plan }), never)), JSON.stringify(plan)).toBe('nothing-went not-now later');
      // The line went after the only no, and that was a temporary one.
      expect(states(await send(letter([ben, cleo]), smtp({ pipelining, people: { [ben]: '450 busy' }, cut: 'no-data' }), never))).toBe('nothing-went line later');
      // One clear no for good, and the person must hear of it.
      expect(states(await send(letter([ben, cleo]), smtp({ pipelining, people: { ...busy, [ben]: '550 5.1.1 nobody' } }), never))).toBe('refused refused');
      expect(states(await send(letter([ben, cleo]), smtp({ pipelining, people: { [ben]: '550 5.1.1 nobody' }, end: '451 later' }), never))).toBe('refused refused');
      expect(fake.taken).toHaveLength(0);
      // Somebody has it: then it is never sent again by itself.
      expect(states(await send(letter([ben, cleo]), smtp({ pipelining, people: { [ben]: '450 busy' } }), never))).toBe('refused accepted');
    }
  });
  it('does not trust a yes that came too early or is no answer at all', async () => {
    expect(states(await send(letter([ben]), smtp({ end: '354 go on' }), never))).toBe('unsure');
    expect(states(await send(letter([ben]), smtp({ end: 'hello' }), never))).toBe('unsure');
  });
  it('says too big before anything leaves', async () => {
    expect(states(await send(letter([ben], 5000), smtp({ size: 1000 }), never))).toBe('nothing-went too-big');
    for (const pipelining of [false, true]) for (const plan of [{ mail: '552 5.3.4 too big' }, { data: '552 5.3.4 too big' }]) expect(states(await send(letter([ben, cleo], 5000), smtp({ pipelining, ...plan }), never))).toBe('nothing-went too-big');
  });
  it('says whether it is certain that the size was the reason', async () => {
    const certain = async (server: Parameters<typeof smtp>[0]) => (await send(letter([ben], 5000), smtp(server), never) as { certain?: boolean }).certain;
    expect([await certain({ size: 1000 }), await certain({ mail: '552 5.3.4 too big' }), await certain({ end: '552 5.3.4 too big' }), await certain({ mail: '552 no' }), await certain({ end: '552 no' })]).toEqual([true, true, true, false, false]);
  });
  it('says too big also when the server finds out at the end', async () => {
    for (const pipelining of [false, true]) {
      for (const end of ['552 message too large', '552 5.3.4 too big', '554 5.3.4 too big']) expect(states(await send(letter([ben, cleo], 5000), smtp({ pipelining, end }), never)), end).toBe('nothing-went too-big');
      // That is the mailbox of the other side, and no smaller mail helps.
      expect(await send(letter([ben]), smtp({ pipelining, end: '552 5.2.2 mailbox full' }), never)).toMatchObject({ is: 'answered', people: [{ is: 'refused', text: expect.stringContaining('This mailbox is full.') }] });
    }
  });
  it('refuses broken addresses and nobody', async () => {
    expect(states(await send(letter([]), smtp(), never))).toBe('nothing-went nobody');
    for (const one of ['ben', 'ben@', 'b n@far.example', 'ben@far.example>\r\nRCPT TO:<eve@far.example', '"ben\0"@far.example', '"b\ten"@far.example', 'ben@far.example\r\n', 'ben\u0085@far.example']) {
      expect(states(await send(letter([ben, one]), smtp(), never)), one).toBe('nothing-went bad-address');
      const result = await send({ ...letter([ben]), from: { name: 'Ana', email: one } }, smtp(), never);
      expect(result, one).toMatchObject({ is: 'nothing-went', code: 'bad-address', later: false, fix: 'Choose another address to send from.' });
    }
    expect(states(await send({ ...letter([ben]), from: { name: '', email: '' } }, smtp(), never))).toBe('nothing-went bad-address');
    expect(fake.heard).toEqual([]);
  });
  it('sends an address in other letters only to a server that knows them', async () => {
    const people = ['दीप्ति@far.example', ben], mail = { ...letter(people), utf8: true };
    expect(states(await send(mail, smtp(), never))).toBe('accepted accepted');
    expect(fake.heard.find((line) => line.startsWith('MAIL'))).toContain('SMTPUTF8');
    expect(Buffer.from(fake.taken[0]!.to[0]!, 'latin1').toString()).toBe(people[0]);
    // Also when whoever froze it forgot to say so.
    for (const utf8 of [true, false]) {
      expect(await send({ ...mail, utf8 }, smtp({ utf8: false }), never)).toMatchObject({ is: 'nothing-went', code: 'no-utf8', text: expect.stringContaining(people[0]!), later: false });
      expect(fake.heard.join('\n')).not.toMatch(/MAIL|RCPT|DATA/);
    }
    // A name of a host in other letters has a plain form that every server knows.
    expect(states(await send(letter(['ben@bücher.example']), smtp({ utf8: false }), never))).toBe('accepted');
    expect(fake.taken[0]!.to).toEqual(['ben@xn--bcher-kva.example']);
  });
  it('sends once to someone who is named twice, and answers for both', async () => {
    expect(states(await send(letter([ben, ben]), smtp(), never))).toBe('accepted accepted');
    expect(fake.taken[0]!.to).toEqual([ben]);
  });

  const before = new Set(['connect', 'half-greeting', 'no-ehlo', 'then-ehlo', 'no-auth', 'then-auth', 'no-mail', 'then-mail', 'no-rcpt', 'then-rcpt', 'no-last-rcpt', 'no-data', 'then-data']);
  const word = (cut: string) => before.has(cut) ? 'nothing-went line later' : cut === 'then-yes' ? 'accepted accepted' : cut === 'then-no' ? 'refused refused' : cut === 'then-later' ? 'nothing-went not-now later' : 'unsure unsure';
  it.each(CUTS)('says what is true when the line is cut at %s', async (cut) => {
    for (const pipelining of [false, true]) {
      const said = states(await send(letter([ben, cleo], 200_000), smtp({ cut, pipelining }), never));
      // The answer to DATA and the end of the line come together: the body may have begun or not. Both words are true.
      if (cut === 'then-data') expect(['nothing-went line later', 'unsure unsure']).toContain(said);
      else expect(said, `pipelining ${pipelining}`).toBe(word(cut));
    }
  });
  it.each(['no-ehlo', 'no-auth', 'no-rcpt', 'no-data', 'body-begins', 'taken-no-answer', 'taken-half-answer'] as const)('says what is true when the server goes quiet at %s', async (silent) => {
    const said = states(await send(letter([ben, cleo], 200_000), smtp({ silent }), never));
    expect(said).toMatch(before.has(silent) ? /^nothing-went .* later$/ : /^unsure unsure$/);
  });
  it('keeps a clear no after a cut line', async () => {
    for (const pipelining of [false, true]) {
      const people = { [ben]: '550 5.1.1 nobody' };
      expect(states(await send(letter([ben, cleo]), smtp({ people, pipelining, cut: 'taken-no-answer' }), never))).toBe('refused unsure');
      expect(states(await send(letter([ben, cleo]), smtp({ people, pipelining, cut: 'no-data' }), never))).toBe('refused refused');
    }
  });
  it('stops when it is told to, and still says what is true', async () => {
    const early = new AbortController();
    setTimeout(() => early.abort(), 100);
    expect(states(await send(letter([ben]), smtp({ silent: 'no-mail' }), early.signal))).toBe('nothing-went stopped later');
    const late = new AbortController();
    setTimeout(() => late.abort(), 200);
    expect(states(await send(letter([ben]), smtp({ silent: 'taken-no-answer' }), late.signal))).toBe('unsure');
    const done = new AbortController();
    done.abort();
    expect(states(await send(letter([ben]), smtp(), done.signal))).toBe('nothing-went stopped later');
  });

  it.each([['tls', 'broken'], ['tls', 'closed'], ['tls', 'gone at once'], ['starttls', 'broken'], ['starttls', 'closed'], ['starttls', 'gone at once']] as const)('tries again when the line is lost before it is secret (%s, %s)', async (tls, how) => {
    let hello = 0;
    const server = createServer((socket) => {
      const cut = () => { hello++; if (how === 'broken') socket.resetAndDestroy(); else socket.end(); };
      socket.on('error', () => {});
      if (tls === 'tls') { if (how === 'gone at once') cut(); else socket.once('data', cut); return; }
      socket.write('220 mail.example ready\r\n');
      socket.on('data', (chunk) => {
        if (/^STARTTLS/i.test(chunk.toString())) { socket.removeAllListeners('data').once('data', cut).write('220 2.0.0 go ahead\r\n'); if (how === 'gone at once') cut(); }
        else socket.write('250-mail.example\r\n250 STARTTLS\r\n');
      });
    }).listen(0, '127.0.0.1');
    await new Promise((done) => server.once('listening', done));
    try { expect(states(await send(letter([ben]), { ...smtp(), server: { host: HOST, port: (server.address() as AddressInfo).port, tls } }, never))).toBe('nothing-went line later'); } finally { server.close(); }
    expect(hello).toBeGreaterThan(0);
  });
  it('never sends a password without TLS', async () => {
    for (const tls of ['starttls-missing', 'starttls-refused'] as const) {
      expect(states(await send(letter([ben]), smtp({ tls }), never))).toBe('nothing-went not-safe');
      expect(fake.plainHeard.join('\n')).not.toMatch(/AUTH|MAIL/);
    }
    expect(states(await send(letter([ben]), smtp({ tls: 'wrong-name' }), never))).toBe('nothing-went not-safe');
    const stranger = smtp();
    expect(states(await send(letter([ben]), { ...stranger, net: { ...stranger.net, ca: undefined } }, never))).toBe('nothing-went not-safe');
    expect(fake.heard).toEqual([]);
    const inside = smtp();
    expect(states(await send(letter([ben]), { ...inside, net: { ...inside.net, allowPrivate: [] } }, never))).toBe('nothing-went private-host');
  });
  it('has words for a sign-in that fails', async () => {
    const words = async (auth: string) => signIn(smtp({ auth }), never).then(() => 'in', (error: { constructor: { name: string }; text: string }) => `${error.constructor.name}: ${error.text}`);
    expect(await words('235 ok')).toBe('in');
    expect(await words('535 5.7.8 Username and Password not accepted')).toBe('SignedOut: Your mail provider did not accept this address and password for sending mail.');
    expect(await words('534 5.7.9 Application-specific password required')).toBe('SignedOut: Your mail provider wants an app password here, not your usual one.');
    expect(await words('535 5.7.139 Authentication unsuccessful, SmtpClientAuthentication is disabled for the Tenant')).toBe('SignedOut: Your company does not let mail programs in for sending mail.');
    expect(await words('454 4.7.0 Too many login attempts, please try again later')).toMatch(/^TooMuch: /);
    expect(states(await send(letter([ben]), smtp({ auth: '535 5.7.8 no' }), never))).toBe('nothing-went signed-out');
  });
  it('throws at the door when the server asks us to wait, with the time', async () => {
    const error = await send(letter([ben]), smtp({ auth: '454 4.7.0 busy' }), never).catch((one: unknown) => one);
    expect(error).toBeInstanceOf(SlowDown);
    expect((error as SlowDown).waitMs).toBe(5 * 60_000);
    expect(fake.heard.join('\n')).not.toMatch(/MAIL|RCPT|DATA/);
  });
  it('begins its time anew after the sign-in, with more of it for each person', async () => {
    // Each answer takes 100 ms: a greeting, EHLO and AUTH, then MAIL, ten people and DATA.
    const people = Array.from({ length: 10 }, (_, i) => `p${i}@far.example`), slow = (before: number, person: number) => ({ ...smtp({ slowMs: 100 }), waits: { before, answer: 1000, person } });
    expect(states(await send(letter(people), slow(500, 100), never))).toBe(people.map(() => 'accepted').join(' '));
    expect(states(await send(letter(people), slow(500, 0), never))).toBe('nothing-went not-reached later');
  });
  it('waits for a slow server', async () => {
    expect(states(await send(letter([ben]), smtp({ slowMs: 100 }), never))).toBe('accepted');
  });
});
