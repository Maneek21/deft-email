/**
 * From a mail address to a provider: whose mail it is, how to sign in, which servers, and how to get an app password.
 *
 * Every fact below was looked up with a web search on 2026-12-24; the source stands beside it. The pages themselves could not be opened from
 * the machine this was written on, so "seen" means: seen in what the search returned. What could not be seen at all is marked NOT CONFIRMED.
 */
import { resolveCname, resolveMx, resolveSrv } from 'node:dns/promises';
import { request } from 'node:https';
import { isIP } from 'node:net';
import { domainToASCII } from 'node:url';
import type { z } from 'zod';
import type { Guess } from '../../shared/api.ts';
import { addressesOf, within, type Net, type Server } from './imap/net.ts';
import { Trouble } from './imap/words.ts';

export type Step = { text: string; url: string | null };
export type Known = {
  provider: string; way: z.infer<typeof Guess>['way'];
  /** Signing in with a password is possible beside the button of the provider. */
  alsoPassword: boolean;
  /** The password must be one made for this program. Spaces in it are only there to make it easy to read. */
  appPassword: boolean; steps: Step[];
  servers: { imap: Server; smtp: Server } | null;
  /** The name to sign in with, when it is not the address, and the one for the server that sends. */
  user: string | null; smtpUser: string | null;
  /** Whether the provider puts what we send into Sent by itself. `maybe`: it can, or people say that it does. */
  filesSent: 'yes' | 'no' | 'maybe';
};

const tls = (host: string, port: number): Server => ({ host, port, tls: 'tls' });
const base = { alsoPassword: false, appPassword: true, user: null, smtpUser: null, filesSent: 'no' } as const;

/**
 * Servers and ports: imap.gmail.com 993, smtp.gmail.com 465 or 587. https://support.google.com/mail/answer/7126229 (seen)
 * App passwords need 2-Step Verification: https://support.google.com/accounts/answer/185833 (seen)
 * Since January 2025 IMAP is always on for personal accounts; in Google Workspace an admin switches it on: https://support.google.com/a/answer/9003945 (seen)
 * Mail sent over smtp.gmail.com is put into Sent by Google: https://bugzilla.mozilla.org/show_bug.cgi?id=1055445 (seen, and long known to mail programs)
 * MX for Google Workspace: smtp.google.com, before 2023 aspmx.l.google.com and others: https://knowledge.workspace.google.com/admin/domains/set-up-mx-records-for-google-workspace (seen)
 * The page is not there without 2-Step Verification, nor with security keys only or Advanced Protection (the same help page, seen). Its address, myaccount.google.com/apppasswords: seen in guides of others, not at Google.
 * One guide says that Google Workspace takes no app passwords since May 2025, Google's own pages describe how to make them: NOT CONFIRMED either way. The address of the 2-Step Verification page: NOT CONFIRMED.
 */
const google = (company: boolean): Known => ({
  ...base, provider: company ? 'Google Workspace' : 'Gmail', way: 'google', alsoPassword: true, filesSent: 'yes', servers: { imap: tls('imap.gmail.com', 993), smtp: tls('smtp.gmail.com', 465) },
  steps: [
    { text: 'Switch on 2-Step Verification for your Google account, if it is not on yet.', url: 'https://myaccount.google.com/signinoptions/two-step-verification' },
    { text: 'Open “App passwords”, type a name such as Deft Email, and press Create.', url: 'https://myaccount.google.com/apppasswords' },
    { text: 'Copy the 16 letters Google shows and paste them here.', url: null },
    company
      ? { text: 'If the page is not there, or the password is not accepted, your company does not allow it. Ask the person who runs your company’s Google account to switch on IMAP and app passwords.', url: 'https://support.google.com/a/answer/9003945' }
      : { text: 'If the page is not there, your account does not allow app passwords. Use “Sign in with Google” instead.', url: 'https://support.google.com/accounts/answer/185833' },
  ],
});

