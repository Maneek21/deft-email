/**
 * Sending over SMTP. One connection for one mail, one try, and one honest answer for each person.
 * What decides is whether the body had begun to leave: before that nothing can have gone out, after it only a complete answer counts.
 */
import { Readable } from 'node:stream';
import { domainToASCII } from 'node:url';
import SMTPConnection from 'nodemailer/lib/smtp-connection';
import type { FrozenMail, SendResult } from '../provider.ts';
import { SignedOut, SlowDown } from '../provider.ts';
import { addressesOf, target, type Net, type Server } from './net.ts';
import { inWords, Trouble } from './words.ts';

export type Smtp = {
  server: Server; user: string; password: string; net: Net;
  /** For tests: how long to wait for everything before the body, and for the answer after it. */
  waits?: { before: number; answer: number; person?: number };
};
type Failure = Error & { code?: string; command?: string; response?: string; responseCode?: number };
type Refusal = Failure & { recipient?: string };
type Envelope = { from: string; to: string[]; size: number; use8BitMime: boolean; rejectedErrors?: Refusal[] };
type Line = InstanceType<typeof SMTPConnection>;

const WAITS = { before: 2 * 60_000, answer: 10 * 60_000, person: 2000 }; // RFC 5321, 4.5.3.2: ten minutes for the answer after the body
const STEP = 60 * 1024;

/** A line that is signed in. The first address of the server that answers is used. */
async function open(smtp: Smtp, signal: AbortSignal): Promise<Line> {
  signal.throwIfAborted();
  const { server } = smtp, addresses = await addressesOf(server.host, smtp.net, signal);
  for (const [i, address] of addresses.entries()) {
    const { host, port, secure, tls } = target(server, address, smtp.net);
    // The name we say hello with tells nothing about this machine.
    const line = new SMTPConnection({
      host, port, secure, tls, requireTLS: !secure, name: '[127.0.0.1]', connectionTimeout: 20_000, greetingTimeout: 20_000, socketTimeout: (smtp.waits ?? WAITS).answer, socketCloseTimeout: 1000, logger: false,
    });
    try {
      await step(line, signal, (done) => line.connect(done));
      if (!line.secure) throw Object.assign(new Error('no TLS'), { code: 'ETLS' });
      await step(line, signal, (done) => line.login({ user: smtp.user, pass: smtp.password }, done));
      return line;
    } catch (error) {
      line.close();
      signal.throwIfAborted();
      const words = inWords(error, 'smtp', server.host);
      if (words instanceof Trouble && words.code === 'not-reached' && i < addresses.length - 1) continue;
      throw words;
    }
  }
  throw new Trouble('not-reached', `${server.host} does not answer.`, 'It is tried again by itself.');
}

/** One step on the line. It ends with its own answer, with the end of the line, or when nobody waits any more. */
function step(line: Line, signal: AbortSignal, start: (done: (error?: Error | null) => void) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const over = (error?: Error | null) => { if (settled) return; settled = true; line.off('error', over).off('end', ended).on('error', () => {}); signal.removeEventListener('abort', stopped); if (error) reject(error); else resolve(); };
    // The library may close the line first and give its reason right after: the reason counts.
    const ended = () => setImmediate(() => over(Object.assign(new Error('the line ended'), { code: 'ECONNECTION' })));
    const stopped = () => { over(signal.reason as Error); line.close(); };
    line.on('error', over).on('end', ended);
    signal.addEventListener('abort', stopped, { once: true });
    if (signal.aborted) stopped(); else start(over);
  });
}

/** Only signs in. Throws words for a person. Gives back the largest mail the server says it takes, when it says so. */
export async function signIn(smtp: Smtp, signal: AbortSignal): Promise<number | null> {
  const line = await open(smtp, AbortSignal.any([signal, AbortSignal.timeout(60_000)]));
  line.quit();
  // Private in the library, like the list of what the server can do below. A test watches over it.
  return (line as unknown as { _maxAllowedSize?: number })._maxAllowedSize || null;
}

