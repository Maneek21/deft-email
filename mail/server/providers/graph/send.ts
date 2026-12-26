/**
 * Sending, in two steps: the whole mail is put into Drafts, and then one small question sends it. Whatever goes wrong before that question leaves is certain: nothing went. Only its own answer can be lost, and then the mail
 * is looked at by its name, which stays the same in Sent (https://learn.microsoft.com/en-us/graph/outlook-immutable-id#immutable-id-with-sending-mail).
 * Microsoft answers once for all people, and before it has looked at any of them: https://learn.microsoft.com/en-us/graph/outlook-things-to-know-about-send-mail. An address where nobody lives comes back later as a mail.
 */
import { emailKey, looksLikeEmail, readAddresses } from '../../content/addresses.ts';
import { readHeaders } from '../../content/headers.ts';
import type { Address } from '../../../shared/types.ts';
import { SignedOut, SlowDown, type FrozenMail, type Ref, type SendResult } from '../provider.ts';
import { Trouble } from '../imap/words.ts';
import { inWords, isGone, No, part, quoted, type Api, type Said } from './api.ts';
import { DRAFT, OPERATION } from './compose.ts';
import type { Folders } from './folders.ts';
import { Broken } from './line.ts';
import { marks, MARKS, headBytes, timeOf, type Mail } from './mails.ts';
import { pause } from './meter.ts';
import { marked, Went, type Outbox, type Put } from './outbox.ts';

type Nothing = Extract<SendResult, { is: 'nothing-went' }>;
const nothing = (code: string, text: string, fix: string, later = false): Nothing => ({ is: 'nothing-went', code, text, fix, later });
const MB = 1024 * 1024, mb = (bytes: number) => `${Math.floor(bytes / MB)} MB`;
/**
 * The most that Microsoft lets any mailbox send: https://learn.microsoft.com/en-us/office365/servicedescriptions/exchange-online-service-description/exchange-online-limits. Most mailboxes take less, 35 MB when nobody has
 * changed it, and a personal one files of 25 MB: https://support.microsoft.com/en-us/outlook/sending-limits-in-outlook-com
 */
export const LARGEST = 150 * MB;
const tooBig = (largest: number | null): Nothing => ({ ...nothing('too-big', `This mail is too large for this mailbox.${largest ? ` It takes ${mb(largest)} at the most.` : ' Most mailboxes at Microsoft take 35 MB with everything in it, and personal ones files of 25 MB.'}`, 'Send fewer or smaller files, or a link to them.'), certain: true });
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** What no mail server can take: RFC 5321, 4.5.3.1. Microsoft refuses the whole mail for one such address, or takes it and sends a mail back. */
const cannotBe = (email: string): boolean => { const at = email.lastIndexOf('@'); return at < 1 || Buffer.byteLength(email.slice(0, at)) > 64 || Buffer.byteLength(email.slice(at + 1)) > 255 || !looksLikeEmail(email); };

/** So long it is looked for right after, in milliseconds. The copy in Sent can take a moment. */
export const LOOKS = { ms: [300, 1000, 2500] };