/**
 * Passwords no longer work for IMAP in Exchange Online, app passwords neither: https://learn.microsoft.com/exchange/clients-and-mobile-in-exchange-online/deprecation-of-basic-authentication-exchange-online (seen)
 * MX: <domain>.mail.protection.outlook.com (same site, seen). The newer <name>.mx.microsoft: only in answers of the Microsoft community (seen).
 * The same for personal addresses (outlook.com, hotmail.com, live.com, msn.com) since 16 September 2024: https://support.microsoft.com/office/c5d65390-9676-4763-b41f-d7986499a90d (seen)
 * That their MX lies under olc.protection.outlook.com: NOT CONFIRMED.
 */
/** How the app is made that Microsoft wants to know first. */
export const MICROSOFT_GUIDE = 'https://github.com/Maneek21/deft-email/blob/main/mail/docs/microsoft.md';
const microsoft: Known = { ...base, provider: 'Microsoft', way: 'microsoft', appPassword: false, servers: null, steps: [] };

/**
 * imap.mail.me.com 993 with TLS, smtp.mail.me.com 587, the whole address as name: https://support.apple.com/en-us/102525 (seen in regional copies)
 * App-specific passwords need two-factor authentication, and end when the Apple Account password changes: https://support.apple.com/en-us/102654 (seen in part)
 * MX for own domains: mx01.mail.icloud.com and mx02.mail.icloud.com: https://support.apple.com/en-us/102374 (seen)
 * That an address on an own domain signs in with the iCloud address: https://discussions.apple.com/thread/254288371 (seen, said by users only). That Apple does not file what is sent over SMTP: NOT CONFIRMED.
 */
const icloud = (own: boolean): Known => ({
  ...base, provider: 'iCloud', way: 'password', filesSent: 'maybe', servers: { imap: tls('imap.mail.me.com', 993), smtp: { host: 'smtp.mail.me.com', port: 587, tls: 'starttls' } },
  steps: [
    { text: 'Sign in to your Apple Account. Two-factor authentication must be on.', url: 'https://account.apple.com' },
    { text: 'Open “Sign-In and Security”, then “App-Specific Passwords”, and make a new one named Deft Email.', url: 'https://support.apple.com/en-us/102654' },
    { text: 'Copy the password Apple shows and paste it here. If you change the password of your Apple Account later, make a new one.', url: null },
    ...(own ? [{ text: 'Sign in with your address that ends in icloud.com, not with this one. You can add this one for sending afterwards.', url: null }] : []),
  ],
});

/**
 * smtp.fastmail.com 465 with TLS or 587 with STARTTLS: https://www.fastmail.help/hc/en-us/articles/1500000278342 (seen). imap.fastmail.com 993: seen on other sites and in the Fastmail blog.
 * App passwords, the way to them, and that a Basic account has neither IMAP nor app passwords: https://www.fastmail.help/hc/en-us/articles/360058752854 (seen)
 * MX: in1-smtp.messagingengine.com and in2-smtp.messagingengine.com (seen).
 * Fastmail files what is sent over SMTP only when the person has switched that on: https://fastmail.com/blog/using-the-bcc-and-smtp-copy-features (seen)
 */
const fastmail: Known = {
  ...base, provider: 'Fastmail', way: 'password', filesSent: 'maybe', servers: { imap: tls('imap.fastmail.com', 993), smtp: tls('smtp.fastmail.com', 465) },
  steps: [
    { text: 'In Fastmail, open Settings, then “Privacy & Security”.', url: 'https://app.fastmail.com/settings/security' },
    { text: 'Press “Manage app passwords and access”, then “New app password”. Name it Deft Email and leave the access as it is.', url: 'https://www.fastmail.help/hc/en-us/articles/360058752854' },
    { text: 'Copy the password and paste it here. A Fastmail Basic account does not let other mail programs in.', url: null },
  ],
};

