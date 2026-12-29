/**
 * Sending. One try, and an honest answer: a complete no means that nothing went, a missing answer after the mail began to leave means that nobody knows.
 * Google reads the people from the mail and answers once for all of them. An address where nobody lives comes back later as a mail, as in Gmail itself.
 */
import { emailKey, readAddresses } from '../../content/addresses.ts';
import { readHeaders } from '../../content/headers.ts';
import { SignedOut, type FrozenMail, type SendResult } from '../provider.ts';
import { Trouble } from '../imap/words.ts';
import { LARGEST, type Api } from './api.ts';
import { Broken, TooLong } from './line.ts';
import { hex, isId } from './mails.ts';
import type { SendAs } from './labels.ts';

type Nothing = Extract<SendResult, { is: 'nothing-went' }>;
const nothing = (code: string, text: string, fix: string, later = false): Nothing => ({ is: 'nothing-went', code, text, fix, later });
const tooBig = () => nothing('too-big', 'This mail is too large for Gmail.', 'Send fewer or smaller files, or a link to them.');
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** What no mail server can take: RFC 5321, 4.5.3.1. Google refuses the whole mail for one such address. */
const cannotBe = (email: string): boolean => { const at = email.lastIndexOf('@'); return at < 1 || Buffer.byteLength(email.slice(0, at)) > 64 || Buffer.byteLength(email.slice(at + 1)) > 255 || /[\s<>]/.test(email); };
/**
 * Google hears of the people from the mail and from nowhere else. When somebody of the envelope stands in no line of it, or a hidden one is impossible, the Bcc line is written anew from the envelope, each by the address alone.
 * Nobody who gets the mail ever sees that line.
 */
function forGoogle({ copy, to }: FrozenMail, impossible: Set<string>): Uint8Array {
  const text = Buffer.from(copy.buffer, copy.byteOffset, copy.byteLength), { headers } = readHeaders(text), read = (line: string) => headers.all(line).flatMap(readAddresses).map((one) => emailKey(one.email));
  const shown = new Set([...read('to'), ...read('cc')]), named = new Set([...shown, ...read('bcc')]);
  if (!impossible.size && to.every((email) => named.has(emailKey(email)))) return copy;
  const hidden = to.filter((email) => !shown.has(emailKey(email)) && !impossible.has(email)), end = text.indexOf('\r\n\r\n') + 2;
  const head = text.toString('utf8', 0, end).replace(/^Bcc:.*\r\n(?:[ \t].*\r\n)*/gim, '');
  return Buffer.concat([Buffer.from(`${hidden.length ? `Bcc: ${hidden.join(',\r\n ')}\r\n` : ''}${head}`), text.subarray(end)]);
}

/** Whether the mail names somebody it is not meant for: one that went to some people by another way in, and now goes once more to the others. Google would send it to all of them. */
function namesOthers({ copy, to }: FrozenMail): boolean {
  const { headers } = readHeaders(Buffer.from(copy.buffer, copy.byteOffset, copy.byteLength)), meant = new Set(to.map(emailKey));
  return ['to', 'cc', 'bcc'].some((line) => headers.all(line).flatMap(readAddresses).some((one) => !meant.has(emailKey(one.email))));
}

export async function send(api: Api, sendAs: (signal: AbortSignal) => Promise<SendAs[]>, mail: FrozenMail, signal: AbortSignal): Promise<SendResult> {
  if (mail.copy.length > LARGEST) return tooBig();
  if (namesOthers(mail)) return nothing('names-others', 'Not sent. This mail also names people who have it already, and Gmail would send it to them again.', 'It is a draft for the others now. Send it from there.');
  try {
    // Google would send it from the main address then, without a word.
    if (!(await sendAs(signal)).some((one) => same(one.email, mail.from.email))) return nothing('not-ours', `Gmail does not know ${mail.from.email} as an address of yours.`, 'Add it in Gmail under “Send mail as”, or choose another address.');
  } catch (error) { return early(error, signal); }
  // Only the Bcc line may be changed. An impossible address in To or Cc is for the person to correct.
  const bcc = new Set(mail.to.filter(cannotBe)), copy = forGoogle(mail, bcc), wire = Buffer.from(mail.wire.buffer, mail.wire.byteOffset, mail.wire.byteLength), head = wire.toString('utf8', 0, wire.indexOf('\r\n\r\n')), shown = [...bcc].find((email) => head.includes(email));
  if (shown !== undefined || bcc.size === mail.to.length) return nothing('bad-address', `Mail can not be sent to ${shown ?? [...bcc][0]}.`, 'Correct the address, then send it again.');
  const people = (is: 'accepted' | 'unsure', text: string | null) => mail.to.map((email) => (bcc.has(email) ? { email, is: 'refused' as const, text: 'No mail server can take this address.' } : { email, is, text })), unsure: SendResult = { is: 'answered', ref: null, people: people('unsure', null) };

  let threadId = mail.thread.threadRef ? hex(mail.thread.threadRef) : null;
  if (threadId && !isId(threadId)) threadId = null;
  for (;;) {
    let answer: Awaited<ReturnType<Api['once']>>;
    try { answer = await api.once({ is: 'send', path: 'messages/send', mail: { raw: copy, threadId } }, signal); }
    catch (error) {
      // Whatever breaks before the first byte of the mail leaves is certain. After it nobody knows, also when we were told to stop.
      if ((error instanceof Broken && error.left) || error instanceof TooLong) return unsure;
      return early(error, signal);
    }
    const { status, said, body } = answer;
    if (status >= 200 && status < 300) {
      let id: unknown;
      try { id = (JSON.parse(body.toString('utf8')) as { id?: unknown } | null)?.id; } catch { /* No answer that says anything. */ }
      // A yes that names no mail is none yet: it is looked for in Sent.
      return typeof id === 'string' && isId(id) ? { is: 'answered', ref: id, people: people('accepted', null) } : unsure;
    }
    // The mail had left by then.
    if (status >= 500 || status === 408) return unsure;
    const busy = api.busy(said);
    // The door is closed for a while, and Google says for how long. Whoever sends waits for that.
    if (busy) throw busy;
    // The thread was deleted there. The mail is an answer all the same.
    if (status === 404 && threadId) { threadId = null; continue; }
    if (status === 413 || /too large|exceeds the maximum/i.test(said.text)) return tooBig();
    if (status === 401) return nothing('google-away', 'Google does not take our sign-in right now.', 'It is tried again by itself.', true);
    if (status === 403 && /^(domainPolicy|admin)/i.test(said.reason)) return nothing('not-allowed', 'Your company does not let this app send mail.', 'Ask the person who runs your company’s Google account to allow it.');
    if (/invalid (to|cc|bcc) header|recipient address/i.test(said.text)) return nothing('bad-address', `Gmail can not send to one of these addresses: “${said.text.slice(0, 200)}”.`, 'Look at the addresses, then send it again.');
    return nothing('refused', `Gmail did not take this mail${said.text ? `: “${said.text.slice(0, 200)}”` : ''}.`, 'Look at it, then send it again.');
  }
}
/** Something went wrong before the mail began to leave. */
function early(error: unknown, signal: AbortSignal): Nothing {
  if (signal.aborted) return nothing('stopped', 'The server stopped before this went out.', 'It goes out when the server runs again.', true);
  if (error instanceof SignedOut || !(error instanceof Trouble)) throw error;
  return nothing(error.code, error.text, error.fix, true);
}