export async function send({ api, folders, outbox, sendAs, largest }: { api: Api; folders: Folders; outbox: Outbox; sendAs(signal: AbortSignal): Promise<Address[]>; largest: number | null }, mail: FrozenMail, signal: AbortSignal): Promise<SendResult> {
  if (mail.copy.length > Math.min(LARGEST, largest ?? LARGEST)) return tooBig(largest ?? LARGEST);
  // One that went to some people by another way in, and now goes once more to the others, still names all of them.
  const { headers } = readHeaders(Buffer.from(mail.copy.buffer, mail.copy.byteOffset, mail.copy.byteLength)), shown = ['to', 'cc'].flatMap((name) => headers.all(name).flatMap(readAddresses)), meant = new Set(mail.to.map(emailKey));
  if ([...shown, ...headers.all('bcc').flatMap(readAddresses)].some((one) => !meant.has(emailKey(one.email)))) return nothing('names-others', 'Not sent. This mail also names people who have it already, and Microsoft would send it to them again.', 'It is a draft for the others now. Send it from there.');
  try {
    await folders.known('person', signal);
    if (!(await sendAs(signal)).some((one) => same(one.email, mail.from.email))) return nothing('not-ours', `Microsoft does not know ${mail.from.email} as an address of yours.`, 'Choose another address.');
  } catch (error) { return early(error, signal, largest); }
  const never = new Set(mail.to.filter(cannotBe)), wrong = shown.find((one) => [...never].some((email) => same(email, one.email)));
  // Only somebody who is hidden can be left out without a word in the mail. An impossible address in To or Cc is for the person to correct.
  if (wrong || never.size === mail.to.length) return nothing('bad-address', `Mail can not be sent to ${wrong?.email ?? [...never][0]}.`, 'Correct the address, then send it again.');
  const people = (is: 'accepted' | 'unsure') => mail.to.map((email) => (never.has(email) ? { email, is: 'refused' as const, text: 'No mail server can take this address.' } : { email, is, text: null }));

  /** Somebody has sent it from Drafts by hand, and what became of that we have not heard. So nobody is named here. */
  const byHand = (ref: Ref | null): SendResult => ({ is: 'answered', ref, people: [] });
  let there: Put;
  try { there = await outbox.put(mail.copy, { operation: mail.operation, draft: mail.draft }, mail.to.filter((email) => !never.has(email)), signal); } catch (error) {
    if (error instanceof Went) return byHand(error.id);
    return early(error, signal, largest);
  }
  const { id } = there;
  /** Certainly nothing went. The mail in Drafts goes away again, so that nobody sends it from there. */
  const back = () => outbox.back(there, mail.operation);
  /** Its place is known all the same. As long as it is a draft nobody here takes it for a mail, and once it lies in Sent it has gone. */
  const unsure: SendResult = there.others ? { is: 'answered', ref: null, people: [], others: true } : { is: 'answered', ref: id, people: people('unsure') };
  const gone = (): SendResult => (there.others ? unsure : byHand(id));
  let said: Said;
  try { said = await api.once(`messages/${part(id)}/send`, signal); }
  catch (error) {
    if (error instanceof Broken && error.left) return unsure;
    if (await back()) return gone();
    return early(error, signal, largest);
  }
  if (said.status >= 200 && said.status < 300) { const [ref] = await Promise.all([inSent(api, folders, id, signal), outbox.tidy(mail.over ?? [])]); return there.others ? { is: 'answered', ref, people: [], others: true } : { is: 'answered', ref, people: people('accepted') }; }
  // The question had been heard, and nobody knows how far it came. People write of a 504 after which the mail went: https://learn.microsoft.com/en-us/answers/questions/2286986/sending-emails-with-the-graph-java-sdk-fails-with
  if (said.status >= 500 || said.status === 408) return unsure;
  if (await back()) return gone();
  const busy = api.busy(said);
  if (busy) throw busy;
  return refusal(said, largest);
}

/** Its place in Sent, when it is there by now. Microsoft puts it there after its yes, and that can take a while. Then it is looked for later. */
async function inSent(api: Api, folders: Folders, id: Ref, signal: AbortSignal): Promise<Ref | null> {
  for (const ms of LOOKS.ms) try {
    await pause(api.time, ms, signal);
    const now = await marks(api, id, 'person', signal);
    if (now.isDraft === false && folders.stateOf(now)?.place === 'sent') return id;
  } catch { if (signal.aborted) break; }
  return null;
}
/** Something went wrong before the question to send it had left. */
function early(error: unknown, signal: AbortSignal, largest: number | null): Nothing {
  if (signal.aborted) return nothing('stopped', 'The server stopped before this went out.', 'It goes out when the server runs again.', true);
  if (error instanceof SignedOut || error instanceof SlowDown) throw error;
  if (error instanceof No && error.status < 500 && error.status !== 408) return error.code === 'gone' ? nothing('gone', 'The mail was taken out of Drafts before it could go.', 'Send it again.') : refusal({ status: error.status, reasons: error.reasons, text: error.said, wait: null }, largest);
  // Whatever it was, it did not go: the question to send it was not asked.
  return error instanceof Trouble ? nothing(error.code, error.text, error.fix, true) : nothing('trouble', 'This could not be put together for Microsoft.', 'It is tried again by itself.', true);
}
/** A complete no. */
function refusal(said: Said, largest: number | null): Nothing {
  const has = (what: RegExp) => said.reasons.some((one) => what.test(one)), error = inWords(said);
  if (error instanceof SignedOut) throw error;
  // It does not take our sign-in, although that is new. Of the mail this says nothing.
  if (said.status === 401 && error instanceof Trouble) return nothing(error.code, error.text, error.fix, true);
  if (has(/^(ErrorSendAsDenied|ErrorSubmissionQuotaExceeded|ErrorExceededMessageLimit|ErrorMessageSubmissionBlocked|ErrorAccountSuspend.*)$/i)) {
    if (has(/^ErrorSendAsDenied$/i)) return nothing('not-ours', 'Microsoft does not let you send from this address.', 'Choose another address.');
    return nothing('limit', 'Microsoft takes no more mail from this mailbox for now.', 'Its limit of a day is reached, or it wants to know that it is you. Look into Outlook, then send it again.');
  }
  if (has(/^(ErrorInvalidRecipients|ErrorInvalidEmailAddress|ErrorInvalidSmtpAddress)$/i)) return nothing('bad-address', 'Microsoft can not send to one of these addresses.', 'Look at the addresses, then send it again.');
  if (error instanceof No && error.code === 'too-big') return tooBig(largest);
  if (error instanceof No && error.code !== 'refused') return nothing(error.code, error.text, error.fix);
  return nothing('refused', `Microsoft did not take this mail${said.text ? `: “${said.text.slice(0, 200)}”` : ''}.`, 'Look at it, then send it again.');
}