/**
 * Personal and free accounts: imap.zoho.com and smtp.zoho.com; paid ones on an own domain: imappro.zoho.com and smtppro.zoho.com. Ports 993 and 465: https://help.zoho.com/portal/en/community/topic/imap-smtp-servers (seen)
 * App passwords under Security, shown once, to be typed without spaces: https://help.zoho.com/portal/en/kb/bigin/channels/email/articles/generate-an-app-specific-password (seen)
 * MX: mx.zoho.com, and other endings for other regions: https://www.zoho.com/mail/help/adminconsole/configure-email-delivery.html (seen)
 * IMAP must be switched on under Settings, Mail Accounts, IMAP Access, and an admin can forbid it: https://www.zoho.com/mail/help/foxmail-imap-access.html (seen)
 * Some free accounts have no IMAP: https://help.zoho.com/portal/en/community/topic/no-more-imap-pop-smtp-on-free-plans-even-on-referrals-with-no-notice (seen, said by users only)
 * imap.zoho.eu and imappro.zoho.eu: only on pages of others (seen). The servers of the other regions: NOT CONFIRMED.
 * That Zoho files what is sent over SMTP: people ask how to stop it (seen).
 */
const zoho = (region: string, own: boolean): Known => ({
  ...base, provider: 'Zoho Mail', way: 'password', filesSent: 'maybe', servers: { imap: tls(`imap${own ? 'pro' : ''}.zoho.${region}`, 993), smtp: tls(`smtp${own ? 'pro' : ''}.zoho.${region}`, 465) },
  steps: [
    { text: 'In Zoho Mail, open Settings, then “Mail Accounts”, choose your address, and tick “IMAP Access”. Some free accounts have no IMAP, and then this does not work.', url: `https://mail.zoho.${region}` },
    { text: 'Open your Zoho account, then Security, then “App Passwords”. Press “Generate New Password” and name it Deft Email.', url: `https://accounts.zoho.${region}` },
    { text: 'Copy the password right away, Zoho shows it only once, and paste it here.', url: null },
  ],
});

/**
 * imap.mail.yahoo.com 993, smtp.mail.yahoo.com 465 or 587: https://help.yahoo.com/kb/SLN4075.html (seen)
 * App passwords, the names of the buttons, and that not every account may make one: https://help.yahoo.com/kb/SLN15241.html (seen)
 * That Yahoo files what is sent over SMTP: https://support.mozilla.org/questions/1274728 (seen, said by users only). The address of the security page: NOT CONFIRMED.
 */
const yahoo: Known = {
  ...base, provider: 'Yahoo', way: 'password', filesSent: 'maybe', servers: { imap: tls('imap.mail.yahoo.com', 993), smtp: tls('smtp.mail.yahoo.com', 465) },
  steps: [
    { text: 'Open the page “Account Security” of your Yahoo account.', url: 'https://login.yahoo.com/account/security' },
    { text: 'Under “External connections”, press “Create app password”, type Deft Email, and press “Generate password”.', url: 'https://help.yahoo.com/kb/SLN15241.html' },
    { text: 'Copy the password and paste it here. If the button is not there, Yahoo does not allow it for your account.', url: null },
  ],
};

/** One of Gmail's own servers for reading or sending. Each has two names. */
export const isGoogle = (host: string): boolean => /^(imap|smtp)\.(gmail|googlemail)\.com$/.test(host.trim().toLowerCase().replace(/\.$/, ''));

const REGIONS = '(com|eu|in|jp|com\\.au|com\\.cn|sa)';
function byName(domain: string): Known | null {
  if (/^(gmail|googlemail)\.com$/.test(domain)) return google(false);
  if (/^(outlook|hotmail|live|msn)\.com$/.test(domain)) return microsoft;
  if (/^(icloud|me|mac)\.com$/.test(domain)) return icloud(false);
  if (/^fastmail\.(com|fm)$/.test(domain)) return fastmail;
  const region = new RegExp(`^zoho(?:mail)?\\.${REGIONS}$`).exec(domain)?.[1];
  if (region) return zoho(region, false);
  // Yahoo Japan is another company with other servers.
  if (/^(ymail|rocketmail)\.com$/.test(domain) || (/^yahoo\.[a-z]{2,3}(\.[a-z]{2})?$/.test(domain) && domain !== 'yahoo.co.jp')) return yahoo;
  return null;
}
function byMx(hosts: string[]): Known | null {
  for (const host of hosts) {
    if (/(^|\.)(google|googlemail)\.com$/.test(host)) return google(true);
    if (/\.(protection\.outlook\.com|mx\.microsoft)$/.test(host)) return microsoft;
    if (/\.mail\.icloud\.com$/.test(host)) return icloud(true);
    if (/\.messagingengine\.com$/.test(host)) return fastmail;
    const region = new RegExp(`(?:^|\\.)zoho\\.${REGIONS}$`).exec(host)?.[1];
    if (region) return zoho(region, true);
  }
  return null;
}
/** A server's name tells whose it is, also when somebody else's file named it. */
function byServer(host: string): Known | null {
  if (isGoogle(host)) return google(true);
  if (/(^|\.)(office365|outlook)\.com$/.test(host)) return microsoft;
  return ({ 'imap.mail.me.com': icloud(true), 'imap.fastmail.com': fastmail, 'imap.mail.yahoo.com': yahoo } as Record<string, Known>)[host] ?? null;
}

