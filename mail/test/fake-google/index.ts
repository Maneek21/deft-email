/**
 * A small Google for tests: the sign-in with PKCE, renewals, and the Gmail API over real HTTP on this machine. Names, answers and refusals follow Google's own pages and its description of the API
 * (https://gmail.googleapis.com/$discovery/rest?version=v1); what each thing costs stands at https://developers.google.com/workspace/gmail/api/reference/quota.
 * `GoogleMailbox` is the world outside, with the same words as the made-up mailbox in server/providers/fake: it delivers mail and changes it from another program. `behaviour` lets Google misbehave.
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Place } from '../../shared/types.ts';
import { mime, type FakeMail } from '../../server/providers/fake/index.ts';
import type { Change } from '../../server/providers/provider.ts';

export const CLIENT = { id: 'made-up-client.apps.googleusercontent.example', secret: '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' };
export const MODIFY = 'https://www.googleapis.com/auth/gmail.modify', EMAIL = 'https://www.googleapis.com/auth/userinfo.email', SETTINGS = 'https://www.googleapis.com/auth/gmail.settings.basic';
const MINUTE = 60_000;

/** What each call costs, and how much one person may use in a minute. */
const COST: Record<string, number> = {
  profile: 1, 'history.list': 2, 'messages.list': 5, 'messages.get': 20, 'messages.modify': 5, 'messages.batchModify': 50, 'messages.trash': 20, 'messages.untrash': 5, 'messages.send': 100,
  'drafts.list': 5, 'drafts.get': 20, 'drafts.create': 10, 'drafts.update': 15, 'drafts.delete': 10, 'labels.list': 1, 'labels.get': 1, 'labels.create': 5, 'labels.patch': 5, 'labels.delete': 5, 'sendAs.list': 1, 'vacation.get': 1, 'vacation.update': 5,
};
export const LIMIT = 6000;

type Kept = { id: string; threadId: string; labels: Set<string>; raw: Uint8Array; at: number; history: number };
type Record_ = { id: number; what: 'messagesAdded' | 'messagesDeleted' | 'labelsAdded' | 'labelsRemoved'; message: string; threadId: string; labels: string[] };
type Label = { id: string; name: string; type: 'user'; color?: { backgroundColor: string; textColor: string } };
export type SendAs = { sendAsEmail: string; displayName: string; isPrimary?: boolean; isDefault?: boolean; verificationStatus?: 'accepted' | 'pending' };

