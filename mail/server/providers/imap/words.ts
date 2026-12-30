/** What went wrong, in words for a person: what happened, and what to do. */
import { NotNow, SignedOut, SlowDown } from '../provider.ts';

/** Something that may pass by itself. `code` is for the program, the rest is for the person. */
export class Trouble extends Error {
  readonly code: string; readonly text: string; readonly fix: string;
  constructor(code: string, text: string, fix: string) { super(text); this.code = code; this.text = text; this.fix = fix; }
}
/** The place a ref named is empty now. */
export class Gone extends Trouble {
  constructor() { super('gone', 'This message is no longer there.', 'It was moved or deleted somewhere else. Nothing to do.'); }
}
/** A SlowDown that can say why. */
export class TooMuch extends SlowDown {
  readonly text: string; readonly fix: string;
  constructor(waitMs: number, text: string, fix: string) { super(waitMs); this.text = text; this.fix = fix; }
}

export type Side = 'imap' | 'smtp';
type Failure = { responseStatus?: string; code?: string; message?: string; response?: unknown; responseText?: string; responseCode?: number; serverResponseCode?: string; authenticationFailed?: boolean; tlsFailed?: boolean; command?: string; throttleReset?: number; reason?: string };

export const refused = (words: string | undefined) => new Trouble('refused', `Your mail server refused this${words ? `: “${words.slice(0, 200)}”` : ''}.`, 'Try again. If it stays this way, look at the mailbox on the site of your mail provider.');

const said = (error: Failure) => [error.serverResponseCode && `[${error.serverResponseCode}]`, error.responseText, typeof error.response === 'string' ? error.response : '', typeof error.reason === 'string' ? error.reason : '', /* of the library: */ error.responseText ? '' : error.message].filter(Boolean).join(' ');
const MINUTE = 60_000;

/** Certificates. Node names each kind of trouble with a code. */
const CERTIFICATE = /^(CERT_|DEPTH_ZERO|SELF_SIGNED|UNABLE_TO|ERR_TLS_CERT|HOSTNAME_MISMATCH|ERR_SSL)/;

/** The line broke while the two were still agreeing on how to keep it secret. That says nothing against the certificate, and nothing has gone out. */
const CUT = /^(ECONNRESET|EPIPE|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|UPGRADE_TIMEOUT)$/, CUT_SAYS = /\b(ECONNRESET|EPIPE)\b|disconnected before secure TLS|unexpected(ly)? close|closed unexpectedly|socket hang up/;

/** Turns whatever a mail library threw into one of ours. */
export function inWords(error: unknown, side: Side, host: string): Error {
  if (error instanceof SignedOut || error instanceof SlowDown || error instanceof NotNow || error instanceof Trouble) return error;
  if (error instanceof Error && error.name === 'AbortError') return error;
  const it = (error ?? {}) as Failure & { originalCode?: string }, text = said(it), code = it.originalCode ?? it.code ?? '';
  const auth = it.authenticationFailed === true || it.code === 'EAUTH';

  // A server that is busy is busy, also when it says so in answer to a password.
  if (/too many (simultaneous |concurrent )?(connections|sessions|logins)|maximum number of connections|connection limit/i.test(text)) {
    return new TooMuch(5 * MINUTE, 'Your mail provider says there are too many connections to this mailbox.', 'Close other mail programs that use it, or wait. It is tried again by itself.');
  }
  if (it.code === 'ETHROTTLE') return new TooMuch(Math.max(it.throttleReset ?? 0, MINUTE), 'Your mail provider asks us to slow down.', 'Nothing to do. It goes on by itself.');
  if (!auth && /\[OVERQUOTA\b|quota exceeded|over quota/i.test(text) && !/exceeded (command|bandwidth)/i.test(text)) return new Trouble('full', 'Your mailbox is full.', 'Delete some mail or get more space from your mail provider.');
  if (/\[(LIMIT|OVERQUOTA|THROTTLED|INUSE|UNAVAILABLE)\b|exceeded (command|bandwidth)|too many (failed )?(login|auth)|rate limit|try again later/i.test(text) && (auth || side === 'imap')) {
    return auth
      ? new TooMuch(10 * MINUTE, 'Your mail provider asks us to wait before we sign in again.', 'Nothing to do. It is tried again by itself.')
      : new TooMuch(2 * MINUTE, 'Your mail provider asks us to slow down for a little while.', 'Nothing to do. It is tried again by itself.');
  }
  if (auth && side === 'smtp' && (it.responseCode ?? 535) < 500) return new TooMuch(5 * MINUTE, 'Your mail provider cannot check the sign-in right now.', 'Nothing to do. It is tried again by itself.');

  if (auth) {
    const where = side === 'smtp' ? 'for sending mail' : 'for reading mail';
    const company = new SignedOut(`Your company does not let mail programs in ${where}.`, 'Ask the person who runs your company’s mail to allow IMAP and SMTP for you.');
    if (/disabled for your domain|CONTACTADMIN|SmtpClientAuthentication is disabled|5\.7\.139|blocked by (your )?(admin|organi[sz]ation)/i.test(text)) return company;
    if (/not enabled for IMAP|enable IMAP|IMAP (access )?is (disabled|not enabled|turned off)|IMAP use/i.test(text)) {
      return new SignedOut('IMAP is switched off for this mailbox.', 'Switch IMAP on in the settings of your mail provider, then sign in again.');
    }
    if (/contact your (domain )?admin/i.test(text)) return company;
    if (/application-specific password|app(lication)?[- ]?(specific )?password|5\.7\.9\b/i.test(text)) {
      return new SignedOut('Your mail provider wants an app password here, not your usual one.', 'Make an app password on the site of your mail provider and sign in with it.');
    }
    if (/web ?browser|WEBALERT/i.test(text)) {
      return new SignedOut('Your mail provider stopped this sign-in and wants to see you first.', 'Sign in to your mail in a browser, confirm that it was you, then sign in here again.');
    }
    if (/\[EXPIRED\b/i.test(text)) return new SignedOut('The password for this mailbox has run out.', 'Set a new password with your mail provider, then sign in again.');
    return new SignedOut(`Your mail provider did not accept this address and password ${where}.`, 'Check both. If your provider uses app passwords, make a new one and sign in with it.');
  }

  const bad = CERTIFICATE.test(code) || /certificate/i.test(it.message ?? '');
  if (bad || ((it.tlsFailed || it.code === 'ETLS' || /STARTTLS/i.test(it.message ?? '')) && !CUT.test(code) && !CUT_SAYS.test(it.message ?? ''))) {
    return new Trouble('not-safe', `The connection to ${host} is not safe, so nothing was sent to it.`, 'Check the name of the server and its port. If both are right, ask who runs it to repair its certificate.');
  }
  if (/^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|ETIMEOUT|CONNECT_TIMEOUT|GREETING_TIMEOUT|UPGRADE_TIMEOUT|EDNS)$/.test(code)) {
    return new Trouble('not-reached', `${host} does not answer.`, 'It is tried again by itself. If it stays this way, check the name of the server and its port.');
  }
  if (side === 'imap' && (it.responseStatus === 'NO' || it.responseStatus === 'BAD')) return refused(it.responseText);
  return new Trouble('line', `The connection to ${host} broke off.`, 'It is tried again by itself.');
}