export type Wanted = { operation: string; messageId: string } | { draft: string; elsewhere?: true };
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** So many mails in Sent are looked at one by one, the newest first. When they do not reach back to the time from which it could be sent, nobody can say that it is not there. */
const LOOKED = 200;
const LOOK = `${MARKS},sentDateTime,internetMessageId`, WITH_MARKS = `singleValueExtendedProperties($filter=id eq ${quoted(OPERATION)} or id eq ${quoted(DRAFT)})`;
const bare = (id: string | undefined) => (id ?? '').replace(/[<>\s]/g, '');
/**
 * Our own mail in Sent. Three things show that it is ours: the mark that we put on it and that only Microsoft and we see, our Message-ID, and the lines in its head. Microsoft searches for the first two. When that finds nothing,
 * whatever was sent since then is looked at, and of those without a mark the head too.
 */
export async function findSent(api: Api, outbox: Outbox, what: Wanted, since: number, signal: AbortSignal): Promise<{ is: 'found'; ref: Ref } | { is: 'absent' } | { is: 'cannot-tell' }> {
  const operation = 'operation' in what ? what.operation : '', draft = 'draft' in what ? what.draft : '', elsewhere = 'draft' in what && what.elsewhere === true, id = 'messageId' in what ? bare(what.messageId) : '';
  const markOf = (mail: Mail, name: string) => mail.singleValueExtendedProperties?.find((one) => one.id.toLowerCase() === name.toLowerCase())?.value;
  const fits = (mail: Mail) => (operation !== '' && markOf(mail, OPERATION) === operation) || (id !== '' && bare(mail.internetMessageId) === id) || (draft !== '' && markOf(mail, DRAFT) === draft && !(elsewhere && markOf(mail, OPERATION)));
  const ask = async (filter: string, $top: number, $orderby?: string) => (await api.ask<{ value?: Mail[] }>({ path: 'mailFolders/sentitems/messages', query: { $select: LOOK, $expand: WITH_MARKS, $filter: filter, $orderby, $top } }, 'person', signal)).value ?? [];
  let unsaid = false;
  // One that was never told to go still lies in Drafts, and nobody may send it from there by mistake. It is taken away before we look for it, so nobody can send it in between.
  if (operation) try { await outbox.sweep(operation, false, signal, id ? `<${id}>` : undefined); } catch (error) { if (error instanceof Went) return { is: 'found', ref: error.id }; if (error instanceof SignedOut || error instanceof SlowDown || signal.aborted) throw error; }
  for (const filter of [...(operation ? [marked(OPERATION, operation)] : []), ...(draft ? [marked(DRAFT, draft)] : []), ...(id ? [`internetMessageId eq ${quoted(`<${id}>`)}`] : [])]) {
    try { const one = (await ask(filter, 20)).find((mail) => mail.isDraft !== true && fits(mail)); if (one) return { is: 'found', ref: one.id }; }
    // A search it does not want to do says nothing. What follows looks at each of them.
    catch (error) { if (!(error instanceof No) || signal.aborted || error.status >= 500) throw error; }
  }
  const from = Math.max(0, since - DAY), some = (await api.list<Mail>({ path: 'mailFolders/sentitems/messages', query: { $select: LOOK, $expand: WITH_MARKS, $filter: `receivedDateTime ge ${new Date(from).toISOString()}`, $orderby: 'receivedDateTime desc', $top: 100 } }, 'person', signal, (all) => all.length > LOOKED)).filter((mail) => mail.isDraft !== true);
  for (const mail of some.slice(0, LOOKED)) {
    if (fits(mail)) return { is: 'found', ref: mail.id };
    if (markOf(mail, OPERATION) !== undefined || markOf(mail, DRAFT) !== undefined) continue;
    try {
      const { headers } = readHeaders(Buffer.from(await headBytes(api, mail.id, 'person', signal))), its = (name: string) => headers.get(name)?.trim() ?? '';
      if ((operation && its('x-deft-mail-operation') === operation) || (id && bare(its('message-id')) === id) || (draft && its('x-deft-mail-draft') === draft && !(elsewhere && its('x-deft-mail-operation')))) return { is: 'found', ref: mail.id };
    } catch (error) { if (isGone(error)) continue; if (!(error instanceof No)) throw error; unsaid = true; }
  }
  return { is: unsaid || (some.length > LOOKED && timeOf(some[LOOKED - 1]!) >= since - HOUR) ? 'cannot-tell' : 'absent' };
}