const head = (raw: Uint8Array) => { const text = Buffer.from(raw).toString('latin1'), end = text.search(/\r?\n\r?\n/); return end < 0 ? text : text.slice(0, end); };
const unfold = (text: string) => text.replace(/\r?\n[ \t]+/g, ' ');
const header = (raw: Uint8Array, name: string) => new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(unfold(head(raw)))?.[1]?.trim() ?? null;
const utf8 = (text: string) => Buffer.from(text, 'latin1').toString('utf8');
const addresses = (line: string | null) => (line ? utf8(line).split(',').map((one) => (/<([^>]*)>\s*$/.exec(one)?.[1] ?? one).trim()).filter(Boolean) : []);
const without = (raw: Uint8Array, name: string) => { const at = head(raw).length, first = Buffer.from(raw).toString('latin1', 0, at + 2).replace(new RegExp(`^${name}:.*\\r?\\n(?:[ \\t].*\\r?\\n)*`, 'gim'), ''); return Buffer.concat([Buffer.from(first, 'latin1'), Buffer.from(raw).subarray(at + 2)]); };
const bare = (id: string | null) => id?.replace(/[<>\s]/g, '') ?? null;
const placeOf = (labels: ReadonlySet<string>): Exclude<Place, 'snoozed'> => labels.has('TRASH') ? 'bin' : labels.has('SPAM') ? 'spam' : labels.has('INBOX') ? 'inbox' : labels.has('SENT') ? 'sent' : 'archive';
const SYSTEM = ['INBOX', 'SENT', 'DRAFT', 'SPAM', 'TRASH', 'UNREAD', 'STARRED', 'IMPORTANT', 'CHAT', 'CATEGORY_PERSONAL', 'CATEGORY_SOCIAL', 'CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS'];
const words = (raw: Uint8Array): string => { const text = Buffer.from(raw).toString('utf8'); return `${text}\n${[...text.matchAll(/\r\n\r\n([A-Za-z0-9+/=\r\n]+)(?:--|$)/g)].map((one) => Buffer.from(one[1]!, 'base64').toString('utf8')).join('\n')}`.toLowerCase(); };
/** An address that a mail server can take. RFC 5321, 4.5.3.1. */
const can = (email: string) => { const at = email.lastIndexOf('@'), name = email.slice(0, at), host = email.slice(at + 1); return at > 0 && Buffer.byteLength(name) <= 64 && /^[^\s@<>()[\],;:"]+$/.test(name) && /^([\p{L}\p{N}]([\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+[\p{L}\p{N}-]{2,63}$/u.test(host); };

/** A no as Google writes it. */
class No extends Error {
  readonly status: number; readonly reason: string; readonly said: string;
  constructor(status: number, reason: string, said: string) { super(said); this.status = status; this.reason = reason; this.said = said; }
}
const missing = () => new No(404, 'notFound', 'Requested entity was not found.');

export class GoogleMailbox {
  readonly email: string; readonly name: string; /** Google's own number of the account. It stays when the address changes. */ sub = String(1000 + Math.floor(Math.random() * 1e12));
  readonly sendAs: SendAs[]; readonly labels: Label[] = [];
  /** Every mail that truly left, with the people it reached. */
  readonly went: { operation: string | null; draft: string | null; messageId: string | null; to: string[]; wire: Uint8Array }[] = [];
  readonly drafts = new Map<string, string>();
  /** The vacation responder, as Google gives it back: what is not set is left out. */
  vacation: { enableAutoReply?: boolean; responseSubject?: string; responseBodyPlainText?: string; responseBodyHtml?: string; restrictToContacts?: boolean; restrictToDomain?: boolean; startTime?: string; endTime?: string } = {};
  /** What was called, and how much it cost. */
  readonly calls: { name: string; at: number; units: number }[] = [];
  #mails = new Map<string, Kept>(); #log: Record_[] = [];
  #next = 0; #history = 5000; #oldest = 5000;
  constructor(email: string, name = '') { this.email = email; this.name = name; this.sendAs = [{ sendAsEmail: email, displayName: name, isPrimary: true, isDefault: true }]; }

  // ── The world outside ─────────────────────────────────────────
  deliver(mail: FakeMail & { id?: string; threadId?: string; draft?: boolean } = {}): string {
    const at = mail.at ?? Date.now(), place = mail.place ?? 'inbox', me = { name: this.name, email: this.email }, other = { name: 'Ines Duarte', email: 'ines@northwind.example' };
    const raw = mail.raw ?? mime({ ...mail, at, from: mail.from ?? (place === 'sent' ? me : other), to: mail.to ?? [place === 'sent' ? other : me] });
    const labels = [...(place === 'inbox' ? ['INBOX', 'CATEGORY_PERSONAL'] : place === 'sent' ? ['SENT'] : place === 'spam' ? ['SPAM'] : place === 'bin' ? ['TRASH'] : []), ...(mail.unread ?? place !== 'sent' ? ['UNREAD'] : []), ...(mail.starred ? ['STARRED'] : []), ...(mail.labels ?? [])];
    return this.#add(raw, mail.draft ? ['DRAFT'] : labels, at, mail.threadId, mail.id);
  }
  /** A second, exactly equal copy of a mail. */
  copy(id: string): string { const one = this.#must(id); return this.#add(one.raw, [...one.labels], one.at, one.threadId); }
  /** The person did something in another mail program. */
  elsewhere(id: string, { place, unread, starred, addLabels = [], removeLabels = [] }: Change): string {
    const add = [...addLabels, ...(place === 'inbox' ? ['INBOX'] : place === 'spam' ? ['SPAM'] : place === 'bin' ? ['TRASH'] : []), ...(unread ? ['UNREAD'] : []), ...(starred ? ['STARRED'] : [])];
    this.#label(this.#must(id), add, [...removeLabels, ...(place ? ['INBOX', 'SPAM', 'TRASH'].filter((one) => !add.includes(one)) : []), ...(unread === false ? ['UNREAD'] : []), ...(starred === false ? ['STARRED'] : [])]);
    return id;
  }
  removeElsewhere(id: string): void { const one = this.#must(id); this.#mails.delete(id); for (const [draft, message] of this.drafts) if (message === id) this.drafts.delete(draft); this.#note('messagesDeleted', one, []); }
  /** The person goes on with a draft in Gmail. Its message is a new one, the draft stays the same. Gmail may leave out what it does not know. */
  editDraft(draft: string, change: (text: string) => string): void { const old = this.#must(this.drafts.get(draft)!); this.#replace(draft, new TextEncoder().encode(change(Buffer.from(old.raw).toString('utf8')))); }
  /** It forgets what has changed: every earlier point is too old. */
  loseState(): void { this.#log = []; this.#history += 10; this.#oldest = this.#history; }
  mails(place?: Place): { ref: string; place: Exclude<Place, 'snoozed'>; labels: string[]; unread: boolean; starred: boolean; at: number; raw: Uint8Array; threadRef: string; messageId: string | null; all: string[] }[] {
    return this.newest().filter((one) => !one.labels.has('DRAFT') && (!place || placeOf(one.labels) === place)).map((one) => ({ ref: one.id, place: placeOf(one.labels), labels: [...one.labels].filter((label) => !SYSTEM.includes(label)).sort(), unread: one.labels.has('UNREAD'), starred: one.labels.has('STARRED'), at: one.at, raw: one.raw, threadRef: one.threadId, messageId: bare(header(one.raw, 'Message-ID')), all: [...one.labels] }));
  }
  makeLabel(name: string, color?: Label['color']): string { const id = `Label_${this.labels.length + 1}${randomBytes(2).toString('hex')}`; this.labels.push({ id, name, type: 'user', ...(color ? { color } : {}) }); return id; }
  units(since = 0): number { return this.calls.reduce((sum, one) => sum + (one.at >= since ? one.units : 0), 0); }

  // ── For the API ───────────────────────────────────────────────
  newest(): Kept[] { return [...this.#mails.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1)); }
  get history(): number { return this.#history; }
  get oldest(): number { return this.#oldest; }
  get log(): readonly Record_[] { return this.#log; }
  find(id: string): Kept | undefined { return this.#mails.get(id); }
  thread(id: string): boolean { return [...this.#mails.values()].some((one) => one.threadId === id); }
  relabel(one: Kept, add: string[], remove: string[]): void { this.#label(one, add, remove); }
  /** What comes over the API begins a conversation of its own when it names none, whatever its head says. */
  put(raw: Uint8Array, labels: string[], at: number, threadId: string | null): Kept { return this.#must(this.#add(raw, labels, at, threadId)); }
  newDraft(raw: Uint8Array, at: number, threadId?: string | null): string { const id = `r-${BigInt(`0x${randomBytes(7).toString('hex')}`)}`; this.drafts.set(id, this.#add(raw, ['DRAFT'], at, threadId)); return id; }
  putDraft(draft: string, raw: Uint8Array, threadId?: string): void { this.#replace(draft, raw, threadId); }
  dropLabel(id: string): void { this.labels.splice(0, Infinity, ...this.labels.filter((one) => one.id !== id)); for (const one of this.#mails.values()) if (one.labels.has(id)) this.#label(one, [], [id]); }

  // ── Inside ────────────────────────────────────────────────────
  #must(id: string): Kept { const one = this.#mails.get(id); if (!one) throw missing(); return one; }
  #add(raw: Uint8Array, labels: string[], at: number, threadId?: string | null, given?: string): string {
    const id = given ?? (0x19b0000000000000n + BigInt(++this.#next) * 0x1001n).toString(16);
    const named = [...`${header(raw, 'References') ?? ''} ${header(raw, 'In-Reply-To') ?? ''}`.matchAll(/<([^>]+)>/g)].map((one) => one[1]!), answered = named.length ? [...this.#mails.values()].find((one) => named.includes(bare(header(one.raw, 'Message-ID')) ?? '')) : undefined;
    const kept: Kept = { id, threadId: threadId === null ? id : threadId ?? answered?.threadId ?? id, labels: new Set(labels), raw, at: Math.floor(at), history: 0 };
    this.#mails.set(id, kept);
    this.#note('messagesAdded', kept, []);
    return id;
  }
  #replace(draft: string, raw: Uint8Array, threadId?: string): void { const old = this.#must(this.drafts.get(draft)!); this.#mails.delete(old.id); this.#note('messagesDeleted', old, []); this.drafts.set(draft, this.#add(raw, ['DRAFT'], Date.now(), threadId ?? old.threadId)); }
  #label(one: Kept, add: string[], remove: string[]): void {
    const fresh = add.filter((label) => !one.labels.has(label)), gone = remove.filter((label) => one.labels.has(label));
    for (const label of fresh) one.labels.add(label);
    for (const label of gone) one.labels.delete(label);
    if (fresh.length) this.#note('labelsAdded', one, fresh);
    if (gone.length) this.#note('labelsRemoved', one, gone);
  }
  /** The numbers have gaps. */
  #note(what: Record_['what'], one: Kept, labels: string[]): void { one.history = this.#history += 1 + (this.#history % 3); this.#log.push({ id: one.history, what, message: one.id, threadId: one.threadId, labels }); }
}

type Grant = { box: GoogleMailbox; scopes: string[]; refresh: string; /** The one it took the place of, until it is used for the first time. */ before?: string | undefined; over: 'invalid_grant' | null };
type Asked = { method: string; path: string; query: URLSearchParams; type: string; body: Buffer; box: GoogleMailbox; scopes?: string[] };
export type FakeGoogle = Awaited<ReturnType<typeof startFakeGoogle>>;

export async function startFakeGoogle(options: { now?: () => number; back?: string } = {}) {
  const now = options.now ?? Date.now, back = options.back ?? 'http://localhost:8790/signed-in';
  const boxes = new Map<string, GoogleMailbox>(), grants: Grant[] = [], access = new Map<string, { grant: Grant; until: number }>();
  const codes = new Map<string, { box: GoogleMailbox; scopes: string[]; challenge: string; offline: boolean; asked: boolean; until: number }>();
  /** Everything secret it ever gave out or knows, for the search through logs and answers. */
  const secrets = new Set<string>([CLIENT.secret]), secret = (kind: string) => { const one = `${kind}${randomBytes(24).toString('base64url')}`; secrets.add(one); return one; };
  /** Every request that came in: the way, the address and what the sign-in was asked for. */
  const heard: { method: string; path: string; form?: URLSearchParams }[] = [];
  let running = 0;
  const behaviour = {
    slowMs: 0,
    /** The next calls to the API break: `before` nothing was done, `after` it was done and no answer comes, `middle` the answer breaks off in the middle. `on`: only this call. */
    cut: [] as { how: 'before' | 'after' | 'middle'; on?: RegExp }[],
    /** The next calls get this no. */
    say: [] as { status: number; reason?: string; message?: string; headers?: Record<string, string>; on?: RegExp }[],
    /** The next renewals get this answer, or none. */
    renew: [] as ({ status: number; error: string; subtype?: string } | 'cut')[],
    /** A renewal gives a new refresh token. The old one is worth nothing any more once the new one was used: before that the answer may have been lost. */
    turnsTokens: false,
    /** No refresh token comes with the sign-in. */
    noRefresh: false,
    /** How long a renewal takes, and giving a permission back. */
    slowRenewMs: 0, slowRevokeMs: 0,
    /** The mail goes out, the answer never comes. */
    loseSendAnswer: false,
    /** The mail goes out, and what comes back is a yes without an id, an answer that never ends, or a 408. */
    oddSendAnswer: null as 'no-id' | 'too-long' | 408 | null,
    /** Google writes a Message-ID of its own into what is sent. */
    ownMessageIds: false,
    /** The labels stand beside a message in the history, as they often do. */
    labelsInHistory: false,
    /** Mails whose text can not be given (`raw`), or of which only the labels can be said (`all`). */
    sick: new Map<string, 'raw' | 'all' | 'always'>(),
    /** Every question about a mail gets a 5xx: `true` for as long as it stands here, or only what this says yes to. The history, the lists and the labels are answered as always. */
    mailsAway: false as boolean | ((id: string) => boolean),
    /** Runs before a call is answered: so somebody can change the mailbox between two pages of a list. */
    meanwhile: null as ((name: string, query: URLSearchParams) => void) | null,
    /** Whether it counts what is used, and refuses more. */
    counts: true,
    /** So many requests of one person may run at once. */
    atOnce: 20,
    /** The company of the person does not let this app in. */
    companySaysNo: false,
  };
  /** The most that ran at the same time, and the largest use in one minute. */
  const most = { atOnce: 0, units: 0, refused: 0 };

  // ── The sign-in ───────────────────────────────────────────────
  const authorize = (query: URLSearchParams): { to: string } | { error: string } => {
    if (query.get('client_id') !== CLIENT.id) return { error: 'invalid_client' };
    if (query.get('redirect_uri') !== back) return { error: 'redirect_uri_mismatch' };
    if (query.get('response_type') !== 'code' || !query.get('state') || query.get('code_challenge_method') !== 'S256' || !query.get('code_challenge')) return { error: 'invalid_request' };
    const to = new URL(back), box = boxes.get(query.get('as') ?? ''), taken = query.getAll('without');
    to.searchParams.set('state', query.get('state')!);
    if (!box || query.get('deny')) { to.searchParams.set('error', 'access_denied'); return { to: to.href }; }
    const scopes = query.get('scope')!.split(' ').map((one) => (one === 'email' ? EMAIL : one)).filter((one) => !taken.includes(one)), code = secret('4/0A');
    codes.set(code, { box, scopes, challenge: query.get('code_challenge')!, offline: query.get('access_type') === 'offline', asked: query.get('prompt') === 'consent', until: now() + 10 * MINUTE });
    to.searchParams.set('code', code); to.searchParams.set('scope', scopes.join(' '));
    return { to: to.href };
  };
  const token = (form: URLSearchParams): object => {
    const no = (status: number, error: string, more: object = {}) => Object.assign(new No(status, error, error), { more });
    if (form.get('client_id') !== CLIENT.id || form.get('client_secret') !== CLIENT.secret) throw no(401, 'invalid_client');
    const give = (grant: Grant, more: object) => { const one = secret('ya29.'); access.set(one, { grant, until: now() + 3599_000 }); return { access_token: one, expires_in: 3599, scope: grant.scopes.join(' '), token_type: 'Bearer', ...more }; };
    if (form.get('grant_type') === 'authorization_code') {
      const code = codes.get(form.get('code') ?? '');
      codes.delete(form.get('code') ?? '');
      if (!code || code.until < now() || form.get('redirect_uri') !== back || createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== code.challenge) throw no(400, 'invalid_grant');
      const known = grants.some((one) => one.box === code.box && !one.over), grant: Grant = { box: code.box, scopes: code.scopes, refresh: secret('1//0'), over: null };
      grants.push(grant);
      const claims = { iss: 'https://accounts.google.com', aud: CLIENT.id, sub: code.box.sub, ...(code.scopes.includes(EMAIL) ? { email: code.box.email, email_verified: true } : {}), exp: Math.floor(now() / 1000) + 3600 };
      return give(grant, { ...(code.offline && (code.asked || !known) && !behaviour.noRefresh ? { refresh_token: grant.refresh } : {}), id_token: `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${secret('sig')}` });
    }
    const said = behaviour.renew.shift();
    if (said === 'cut') throw 'cut';
    if (said) throw no(said.status, said.error, said.subtype ? { error_subtype: said.subtype } : {});
    const given = form.get('refresh_token'), grant = grants.find((one) => one.refresh === given || (given && one.before === given));
    if (!grant || grant.over) throw no(400, 'invalid_grant');
    if (!behaviour.turnsTokens) return give(grant, {});
    if (grant.refresh === given) { grant.before = given; grant.refresh = secret('1//0'); }
    return give(grant, { refresh_token: grant.refresh });
  };
  /** The permission of this person ends, for every sign-in they made with this app. */
  const end = (box: GoogleMailbox) => { for (const one of grants) if (one.box === box) one.over = 'invalid_grant'; for (const [key, one] of access) if (one.grant.box === box) access.delete(key); };

  // ── The API ───────────────────────────────────────────────────
  const minimal = (one: Kept) => ({ id: one.id, threadId: one.threadId, labelIds: [...one.labels], snippet: '', historyId: String(one.history), internalDate: String(one.at), sizeEstimate: one.raw.length });
  const shown = (one: Kept, format: string, only: string[] = []) => {
    const sick = behaviour.sick.get(one.id), away = typeof behaviour.mailsAway === 'function' ? behaviour.mailsAway(one.id) : behaviour.mailsAway;
    if (away || sick === 'always' || (sick && format !== 'minimal' && (sick === 'all' || format !== 'metadata'))) throw new No(500, 'backendError', 'Internal error encountered.');
    if (format === 'minimal') return minimal(one);
    if (format === 'raw') return { ...minimal(one), raw: Buffer.from(one.raw).toString('base64url') };
    const headers = unfold(head(one.raw)).split(/\r?\n/).map((line) => { const at = line.indexOf(':'); return { name: line.slice(0, at), value: utf8(line.slice(at + 1).trim()) }; });
    return { ...minimal(one), payload: { mimeType: 'text/plain', headers: only.length ? headers.filter((line) => only.some((name) => name.toLowerCase() === line.name.toLowerCase())) : headers } };
  };
  /** Gmail's search, as far as the tests need it. Every word must fit. */
  const fits = (one: Kept, box: GoogleMailbox, q: string): boolean => [...q.matchAll(/(-)?(?:([a-z_0-9]+):)?(?:"([^"]*)"|(\S+))/gi)].every(([, minus, key = '', quoted, plain = '']) => {
    const value = (quoted ?? plain).toLowerCase(), field = (name: string) => utf8(header(one.raw, name) ?? '').toLowerCase(), label = box.labels.find((it) => it.name.toLowerCase().replace(/[ /]/g, '-') === value.replace(/[ /]/g, '-'));
    const is = key === '' ? words(one.raw).includes(value) : key === 'rfc822msgid' ? bare(header(one.raw, 'Message-ID'))?.toLowerCase() === bare(value) : key === 'before' ? one.at < Number(value) * 1000 : key === 'after' ? one.at >= Number(value) * 1000
      : key === 'from' || key === 'to' || key === 'cc' || key === 'subject' ? field(key).includes(value === 'me' ? box.email : value) : key === 'has' ? value === 'attachment' && /content-disposition:\s*attachment/i.test(Buffer.from(one.raw).toString('latin1'))
        : key === 'is' ? (value === 'unread' ? one.labels.has('UNREAD') : value === 'read' ? !one.labels.has('UNREAD') : value === 'starred' && one.labels.has('STARRED'))
          : key === 'in' ? value === 'anywhere' || (value === 'draft' || value === 'drafts' ? one.labels.has('DRAFT') : value === 'trash' ? one.labels.has('TRASH') : placeOf(one.labels) === value) : key === 'label' ? label !== undefined && one.labels.has(label.id) : (() => { throw new Error(`the made-up Gmail does not know ${key}:`); })();
    return is !== Boolean(minus);
  });
  const slice = <T>(all: T[], query: URLSearchParams): { some: T[]; more: { nextPageToken?: string } } => { const from = Number(query.get('pageToken') ?? 0), size = Math.min(500, Number(query.get('maxResults') ?? 100)); return { some: all.slice(from, from + size), more: from + size < all.length ? { nextPageToken: String(from + size) } : {} }; };
  const bytesIn = ({ path, type, body }: Asked): { raw: Buffer | null; message: { threadId?: string } } => {
    if (!path.startsWith('/upload/')) { const given = JSON.parse(body.toString()) as { raw?: string; threadId?: string; message?: { raw?: string; threadId?: string } }, message = given.message ?? given; return { raw: message.raw === undefined ? null : Buffer.from(message.raw, 'base64url'), message }; }
    const mark = /boundary="?([^";]+)"?/.exec(type)![1]!, text = body.toString('latin1'), [, first, second] = text.split(`--${mark}`), inside = (part: string) => part.slice(part.indexOf('\r\n\r\n') + 4, -2);
    const given = JSON.parse(inside(first!)) as { threadId?: string; message?: { threadId?: string } };
    if (!/content-type:\s*message\/rfc822/i.test(second!)) throw new No(400, 'badContent', 'Media type is not supported.');
    return { raw: Buffer.from(inside(second!), 'latin1'), message: given.message ?? given };
  };
  const send = (box: GoogleMailbox, raw: Buffer, threadId: string | undefined): Kept => {
    if (raw.length > 36_700_160) throw new No(413, 'uploadTooLarge', 'Request Entity Too Large');
    const to: string[] = [];
    for (const name of ['To', 'Cc', 'Bcc']) for (const one of addresses(header(raw, name))) { if (!can(one)) throw new No(400, 'invalidArgument', `Invalid ${name} header`); if (!to.includes(one)) to.push(one); }
    if (!to.length) throw new No(400, 'invalidArgument', 'Recipient address required');
    if (threadId && !box.thread(threadId)) throw missing();
    let copy: Uint8Array = raw;
    if (behaviour.ownMessageIds) copy = Buffer.concat([Buffer.from(`Message-ID: <CA+${randomBytes(12).toString('hex')}@mail.gmail.example>\r\nX-Google-Original-Message-ID: ${header(raw, 'Message-ID')}\r\n`), without(raw, 'Message-ID')]);
    box.went.push({ operation: header(raw, 'X-Deft-Mail-Operation'), draft: header(raw, 'X-Deft-Mail-Draft'), messageId: bare(header(copy, 'Message-ID')), to, wire: without(copy, 'Bcc') });
    return box.put(copy, ['SENT'], now(), threadId ?? null);
  };
  const label = (box: GoogleMailbox, id: string) => { const one = box.labels.find((it) => it.id === id); if (!one) { if (SYSTEM.includes(id)) throw new No(400, 'invalidArgument', 'Invalid delete request'); throw missing(); } return one; };
  const named = (box: GoogleMailbox, name: string, not?: string) => {
    if (SYSTEM.includes(name.toUpperCase())) throw new No(400, 'invalidArgument', 'Invalid label name');
    if (box.labels.some((one) => one.id !== not && one.name.toLowerCase() === name.toLowerCase())) throw new No(409, 'aborted', 'Label name exists or conflicts');
  };
  const known = (box: GoogleMailbox, ids: string[]) => { for (const id of ids) if (!SYSTEM.includes(id) && !box.labels.some((one) => one.id === id)) throw new No(400, 'invalidArgument', `Invalid label: ${id}`); };
  const modify = (box: GoogleMailbox, one: Kept, { addLabelIds: add = [], removeLabelIds: remove = [] }: { addLabelIds?: string[]; removeLabelIds?: string[] }) => {
    known(box, [...add, ...remove]);
    if ([...add, ...remove].some((id) => id === 'SENT' || id === 'DRAFT')) throw new No(400, 'invalidArgument', 'Invalid label: SENT');
    if (one.labels.has('DRAFT')) throw new No(400, 'invalidArgument', 'Labels cannot be applied to drafts');
    box.relabel(one, add, remove);
  };

  /** The name of a call, and what it does. Nothing is done before its cost was looked at. */
  const route = (asked: Asked): { name: string; units?: number; run(): object | null } => {
    const { method, query, box } = asked, json = () => JSON.parse(asked.body.toString() || '{}') as Record<string, never>, parts = asked.path.replace(/^\/upload/, '').replace('/gmail/v1/users/me/', '').split('/').map(decodeURIComponent), [what, id, deed] = parts;
    const mail = () => { const one = box.find(id!); if (!one) throw missing(); return one; }, on = `${method} ${what}${id === undefined ? '' : id === 'send' || id === 'batchModify' ? `/${id}` : '/:id'}${deed ? `/${deed}` : ''}`;
    const draft = () => { const message = box.drafts.get(id!); if (!message) throw missing(); return { id: id!, message: box.find(message)! }; }, format = query.get('format') ?? 'full', three = { units: format === 'raw' || format === 'full' ? 60 : 20 };
    switch (on) {
      case 'GET profile': return { name: 'profile', run: () => ({ emailAddress: box.email, messagesTotal: box.newest().length, threadsTotal: new Set(box.newest().map((one) => one.threadId)).size, historyId: String(box.history) }) };
      case 'GET messages': return { name: 'messages.list', run: () => {
        const labels = query.getAll('labelIds'), q = query.get('q') ?? '', wide = query.get('includeSpamTrash') === 'true';
        known(box, labels);
        const all = box.newest().filter((one) => labels.every((it) => one.labels.has(it)) && (wide || (!one.labels.has('SPAM') && !one.labels.has('TRASH'))) && fits(one, box, q)), { some, more } = slice(all, query);
        return { ...(some.length ? { messages: some.map((one) => ({ id: one.id, threadId: one.threadId })) } : {}), ...more, resultSizeEstimate: all.length };
      } };
      case 'GET messages/:id': return { name: 'messages.get', ...three, run: () => shown(mail(), format, query.getAll('metadataHeaders')) };
      case 'POST messages/:id/modify': return { name: 'messages.modify', run: () => { const one = mail(); modify(box, one, json()); return minimal(one); } };
      case 'POST messages/:id/trash': return { name: 'messages.trash', run: () => { const one = mail(); box.relabel(one, ['TRASH'], ['INBOX', 'SPAM']); return minimal(one); } };
      case 'POST messages/:id/untrash': return { name: 'messages.untrash', run: () => { const one = mail(); box.relabel(one, [], ['TRASH']); return minimal(one); } };
      case 'POST messages/batchModify': return { name: 'messages.batchModify', run: () => {
        const { ids, ...change } = json() as unknown as { ids: string[]; addLabelIds?: string[]; removeLabelIds?: string[] };
        if (ids.length > 1000) throw new No(400, 'invalidArgument', 'Too many ids');
        known(box, [...change.addLabelIds ?? [], ...change.removeLabelIds ?? []]);
        // It says nothing about ids that are not there.
        for (const one of ids.flatMap((it) => box.find(it) ?? [])) modify(box, one, change);
        return null;
      } };
      case 'POST messages/send': return { name: 'messages.send', run: () => { const { raw, message } = bytesIn(asked); if (!raw) throw new No(400, 'invalidArgument', "'raw' RFC822 payload message string or uploading message via /upload/* URL required"); const one = send(box, raw, message.threadId), odd = behaviour.oddSendAnswer; if (behaviour.loseSendAnswer) throw 'cut'; if (odd === 408) throw new No(408, 'timeout', 'Request Timeout'); if (odd) return odd === 'no-id' ? {} : { id: one.id, more: 'x'.repeat(5 * 1024 * 1024) }; return { id: one.id, threadId: one.threadId, labelIds: [...one.labels] }; } };
      case 'GET history': return { name: 'history.list', run: () => {
        const from = Number(query.get('startHistoryId')), types = query.getAll('historyTypes').map((one) => ({ messageAdded: 'messagesAdded', messageDeleted: 'messagesDeleted', labelAdded: 'labelsAdded', labelRemoved: 'labelsRemoved' })[one]);
        if (!from || from < box.oldest) throw missing();
        const { some, more } = slice(box.log.filter((one) => one.id > from && (!types.length || types.includes(one.what))), query);
        return { ...(some.length ? { history: some.map((one) => { const labels = box.find(one.message)?.labels, message = { id: one.message, threadId: one.threadId, ...(behaviour.labelsInHistory && labels ? { labelIds: [...labels] } : {}) }; return { id: String(one.id), messages: [{ id: one.message, threadId: one.threadId }], [one.what]: [one.what.startsWith('labels') ? { message, labelIds: one.labels } : { message }] }; }) } : {}), ...more, historyId: String(box.history) };
      } };
      case 'GET drafts': return { name: 'drafts.list', run: () => { const all = [...box.drafts].filter(([, message]) => fits(box.find(message)!, box, query.get('q') ?? '')).reverse(), { some, more } = slice(all, query); return { ...(some.length ? { drafts: some.map(([one, message]) => ({ id: one, message: { id: message, threadId: box.find(message)!.threadId } })) } : {}), ...more, resultSizeEstimate: all.length }; } };
      case 'GET drafts/:id': return { name: 'drafts.get', ...three, run: () => { const one = draft(); return { id: one.id, message: shown(one.message, format) }; } };
      case 'POST drafts': return { name: 'drafts.create', run: () => { const { raw, message } = bytesIn(asked); if (message.threadId && !box.thread(message.threadId)) throw missing(); const made = box.newDraft(raw!, now(), message.threadId ?? null), one = box.find(box.drafts.get(made)!)!; return { id: made, message: { id: one.id, threadId: one.threadId, labelIds: ['DRAFT'] } }; } };
      case 'PUT drafts/:id': return { name: 'drafts.update', run: () => { draft(); const { raw, message } = bytesIn(asked); if (message.threadId && !box.thread(message.threadId)) throw missing(); box.putDraft(id!, raw!, message.threadId); const one = box.find(box.drafts.get(id!)!)!; return { id: id!, message: { id: one.id, threadId: one.threadId, labelIds: ['DRAFT'] } }; } };
      case 'DELETE drafts/:id': return { name: 'drafts.delete', run: () => { const one = draft(); box.removeElsewhere(one.message.id); return null; } };
      case 'GET labels': return { name: 'labels.list', run: () => ({ labels: [...SYSTEM.map((one) => ({ id: one, name: one, type: 'system' })), ...box.labels.map(({ id: ref, name }) => ({ id: ref, name, messageListVisibility: 'show', labelListVisibility: 'labelShow', type: 'user' }))] }) };
      case 'GET labels/:id': return { name: 'labels.get', run: () => { const one = label(box, id!); return { ...one, messagesTotal: box.newest().filter((it) => it.labels.has(one.id)).length }; } };
      case 'POST labels': return { name: 'labels.create', run: () => { const { name } = json() as unknown as { name: string }; named(box, name); return label(box, box.makeLabel(name)); } };
      case 'PATCH labels/:id': return { name: 'labels.patch', run: () => { const one = label(box, id!), { name } = json() as unknown as { name: string }; named(box, name, id!); one.name = name; return one; } };
      case 'DELETE labels/:id': return { name: 'labels.delete', run: () => { label(box, id!); box.dropLabel(id!); return null; } };
      case 'GET settings/:id':
        if (id === 'vacation') return { name: 'vacation.get', run: () => ({ ...box.vacation }) };
        if (id === 'sendAs') return { name: 'sendAs.list', run: () => ({ sendAs: box.sendAs.map((one) => ({ replyToAddress: '', signature: '', ...one })) }) };
        break;
      case 'PUT settings/:id': if (id === 'vacation') return { name: 'vacation.update', run: () => {
        if (!asked.scopes?.includes(SETTINGS)) throw new No(403, 'insufficientPermissions', 'Request had insufficient authentication scopes.');
        const next = json() as unknown as GoogleMailbox['vacation'], start = Number(next.startTime ?? 0), end = Number(next.endTime ?? 0);
        if (next.enableAutoReply && !next.responseSubject && !next.responseBodyPlainText && !next.responseBodyHtml) throw new No(400, 'invalidArgument', 'Either the response subject or the response body must be nonempty');
        if (start && end && start >= end) throw new No(400, 'invalidArgument', 'startTime must precede endTime');
        // Of the two texts the one in HTML counts, and what is empty is not there.
        box.vacation = Object.fromEntries(Object.entries({ ...next, ...(next.responseBodyHtml ? { responseBodyPlainText: undefined } : {}) }).filter(([, value]) => value));
        return { ...box.vacation };
      } };
    }
    throw new Error(`the made-up Google does not know ${on}`);
  };

  /** One call, alone or as a part of a batch. */
  const call = (asked: Asked): { status: number; body: object | null } | 'cut' => {
    try {
      const { name, units = COST[name]!, run } = route(asked), at = now();
      behaviour.meanwhile?.(name, asked.query);
      const used = () => asked.box.calls.reduceRight((sum, one) => (one.at > at - MINUTE ? sum + one.units : sum), 0);
      const said = behaviour.say.findIndex((one) => !one.on || one.on.test(name));
      if (said >= 0) { const [one] = behaviour.say.splice(said, 1); throw Object.assign(new No(one!.status, one!.reason ?? 'backendError', one!.message ?? 'Internal error encountered.'), { headers: one!.headers }); }
      if (behaviour.companySaysNo) throw new No(403, 'domainPolicy', 'The domain administrators have disabled Gmail apps.');
      if (behaviour.counts && used() + units > LIMIT) { most.refused++; throw most.refused % 2 ? new No(403, 'rateLimitExceeded', 'Quota exceeded for quota metric \'Queries\' and limit \'Queries per minute per user\'.') : new No(429, 'userRateLimitExceeded', 'User-rate limit exceeded.'); }
      asked.box.calls.push({ name, at, units });
      most.units = Math.max(most.units, used());
      return { status: 200, body: run() };
    } catch (error) {
      if (error === 'cut') return 'cut';
      if (!(error instanceof No)) throw error;
      return { status: error.status, body: { error: { code: error.status, message: error.said, errors: [{ message: error.said, domain: 'global', reason: error.reason }], status: 'X' } } };
    }
  };
  /** Several calls in one, as Google's page about batches says. Each is counted and answered for itself. */
  const batch = (asked: Asked): { type: string; text: string } => {
    const mark = /boundary="?([^";]+)"?/.exec(asked.type)![1]!, parts = asked.body.toString('latin1').split(`--${mark}`).slice(1, -1), out = 'batch_made_up';
    if (parts.length > 100) throw new Error('more than 100 calls in one batch');
    const answers = parts.map((part) => {
      const [outer, ...rest] = part.replace(/^\r\n/, '').split('\r\n\r\n'), id = /content-id:\s*<([^>]*)>/i.exec(outer!)?.[1], [line] = rest[0]!.split('\r\n'), [method, address] = line!.split(' '), url = new URL(address!, 'http://google.example');
      const answer = call({ method: method!, path: url.pathname, query: url.searchParams, type: 'application/json', body: Buffer.from(rest.slice(1).join('\r\n\r\n').trimEnd(), 'latin1'), box: asked.box });
      if (answer === 'cut') throw new Error('nothing in a batch is cut');
      return `--${out}\r\nContent-Type: application/http\r\nContent-ID: <response-${id}>\r\n\r\nHTTP/1.1 ${answer.status} ${answer.status === 200 ? 'OK' : 'No'}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${answer.body ? JSON.stringify(answer.body, null, 1) : ''}\r\n`;
    });
    return { type: `multipart/mixed; boundary=${out}`, text: `${answers.join('')}--${out}--\r\n` };
  };

  const server = createServer((request, response) => { void serve(request, response).catch((error: unknown) => { console.error(`made-up Google: ${String((error as Error)?.stack ?? error)}`); if (!response.headersSent) response.writeHead(500); response.end(); }); });
  const serve = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = new URL(request.url!, 'http://google.example'), path = url.pathname, method = request.method!, chunks: Buffer[] = [];
    const json = (status: number, body: object | null, headers: Record<string, string> = {}) => { response.writeHead(status, { 'Content-Type': 'application/json; charset=UTF-8', ...headers }); response.end(body ? JSON.stringify(body) : ''); };
    const broken = path === '/token' ? undefined : behaviour.cut.findIndex((one) => !one.on || one.on.test(`${method} ${path}`)), cut = broken !== undefined && broken >= 0 && path !== '/o/oauth2/v2/auth' && path !== '/revoke' ? behaviour.cut.splice(broken, 1)[0]!.how : null;
    if (cut === 'before') { request.socket.destroy(); return; }
    try { for await (const chunk of request) chunks.push(chunk as Buffer); } catch { return; }
    const body = Buffer.concat(chunks);
    if (path === '/o/oauth2/v2/auth') { const answer = authorize(url.searchParams); if ('error' in answer) return json(400, answer); response.writeHead(302, { Location: answer.to }); response.end(); return; }
    if (path === '/token' || path === '/revoke') {
      const form = new URLSearchParams(body.toString());
      heard.push({ method, path, form });
      if (path === '/revoke') { if (behaviour.slowRevokeMs) await new Promise((done) => setTimeout(done, behaviour.slowRevokeMs)); const grant = grants.find((one) => one.refresh === form.get('token') || one === access.get(form.get('token') ?? '')?.grant); if (!grant || grant.over) return json(400, { error: 'invalid_token' }); end(grant.box); return json(200, {}); }
      if (behaviour.slowRenewMs && path === '/token' && form.get('grant_type') === 'refresh_token') await new Promise((done) => setTimeout(done, behaviour.slowRenewMs));
      try { return json(200, token(form)); }
      catch (error) { if (error === 'cut') { request.socket.destroy(); return; } if (!(error instanceof No)) throw error; return json(error.status, { error: error.reason, error_description: 'Bad Request', ...(error as { more?: object }).more }); }
    }
    heard.push({ method, path });
    if (behaviour.slowMs) await new Promise((done) => setTimeout(done, behaviour.slowMs));
    const held = access.get(/^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '');
    if (!held || held.until < now() || held.grant.over) return json(401, { error: { code: 401, message: 'Request had invalid authentication credentials.', errors: [{ message: 'Invalid Credentials', domain: 'global', reason: 'authError' }], status: 'UNAUTHENTICATED' } });
    if (!held.grant.scopes.includes(MODIFY)) return json(403, { error: { code: 403, message: 'Request had insufficient authentication scopes.', errors: [{ message: 'Insufficient Permission', domain: 'global', reason: 'insufficientPermissions' }], status: 'PERMISSION_DENIED' } });
    if (++running > behaviour.atOnce) { running--; most.refused++; return json(429, { error: { code: 429, message: 'Too many concurrent requests for user', errors: [{ message: 'Too many concurrent requests for user', domain: 'global', reason: 'rateLimitExceeded' }], status: 'RESOURCE_EXHAUSTED' } }); }
    most.atOnce = Math.max(most.atOnce, running);
    try {
      const asked: Asked = { method, path, query: url.searchParams, type: request.headers['content-type'] ?? '', body, box: held.grant.box, scopes: held.grant.scopes };
      if (path === '/batch') { const { type, text } = batch(asked); if (cut === 'after') { request.socket.destroy(); return; } response.writeHead(200, { 'Content-Type': type }); if (cut === 'middle') { response.write(text.slice(0, text.length / 2)); setTimeout(() => request.socket.destroy(), 5); return; } response.end(text); return; }
      const answer = call(asked);
      if (answer === 'cut' || cut === 'after') { request.socket.destroy(); return; }
      if (cut === 'middle') { const text = JSON.stringify(answer.body); response.writeHead(answer.status, { 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(text)) }); response.write(text.slice(0, text.length / 2)); setTimeout(() => request.socket.destroy(), 5); return; }
      if (answer.status === 200 && !answer.body) { response.writeHead(204); response.end(); return; }
      json(answer.status, answer.body);
    } finally { running--; }
  };
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url: at, boxes, grants, behaviour, heard, most, secrets,
    /** How many requests it is working on. */
    get running() { return running; },
    /** What stands in the settings of our server. */
    config: { ...CLIENT, at },
    /** Somebody with a Google account. */
    account(email: string, name = '', labels: string[] = []): GoogleMailbox { const box = new GoogleMailbox(email, name); boxes.set(email, box); for (const one of labels) box.makeLabel(one); return box; },
    /** The person agrees on Google's page. Gives the address the browser is sent back to. `without`: a permission they take away there. */
    async agree(goTo: string, as: string, { without: taken = [], deny = false }: { without?: string[]; deny?: boolean } = {}): Promise<URL> {
      const asked = new URL(goTo);
      asked.searchParams.set('as', as);
      for (const one of taken) asked.searchParams.append('without', one);
      if (deny) asked.searchParams.set('deny', '1');
      const answer = await fetch(asked, { redirect: 'manual' });
      if (answer.status !== 302) throw new Error(`Google did not agree: ${await answer.text()}`);
      return new URL(answer.headers.get('location')!);
    },
    /** A sign-in without the page, for tests of the provider alone. */
    grant(email: string, scopes = [MODIFY, EMAIL, 'openid']): string { const one: Grant = { box: boxes.get(email)!, scopes, refresh: secret('1//0'), over: null }; grants.push(one); return one.refresh; },
    /** The person takes the permission away in their Google account. */
    takeAway(email: string): void { end(boxes.get(email)!); },
    /** Access tokens end, as they do after an hour. */
    old(): void { access.clear(); },
    /** Whether Google still lets us in for this person. */
    letsIn: (email: string) => grants.some((one) => one.box.email === email && !one.over),
    stop: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); }),
  };
}