const nothing = (code: string, text: string, fix: string, later: boolean): SendResult => ({ is: 'nothing-went', code, text, fix, later });
const whole = (address: string) => { const at = address.lastIndexOf('@'); return at < 1 ? address.trim() : `${address.slice(0, at)}@${domainToASCII(address.slice(at + 1)) || address.slice(at + 1)}`.trim(); };
/** One part before the @, or one in quotes. No control signs, wherever they stand: they could end the line and begin another command. */
const isAddress = (email: string) => { const wire = whole(email); return !/[\u0000-\u001f\u007f-\u009f]/.test(email) && (/^[^\s<>@"]+@[^\s<>@]+$/.test(wire) || /^"[^<>]*"@[^\s<>@]+$/.test(wire)); };
const clear = (error: Failure | null, command: string) => error?.command === command && error.responseCode !== undefined && error.responseCode >= 400 && error.responseCode < 600;

/** Throws only a SlowDown, at the door: then nothing has left. Everything else is an answer. */
export async function send(mail: FrozenMail, smtp: Smtp, signal: AbortSignal): Promise<SendResult> {
  const from = whole(mail.from.email), byWire = new Map<string, string[]>();
  for (const email of mail.to) byWire.set(whole(email), [...(byWire.get(whole(email)) ?? []), email]);
  const bad = mail.to.find((one) => !isAddress(one));
  if (!byWire.size) return nothing('nobody', 'This mail is for nobody.', 'Add an address and send it again.', false);
  if (bad !== undefined) return nothing('bad-address', `“${bad}” is not a mail address.`, 'Correct it and send it again.', false);
  if (!isAddress(mail.from.email)) return nothing('bad-address', `“${mail.from.email}” is not a mail address.`, 'Choose another address to send from.', false);

  const { before, person = WAITS.person } = smtp.waits ?? WAITS;
  // Until the body leaves we may stop at any time, and then it is certain that nothing went.
  const early = new AbortController(), wait = (ms: number) => setTimeout(() => early.abort(new Trouble('not-reached', `${smtp.server.host} takes too long to answer.`, 'It is tried again by itself.')), ms);
  let clock = wait(before);
  const stop = AbortSignal.any([signal, early.signal]);

  let line: Line;
  try {
    line = await open(smtp, stop);
    // The sign-in had its time. Now there is an answer to wait for from each person.
    clearTimeout(clock);
    clock = wait(before + person * byWire.size);
  } catch (error) {
    clearTimeout(clock);
    if (error instanceof SlowDown) throw error;
    if (error instanceof SignedOut) return nothing('signed-out', error.text, error.fix, false);
    if (error instanceof Trouble) return nothing(error.code, error.text, error.fix, !['bad-host', 'private-host', 'not-safe'].includes(error.code));
    return nothing('stopped', 'Sending was stopped before anything left.', 'Send it again.', true);
  }

  // The library would send such an address to a server that does not know it, and nobody could say where it ends up.
  const special = [mail.from.email, ...mail.to].find((one) => /[^\x00-\x7f]/.test(one.slice(0, one.lastIndexOf('@'))));
  if ((mail.utf8 || special) && !(line as unknown as { _supportedExtensions: string[] })._supportedExtensions.includes('SMTPUTF8')) {
    clearTimeout(clock);
    line.quit();
    return nothing('no-utf8', `Your mail server cannot send ${special ? `to or from “${special}”` : 'to one of these addresses'}: it only knows addresses in plain letters.`, 'Use another address of this person, or send it from another mailbox.', false);
  }

  let began = false, ended = false, at = 0;
  const wire = Buffer.from(mail.wire.buffer, mail.wire.byteOffset, mail.wire.byteLength);
  const body = new Readable({
    read() {
      if (!began) { began = true; clearTimeout(clock); }
      if (at < wire.length) { this.push(wire.subarray(at, at += STEP)); return; }
      ended = true;
      this.push(null);
    },
  });
  const envelope: Envelope = { from, to: [...byWire.keys()], size: wire.length, use8BitMime: wire.some((byte) => byte > 127) };
  let failed: Failure | null = null;
  try {
    await step(line, stop, (done) => line.send(envelope, body, done));
  } catch (error) { failed = error as Failure; }
  clearTimeout(clock);
  if (failed) line.close(); else line.quit();

  // Everything the server said about a single person stays true, whatever happened to the line later.
  const noes = envelope.rejectedErrors ?? [], refused = new Map(noes.map((one) => [one.recipient!, inPlainWords(one.response)])), temporary = noes.every(isTemporary);
  const everyone = (is: 'accepted' | 'refused' | 'unsure', text: string | null): SendResult => ({
    is: 'answered', ref: null,
    people: mail.to.map((email) => { const no = refused.get(whole(email)); return no === undefined ? { email, is, text } : { email, is: 'refused', text: no }; }),
  });
  if (!failed && ended) return everyone('accepted', null);
  // The no to the sender comes first. With PIPELINING the people went along with it, and each of them has a no only because of it.
  const tooBig = () => ({ ...nothing('too-big', 'This mail is too big for your mail server.', 'Take out a file, or send it as a link.', false), certain: !failed!.response || /5\.3\.4/.test(failed!.response) });
  if (failed?.command === 'MAIL FROM' && (failed.code === 'EMESSAGE' || (clear(failed, 'MAIL FROM') && /^552|5\.3\.4|size/i.test(failed.response ?? '')))) return tooBig();
  if (clear(failed, 'MAIL FROM')) {
    const later = isTemporary(failed!);
    return nothing(later ? 'not-now' : 'sender', later ? 'Your mail server does not take mail right now.' : `Your mail server does not let you send as ${mail.from.email}.`, later ? 'It is tried again by itself.' : 'Choose another address to send from.', later);
  }
  const notNow = (no: Failure) => nothing('not-now', `Your mail server does not take this mail right now. It said: “${words(no.response)}”`, 'It is tried again by itself.', true);
  if (clear(failed, 'DATA')) {
    // 552 with 5.2.2 is a full mailbox on the other side.
    if (/^552(?![ -]5\.2\.2)|^5\d\d[ -]5\.3\.4/.test(failed!.response ?? '')) return tooBig();
    return isTemporary(failed!) && temporary ? notNow(failed!) : everyone('refused', inPlainWords(failed!.response));
  }
  if (began) return everyone('unsure', 'The line broke before your mail server said whether it took the mail.');
  if (refused.size === byWire.size) return temporary ? notNow(noes[0]!) : everyone('refused', null);
  // Some had a clear no for good and then the line went, before the body: the others did not get it either.
  if (!temporary) return everyone('refused', 'The line to your mail server broke before the mail left. It did not go to this person.');
  if (signal.aborted) return nothing('stopped', 'Sending was stopped before anything left.', 'Send it again.', true);
  if (failed instanceof Trouble) return nothing(failed.code, failed.text, failed.fix, true);
  return nothing('line', `The connection to ${smtp.server.host} broke off before the mail left.`, 'It did not go out. It can be sent again.', true);
}

const isTemporary = (no: Failure) => no.responseCode !== undefined && no.responseCode >= 400 && no.responseCode < 500;
const words = (response: string | undefined) => (response ?? '').replace(/\r?\n\d{3}[- ]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
/** A mail server's no, for a person, with its own words behind it. */
function inPlainWords(response: string | undefined): string {
  const said = words(response), now = said.startsWith('4');
  const [, kind] = /^\d{3}[ -]([245]\.\d+\.\d+)/.exec(said) ?? [];
  const plain = /5\.1\.[123]\b/.test(kind ?? '') || /no such|unknown (user|recipient)|does not exist|user unknown/i.test(said) ? 'There is no such address.'
    : /\.2\.2$/.test(kind ?? '') || /mailbox (is )?full|over quota/i.test(said) ? 'This mailbox is full.'
      : /5\.3\.4$/.test(kind ?? '') || /^552/.test(said) ? 'This mail is too big.'
        : now ? 'The mail server does not take it right now. Try again later.' : 'The mail server does not take this mail.';
  return said ? `${plain} It said: “${said}”` : plain;
}
