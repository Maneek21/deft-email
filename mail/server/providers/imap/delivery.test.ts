import type { ImapFlow } from 'imapflow';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FrozenMail } from '../provider.ts';
import type { ImapProvider } from './provider.ts';
import { messageId, otherClient, provide } from './test/other.ts';
import { HOST, mailServers, realServers, testNet, until, type Mail } from './test/rig.ts';

const never = new AbortController().signal;
/** From us through Postfix into Dovecot and back to us. */
describe.skipIf(!realServers)('a real mail server from end to end', () => {
  let mail: Mail, provider: ImapProvider, other: ImapFlow;
  beforeAll(async () => { mail = await mailServers({ smtp: true }); provider = provide(mail); other = await otherClient(mail); });
  afterAll(async () => { await provider?.close(); await other?.logout().catch(() => {}); await mail?.stop(); });
  let count = 0;
  const letter = (to: string[], size = 10): FrozenMail => {
    const operation = `real-${++count}`, head = `From: Ana <ana@home.example>\r\nTo: ${to[0]}\r\nSubject: =?utf-8?Q?Gr=C3=BC=C3=9Fe?=\r\nMessage-ID: <${operation}@home.example>\r\nDate: ${new Date().toUTCString()}\r\nX-Deft-Mail-Operation: ${operation}\r\nX-Deft-Mail-Draft: d-${count}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n`;
    const body = `\r\n.dots stay\r\n..\r\nGrüße\r\n${'line\r\n'.repeat(size)}`;
    return { operation, draft: `d-${count}`, messageId: `<${operation}@home.example>`, from: { name: 'Ana', email: 'ana@home.example' }, to, wire: Buffer.from(head + body), copy: Buffer.from(`${head}Bcc: hidden@home.example\r\n${body}`), utf8: false, thread: { threadRef: null, answers: null } };
  };
  const states = async (one: FrozenMail, by = provider) => { const result = await by.send(one, never); return result.is === 'answered' ? result.people.map((person) => person.is).join(' ') : `${result.is} ${result.code}`; };

  it('signs in on both sides, with TLS from the start and with STARTTLS', async () => {
    expect(await provider.check(never)).toEqual({ email: 'ana@home.example', sendAs: [{ name: 'Ana', email: 'ana@home.example' }], labels: [] });
    const upgraded = provide(mail, { imap: { host: HOST, port: mail.imap, tls: 'starttls' }, smtp: { host: HOST, port: mail.submission, tls: 'starttls' } });
    expect(await upgraded.check(never)).toMatchObject({ email: 'ana@home.example' });
    expect(await states(letter(['ben@far.example']), upgraded)).toBe('accepted');
    await upgraded.close();
  });
  it('says so when the password is wrong or the certificate has another name', async () => {
    const wrong = provide(mail, { password: 'no' });
    await expect(wrong.check(never)).rejects.toMatchObject({ text: expect.stringContaining('did not accept this address and password') });
    expect(await states(letter(['ben@far.example']), wrong)).toBe('nothing-went signed-out');
    const other = provide(mail, { imap: { host: 'other.example', port: mail.imaps, tls: 'tls' }, net: { ...testNet(), allowPrivate: ['other.example', HOST] } });
    await expect(other.check(never)).rejects.toMatchObject({ code: 'not-safe' });
    await Promise.all([wrong.close(), other.close()]);
  });
  it('sends, delivers, wakes, and brings the mail back byte by byte, without the hidden person', async () => {
    const { state } = await provider.changes(null, never), stop = new AbortController();
    let woken = false;
    const watching = provider.watch(() => { woken = true; }, stop.signal);
    await new Promise((done) => setTimeout(done, 500));
    woken = false;
    const one = letter(['ana@home.example', 'hidden@home.example'], 5000);
    expect(await states(one)).toBe('accepted accepted');
    await until(() => woken, 10_000, 'nobody was woken');
    let raw: Uint8Array | null = null;
    await until(async () => { const { changes } = await provider.changes(state, never); const found = changes.find((change) => change.is === 'new' && messageId(change.message) === one.messageId); if (found?.is === 'new') raw = found.message.raw; return !!found; });
    const text = Buffer.from(raw!).toString();
    expect(text.slice(text.indexOf('\r\n\r\n'))).toBe(Buffer.from(one.wire).toString().slice(Buffer.from(one.wire).toString().indexOf('\r\n\r\n')));
    expect(text).not.toMatch(/^bcc:|hidden@/im);
    stop.abort();
    await watching;
  });
  it('sends to an address in other letters', async () => {
    const one = { ...letter(['दीप्ति@far.example']), utf8: true };
    one.wire = Buffer.from(Buffer.from(one.wire).toString().replace('To: ', 'To: Dipti '));
    expect(await states(one)).toBe('accepted');
  });
  it('gives each person the answer of the server', async () => {
    const result = await provider.send(letter(['ben@far.example', 'gone@no.example', 'soon@later.example']), never);
    expect(result).toMatchObject({ is: 'answered', people: [{ is: 'accepted' }, { is: 'refused', text: expect.stringContaining('There is no such address.') }, { is: 'refused', text: expect.stringContaining('Try again later') }] });
    expect(await states(letter(['gone@no.example']))).toBe('refused');
    expect(await states(letter(['ben@far.example'], 300_000))).toBe('nothing-went too-big');
  });
  it('files the copy with the hidden person, once', async () => {
    const one = letter(['ben@far.example']);
    expect(await states(one)).toBe('accepted');
    const ref = await provider.fileCopy!(one, never);
    expect(await provider.fileCopy!(one, never)).toBe(ref);
    expect(Buffer.from(await provider.raw(ref, never)).toString()).toContain('Bcc: hidden@home.example');
    expect(await provider.findSent({ draft: one.draft }, Date.now(), never)).toEqual({ is: 'found', ref });
  });
});
