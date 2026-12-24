/** What does not add up about a sender, in words for a person. Silence when it is not certain. */
import type { Address } from '../../shared/types.ts';
import { domainOf, emailKey, sameEmail, siteOf } from './addresses.ts';
import type { Headers } from './headers.ts';

export type Sender = { headers: Headers; from: Address; /** Everyone the From line names. */ senders: Address[]; replyTo: Address[]; to: Address[]; cc: Address[] };
export type WarnOptions = {
  /** The names the receiving server signs its checks with, when they are known: `mx.google.com`. Without them they are found from the way the mail came. */
  receiver?: string[];
};

export function senderWarning(mail: Sender, options: WarnOptions = {}): string | null {
  const out: string[] = [];
  const email = mail.from.email, site = siteOf(domainOf(email)), list = mail.headers.get('list-id') !== null;

  const check = ownCheck(mail.headers, options.receiver ?? []);
  // Words of the sender can stand in this line too, in quotation marks: a `dmarc=pass` there says nothing against a `fail`.
  if (check && site && /(?:^|[^\w.-])dmarc\s*=\s*fail\b/i.test(check)) {
    // Lists change mail on its way, and that alone breaks this check. When the sender asks for strictness it counts all the same.
    const strict = /(?:^|[ ;(])(?:p|policy\.p|sp|action) ?[=:.]? ?(?:= ?)?(reject|quarantine|oreject)/i.test(check.replace(/\s+/g, ' '));
    if (!list || strict) out.push(`This mail says it is from ${email}, but the check of the sender failed. Someone else may have written it.`);
  }

  const senders = [...new Map(mail.senders.filter((one) => one.email.includes('@')).map((one) => [emailKey(one.email), one.email])).values()];
  if (senders.length > 1) out.push(`This mail names more than one sender: ${some(senders)}.`);

  const claimed = [...mail.from.name.matchAll(/[^\s<>()[\],;:"'“”]+@[^\s<>()[\],;:"'“”]+\.[^\s<>()[\],;:"'“”.]+/g)].map(([one]) => one).find((one) => !sameEmail(one, email) && siteOf(domainOf(one)) !== site);
  if (claimed && email.includes('@')) out.push(`The name shows ${claimed}, but the mail came from ${email}.`);

  const foreign = mail.replyTo.filter((one) => one.email.includes('@') && site && siteOf(domainOf(one.email)) !== site).map((one) => one.email);
  const post = (mail.headers.get('list-post') ?? '').toLowerCase(), known = (email: string) => [...mail.to, ...mail.cc].some((one) => sameEmail(one.email, email)) || post.includes(email.toLowerCase());
  const answers = [...new Set(out.length ? foreign : foreign.filter((email) => !known(email)))];
  if (answers.length) out.push(out.length ? `Answers go to ${some(answers)}.` : `Answers go to ${some(answers)}, not to the address it came from (${email}).`);
  return out.length ? out.join(' ') : null;
}

/** The first three, in words. */
const some = (list: string[]): string => list.length > 3 ? `${list.slice(0, 3).join(', ')} and ${list.length - 3} more` : list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;

/**
 * The checks that the receiving server itself wrote down. Any server on the way, and the sender too, can write such a line, so only the topmost one
 * counts, and only when its name is the name of the server that took the mail in.
 */
export function ownCheck(headers: Headers, receiver: string[]): string | null {
  const at = headers.list.findIndex((one) => one.name === 'authentication-results');
  if (at === -1) return null;
  const value = headers.list[at]!.value;
  const first = value.split(';', 1)[0]!.trim();
  // Microsoft writes no name: the line starts with the first result.
  const name = /^[a-z0-9-]+\s*=/i.test(first) ? '' : first.split(/[\s/]/, 1)[0]!.toLowerCase();
  if (receiver.length) return receiver.some((one) => name ? siteOf(one) === siteOf(name) : /(outlook|office365|microsoft)\.com$/i.test(one)) ? value : null;
  const received = headers.list.filter((one, i) => one.name === 'received' && i < at + 8).slice(0, 3).map((one) => /(?:^|\s)by\s+([^\s;()]+)/i.exec(one.value)?.[1]?.toLowerCase() ?? '');
  if (!name) return received.some((host) => /\.(outlook|office365|protection\.outlook)\.com$/.test(host)) ? value : null;
  return received.some((host) => host.includes('.') && siteOf(host) === siteOf(name)) ? value : null;
}