/**
 * Where a person sets the automatic reply at a provider that we reach with a password only. The pages of help were seen in a web search on 2026-12-26: Google 25922, Apple mm6b1a04d1, Yahoo SLN36698, Fastmail 360060591233.
 * Zoho: under Settings, “Vacation Reply” (seen in its community), so it is the address of the mail itself.
 */
export function answersAt(host: string): { provider: string; url: string | null } {
  const one = byServer(host) ?? (/^imap(?:pro)?\.zoho\./.test(host) ? zoho(host.replace(/^imap(?:pro)?\.zoho\./, ''), false) : null);
  if (!one) return { provider: '', url: null };
  const url = { iCloud: 'https://support.apple.com/guide/icloud/mm6b1a04d1/icloud', Fastmail: 'https://www.fastmail.help/hc/en-us/articles/360060591233', Yahoo: 'https://help.yahoo.com/kb/SLN36698.html', 'Zoho Mail': `https://mail.zoho.${host.replace(/^imap(?:pro)?\.zoho\./, '')}` }[one.provider];
  return isGoogle(host) ? { provider: 'Gmail', url: 'https://support.google.com/mail/answer/25922' } : { provider: one.provider, url: url ?? null };
}

/** The ways to the outside. Tests put their own in place. */
export type Outside = {
  mx(domain: string): Promise<{ exchange: string; priority: number }[]>;
  srv(name: string): Promise<{ name: string; port: number; priority: number; weight: number }[]>;
  /** The names that this name stands for. */
  cname?(name: string): Promise<string[]>;
  /** A file over https, or null. */
  file(url: string, signal: AbortSignal): Promise<string | null>;
};
const LIMIT = 64 * 1024;
export const outside = (net: Net = {}): Outside => ({
  mx: (domain) => resolveMx(domain), srv: (name) => resolveSrv(name), cname: (name) => resolveCname(name),
  async file(address, signal) {
    let url = new URL(address);
    for (let hop = 0; hop < 4; hop++) {
      // The name comes from whoever typed an address, so it gets the same check as a mail server.
      if (url.protocol !== 'https:' || (url.port && url.port !== '443') || url.username || isIP(url.hostname.replace(/[[\]]/g, ''))) return null;
      const [to] = await addressesOf(url.hostname, { ...net, allowPrivate: [] }, signal), found = await new Promise<{ text: string } | { next: string | undefined }>((done, fail) => {
        const asked = request({ host: to, servername: url.hostname, path: url.pathname + url.search, headers: { Host: url.hostname, Accept: 'text/xml, application/xml', 'User-Agent': 'Deft Email' }, signal, agent: false, ...(net.ca ? { ca: net.ca } : {}) }, (answer) => {
          const status = answer.statusCode ?? 0;
          if (status !== 200) { answer.destroy(); done({ next: status >= 300 && status < 400 ? answer.headers.location : undefined }); return; }
          const parts: Buffer[] = [];
          let size = 0;
          answer.on('data', (part: Buffer) => { size += part.length; if (size > LIMIT) { answer.destroy(); done({ next: undefined }); } else parts.push(part); }).on('end', () => done({ text: Buffer.concat(parts).toString() })).on('error', fail);
        });
        asked.on('error', fail).end();
      });
      if ('text' in found) return found.text;
      if (!found.next) return null;
      url = new URL(found.next, url);
    }
    return null;
  },
});

const HOST = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
const plain = (text: string) => text.replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();

/** The next <tag …>…</tag> from here on. It only ever walks forward, so a file made to slow us down does not. */
function next(text: string, tag: string, from = 0): { marks: string; inside: string; end: number } | null {
  for (let at = text.indexOf(`<${tag}`, from); at >= 0; at = text.indexOf(`<${tag}`, at + 1)) {
    const begin = at + tag.length + 1;
    if (!/[\s/>]/.test(text[begin] ?? '')) continue;
    const open = text.indexOf('>', begin), close = open < 0 ? -1 : text.indexOf(`</${tag}>`, open);
    return close < 0 ? null : { marks: text.slice(begin, open), inside: text.slice(open + 1, close), end: close };
  }
  return null;
}
/** One value. Nothing we look for is longer than this. */
const valueOf = (text: string, tag: string) => { const { inside = '' } = next(text, tag) ?? {}; return inside.length > 1000 ? '' : plain(inside); };
function withoutComments(text: string): string {
  let out = '';
  for (let at = 0; ;) {
    const from = text.indexOf('<!--', at), to = from < 0 ? -1 : text.indexOf('-->', from + 4);
    out += text.slice(at, from < 0 ? undefined : from);
    if (to < 0) return out;
    at = to + 3;
  }
}

/** Reads the small file that mail programs use to set themselves up (https://wiki.mozilla.org/Thunderbird:Autoconfiguration:ConfigFileFormat). Servers without TLS are passed over. */
export function readConfig(xml: string, email: string): { imap: Server; smtp: Server; user: string | null; smtpUser: string | null; name: string | null } | null {
  if (xml.length > LIMIT) return null;
  const text = withoutComments(xml), [local, domain] = [email.slice(0, email.lastIndexOf('@')), email.slice(email.lastIndexOf('@') + 1)];
  const all = (tag: string) => { const out: { marks: string; inside: string }[] = []; for (let one = next(text, tag); one; one = next(text, tag, one.end)) out.push(one); return out; };
  const read = (tag: 'incomingServer' | 'outgoingServer', type: string) => all(tag).filter(({ marks }) => new RegExp(`\\btype\\s*=\\s*["']${type}["']`, 'i').test(marks)).flatMap(({ inside }) => {
    const value = (name: string) => valueOf(inside, name).replace(/%EMAILADDRESS%/g, email).replace(/%EMAILLOCALPART%/g, local!).replace(/%EMAILDOMAIN%/g, domain!);
    const host = value('hostname').toLowerCase(), port = Number(value('port')), way = value('socketType').toUpperCase();
    if (!HOST.test(host) || !Number.isInteger(port) || port < 1 || port > 65535 || (way !== 'SSL' && way !== 'STARTTLS')) return [];
    return [{ server: { host, port, tls: way === 'SSL' ? 'tls' : 'starttls' } as Server, user: value('username') }];
  }).sort((a, b) => Number(b.server.tls === 'tls') - Number(a.server.tls === 'tls'));
  const [imap] = read('incomingServer', 'imap'), [smtp] = read('outgoingServer', 'smtp');
  if (!imap || !smtp) return null;
  const name = valueOf(text, 'displayName'), other = (user: string) => (user && user !== email && !user.includes('%') ? user : null);
  return { imap: imap.server, smtp: smtp.server, user: other(imap.user), smtpUser: other(smtp.user), name: name && name.length <= 60 && !name.includes('%') ? name : null };
}

/** RFC 6186, and RFC 8314 for `_submissions` (its text could not be opened: NOT CONFIRMED). A dot as the target means: not offered here. */
async function bySrv(domain: string, out: Outside): Promise<{ imap: Server; smtp: Server } | null> {
  const ask = async (name: string, way: Server['tls']): Promise<Server | null> => {
    const all = (await out.srv(`${name}._tcp.${domain}`).catch(() => [])).sort((a, b) => a.priority - b.priority || b.weight - a.weight), host = all[0]?.name.toLowerCase().replace(/\.$/, '') ?? '';
    return HOST.test(host) ? { host, port: all[0]!.port, tls: way } : null;
  };
  const [imaps, imap, submissions, submission] = await Promise.all([ask('_imaps', 'tls'), ask('_imap', 'starttls'), ask('_submissions', 'tls'), ask('_submission', 'starttls')]);
  const read = imaps ?? imap, write = submissions ?? submission;
  return read && write ? { imap: read, smtp: write } : null;
}

const found = (it: { imap: Server; smtp: Server; user?: string | null; smtpUser?: string | null; name?: string | null }, domain: string): Known => byServer(it.imap.host) ?? {
  ...base, provider: it.name ?? domain, way: 'password', appPassword: false, user: it.user ?? null, smtpUser: it.smtpUser ?? null, servers: { imap: it.imap, smtp: it.smtp }, filesSent: 'maybe',
  steps: [{ text: 'Use the password of your mailbox. If your mail provider has app passwords, make one and use that.', url: null }],
};

/** Finds out about an address. It always has an answer: when nothing is known the person types the servers. */
export async function guess(email: string, out: Outside = outside(), signal: AbortSignal = AbortSignal.timeout(15_000)): Promise<Known> {
  const at = email.trim().lastIndexOf('@'), domain = at > 0 ? domainToASCII(email.trim().slice(at + 1).toLowerCase()) : '';
  if (!HOST.test(domain)) throw new Trouble('bad-address', 'This is not a mail address.', 'Write it like ana@studio.example.');
  const address = `${email.trim().slice(0, at)}@${domain}`, sure = byName(domain);
  if (sure) return sure;
  const quiet = <T>(work: Promise<T>): Promise<T | null> => within(6000, work, signal).catch(() => null);

  const mx = ((await quiet(out.mx(domain))) ?? []).sort((a, b) => a.priority - b.priority).map((one) => one.exchange.toLowerCase().replace(/\.$/, ''));
  const hosted = byMx(mx);
  if (hosted) return hosted;
  // What the domain says about itself, then the public list that Thunderbird keeps, also for the company behind the MX. Only the domain is told, never the address.
  const behind = mx[0]?.split('.').slice(-2).join('.');
  const files = [`https://autoconfig.${domain}/mail/config-v1.1.xml`, `https://${domain}/.well-known/autoconfig/mail/config-v1.1.xml`, `https://autoconfig.thunderbird.net/v1.1/${domain}`,
    ...(behind && behind !== domain && HOST.test(behind) ? [`https://autoconfig.thunderbird.net/v1.1/${behind}`] : [])];
  const [srv, names, ...texts] = await Promise.all([bySrv(domain, out), quiet(out.cname?.(`autodiscover.${domain}`) ?? Promise.resolve([])), ...files.map((url) => quiet(out.file(url, signal)))]);
  for (const text of texts) { const it = text && readConfig(text, address); if (it) return found(it, domain); }
  // Nobody signs what DNS says. So it is believed only about servers of the domain itself, and about those we know: then we use our own names. Others are shown to the person first.
  const own = ({ host }: Server) => host === domain || host.endsWith(`.${domain}`);
  if (srv && ((own(srv.imap) && own(srv.smtp)) || byServer(srv.imap.host))) return found(srv, domain);
  // A company can let its mail go through a filter first. Outlook finds the mailbox by this name, which Microsoft asks every company for: https://learn.microsoft.com/en-us/microsoft-365/domains/create-dns-records-at-any-dns-hosting-provider
  // It comes last: the name can be left over from before, when the mail lies elsewhere by now.
  if (names?.some((name) => name.toLowerCase().replace(/\.$/, '') === 'autodiscover.outlook.com')) return microsoft;
  return {
    ...base, provider: domain, way: 'servers', appPassword: false, servers: srv, filesSent: 'maybe',
    steps: [{ text: srv ? 'We found these servers, but cannot be sure that they belong to your mail provider. Compare them with what it says, and correct them here.' : 'We do not know this mail provider. Ask it for the names of its IMAP and SMTP servers and type them here.', url: null }],
  };
}

/** What the page shows. */
export const forPage = ({ provider, way, alsoPassword, steps, servers }: Known): z.infer<typeof Guess> => ({ provider, way, alsoPassword, steps, servers });
