/**
 * A small Microsoft for tests: the sign-in with PKCE, renewals that turn, an admin who has to agree, and the part of Graph that a mail program needs, over real HTTP on this machine. Names, answers and refusals follow
 * Microsoft's own pages: https://learn.microsoft.com/en-us/graph/api/resources/message, …/mailfolder, /graph/delta-query-messages, /graph/outlook-large-attachments, /graph/throttling-limits, and for the sign-in
 * /entra/identity-platform/v2-oauth2-auth-code-flow and …/reference-error-codes. `MicrosoftMailbox` is the world outside: it delivers mail and changes it from another program. `behaviour` lets Microsoft misbehave.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import MailComposer from 'nodemailer/lib/mail-composer';
import type { Place } from '../../shared/types.ts';
import { mime, type FakeMail } from '../../server/providers/fake/index.ts';
import type { Change } from '../../server/providers/provider.ts';

export const CLIENT = { id: '11112222-bbbb-3333-cccc-4444dddd5555', secret: 'made~up~secret~of~the~client' };
export const SCOPES = ['Mail.ReadWrite', 'Mail.Send', 'User.Read'];
/** What is asked for only when a person wants to change the automatic reply. */
export const SETTINGS = 'MailboxSettings.ReadWrite';
/** The directory of all personal accounts. */
const PERSONAL = '9188040d-6c67-4c5b-b112-36a304b66dad', MB = 1024 * 1024, MINUTE = 60_000;
export const LIMIT = 10_000, AT_ONCE = 4;
const REQUEST = 4 * MB;

type Person = { emailAddress: { name?: string; address: string } };
type File = { name: string; type: string; cid: string | null; inline: boolean; bytes: Buffer };
type Words = { subject: string; body: { contentType: string; content: string }; to: Person[]; cc: Person[]; bcc: Person[]; from: Person | null; replyTo: Person[]; headers: { name: string; value: string }[]; files: File[] };
export type Kept = {
  id: string; folder: string; read: boolean; flag: 'notFlagged' | 'flagged' | 'complete'; draft: boolean; received: number; created: number; modified: number; version: number; messageId: string;
  /** As it came, or what a program put there. */ raw: Uint8Array | null; words: Words | null; marks: Map<string, string>; /** When it last changed in more than whether it was read. */ deep: number;
};
export type Folder = { id: string; name: string; parent: string; known?: string };
type Note = { n: number; id: string; onlyRead: boolean };

const head = (raw: Uint8Array) => { const text = Buffer.from(raw).toString('latin1'), end = text.search(/\r?\n\r?\n/); return end < 0 ? text : text.slice(0, end); };
const lines = (raw: Uint8Array) => head(raw).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).flatMap((line) => { const at = line.indexOf(':'); return at < 1 ? [] : [{ name: line.slice(0, at), value: Buffer.from(line.slice(at + 1).trim(), 'latin1').toString('utf8') }]; });
const header = (raw: Uint8Array, name: string) => lines(raw).find((one) => one.name.toLowerCase() === name.toLowerCase())?.value ?? null;
const people = (line: string | null): Person[] => (line ?? '').split(',').flatMap((one) => { const [, name = '', address] = /^\s*(?:"?([^"<]*?)"?\s*<([^>]*)>)\s*$/.exec(one) ?? [], plain = address ?? one.trim(); return plain ? [{ emailAddress: { ...(name ? { name } : {}), address: plain } }] : []; });
const without = (raw: Uint8Array, name: string): Uint8Array => { const at = head(raw).length, first = Buffer.from(raw).toString('latin1', 0, at + 2).replace(new RegExp(`^${name}:.*\\r?\\n(?:[ \\t].*\\r?\\n)*`, 'gim'), ''); return new Uint8Array(Buffer.concat([Buffer.from(first, 'latin1'), Buffer.from(raw).subarray(at + 2)])); };
const can = (email: string) => { const at = email.lastIndexOf('@'), name = email.slice(0, at), host = email.slice(at + 1); return at > 0 && Buffer.byteLength(name) <= 64 && /^[^\s@<>()[\],;:"]+$/.test(name) && /^([\p{L}\p{N}]([\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+[\p{L}\p{N}-]{2,63}$/u.test(host); };
const OPERATION = 'DeftMailOperation', DRAFT = 'DeftMailDraft';

/** A no as Microsoft writes it. */
export class No extends Error {
  readonly status: number; readonly code: string; readonly headers: Record<string, string>;
  constructor(status: number, code: string, said = code, headers: Record<string, string> = {}) { super(said); this.status = status; this.code = code; this.headers = headers; }
}
const missing = () => new No(404, 'ErrorItemNotFound', 'The specified object was not found in the store.');

/** The folders have names in the language of the person. */
const OWN: Record<string, string> = { inbox: 'Posteingang', drafts: 'Entwürfe', sentitems: 'Gesendete Elemente', deleteditems: 'Gelöschte Elemente', junkemail: 'Junk-E-Mail', archive: 'Archiv', outbox: 'Postausgang', conversationhistory: 'Verlauf' };
const PLACES: Record<string, Exclude<Place, 'snoozed'>> = { inbox: 'inbox', sentitems: 'sent', deleteditems: 'bin', junkemail: 'spam', archive: 'archive' };
const NAMES: Record<Exclude<Place, 'snoozed'>, string> = { inbox: 'inbox', sent: 'sentitems', bin: 'deleteditems', spam: 'junkemail', archive: 'archive' };

export class MicrosoftMailbox {
  readonly email: string; readonly name: string; readonly tenant: string; readonly oid = randomUUID();
  /** The other addresses of the mailbox. */
  aliases: string[] = [];
  /** An account that never had mail. */
  hasMailbox = true;
  /** The largest mail it takes, and whether Microsoft says so. */
  largest = 35 * MB; saysLargest = true;
  readonly folders = new Map<string, Folder>(); readonly root = `ROOT${randomBytes(6).toString('hex')}=`; readonly hidden = `RECOVER${randomBytes(6).toString('hex')}=`;
  /** Every mail that truly left, with the people it reached. */
  readonly went: { id: string; operation: string | null; draft: string | null; messageId: string; to: string[]; wire: Uint8Array; files: File[] }[] = [];
  /** The automatic replies, as Microsoft gives them back: in the zone that somebody set them in, by its Windows name. */
  replies = { status: 'disabled', externalAudience: 'all', internalReplyMessage: '', externalReplyMessage: '', scheduledStartDateTime: { dateTime: '2026-12-26T08:00:00.0000000', timeZone: 'UTC' }, scheduledEndDateTime: { dateTime: '2026-12-27T08:00:00.0000000', timeZone: 'UTC' } };
  /** What was asked. */
  readonly calls: { name: string; at: number }[] = [];
  readonly #mails = new Map<string, Kept>(); readonly #log = new Map<string, Note[]>();
  #next = 0; #n = 100; /** Points before this are forgotten. */ #oldest = 0;
  readonly walks = new Map<string, { folder: string; ids: string[]; n: number; select: string }>();
  constructor(email: string, name = '', { personal = false, archive = true }: { personal?: boolean; archive?: boolean } = {}) {
    this.email = email; this.name = name; this.tenant = personal ? PERSONAL : randomUUID();
    for (const [known, called] of Object.entries(OWN)) if (known !== 'archive' || archive) this.#folder(called, this.root, known);
  }
  #folder(name: string, parent: string, known?: string): string { const id = `AQMk${known ?? 'own'}${randomBytes(9).toString('base64url')}=`; this.folders.set(id, { id, name, parent, ...(known ? { known } : {}) }); this.#log.set(id, []); return id; }
  known(name: string): string { if (name === 'msgfolderroot') return this.root; const one = [...this.folders.values()].find((it) => it.known === name); if (!one) throw new No(404, 'ErrorFolderNotFound', 'The specified folder could not be found in the store.'); return one.id; }

  // ── The world outside ─────────────────────────────────────────
  deliver(mail: FakeMail & { folder?: string; draft?: boolean } = {}): string {
    const at = mail.at ?? Date.now(), place = (mail.place ?? 'inbox') as Exclude<Place, 'snoozed'>, me = { name: this.name, email: this.email }, other = { name: 'Ines Duarte', email: 'ines@northwind.example' };
    const raw = mail.raw ?? mime({ ...mail, at, from: mail.from ?? (place === 'sent' ? me : other), to: mail.to ?? [place === 'sent' ? other : me] });
    return this.put({ raw, folder: mail.folder ?? this.known(mail.draft ? 'drafts' : NAMES[place]), read: !(mail.unread ?? place !== 'sent'), flag: mail.starred ? 'flagged' : 'notFlagged', draft: mail.draft ?? false, received: at });
  }
  copy(id: string): string { const one = this.must(id); return this.put({ ...one, marks: new Map(one.marks) }); }
  /** The person did something in another mail program. `addLabels`: into this folder. */
  elsewhere(id: string, { place, unread, starred, addLabels = [], removeLabels = [] }: Change): string {
    const one = this.must(id), folder = addLabels.at(-1) ?? (place ? this.known(NAMES[place]) : removeLabels.includes(one.folder) ? this.known('inbox') : undefined);
    if (unread !== undefined || starred !== undefined) this.change(one, { ...(unread === undefined ? {} : { read: !unread }), ...(starred === undefined ? {} : { flag: starred ? 'flagged' : 'notFlagged' }) });
    if (folder !== undefined && folder !== one.folder) this.move(one, folder);
    return id;
  }
  /** Deleted for good, as far as the person sees. For some weeks it can still be had by its name, from a folder that nobody shows. */
  removeElsewhere(id: string): void { this.move(this.must(id), this.hidden); }
  /** Not even that. */
  destroy(id: string): void { const one = this.must(id); this.#mails.delete(id); this.#note(one.folder, id, false); }
  /** The person brings it back out of the folder that nobody shows. */
  restore(id: string, place: Exclude<Place, 'snoozed'> = 'inbox'): void { this.move(this.must(id), this.known(NAMES[place])); }
  makeFolder(name: string, parent = this.root): string { return this.#folder(name, parent); }
  renameFolder(id: string, name: string): void { this.folders.get(id)!.name = name; }
  moveFolder(id: string, parent: string): void { this.folders.get(id)!.parent = parent; }
  /** With all that is in it, also the folders. */
  dropFolder(id: string): void { for (const one of [...this.folders.values()]) if (one.parent === id) this.dropFolder(one.id); for (const one of [...this.#mails.values()]) if (one.folder === id) this.#mails.delete(one.id); this.folders.delete(id); this.#log.delete(id); }
  /** The person goes on with a draft in Outlook. It stays the same one, in another version. */
  editDraft(id: string, change: (words: Words) => void, { forgets = false }: { forgets?: boolean } = {}): void { const one = this.must(id); if (one.words) change(one.words); if (forgets) { one.marks.clear(); } this.change(one, {}); }
  /** It is sent from there. */
  async sendElsewhere(id: string): Promise<void> { await this.send(this.must(id), Date.now()); }
  drafts(): Kept[] { return this.newest().filter((one) => one.draft && one.folder === this.known('drafts')); }
  /** It forgets what has changed: every earlier point is too old. */
  loseState(): void { this.#oldest = ++this.#n; this.walks.clear(); }
  placeOf(folder: string): Exclude<Place, 'snoozed'> | null {
    const one = this.folders.get(folder);
    if (!one) return null;
    if (one.known) return PLACES[one.known] ?? null;
    const above = one.parent === this.root ? undefined : this.folders.get(one.parent), its = above && this.placeOf(above.id);
    return its === 'bin' || its === 'spam' ? its : 'archive';
  }
  path(folder: string): string { const one = this.folders.get(folder)!; return one.parent === this.root ? one.name : `${this.path(one.parent)}/${one.name}`; }
  /** What a person sees in Outlook. */
  mails(place?: Place): { ref: string; place: Exclude<Place, 'snoozed'>; labels: string[]; unread: boolean; starred: boolean; at: number; messageId: string; subject: string }[] {
    return this.newest().flatMap((one) => { const at = this.placeOf(one.folder); return one.draft || !at || (place && at !== place) ? [] : [{ ref: one.id, place: at, labels: at === 'archive' && !this.folders.get(one.folder)!.known ? [one.folder] : [], unread: !one.read, starred: one.flag === 'flagged', at: one.received, messageId: one.messageId.replace(/[<>]/g, ''), subject: one.words?.subject ?? header(one.raw!, 'Subject') ?? '' }]; });
  }

  // ── For Graph ─────────────────────────────────────────────────
  must(id: string): Kept { const one = this.#mails.get(id); if (!one) throw missing(); return one; }
  newest(): Kept[] { return [...this.#mails.values()].sort((a, b) => b.received - a.received || (a.id < b.id ? 1 : -1)); }
  get n(): number { return this.#n; }
  get oldest(): number { return this.#oldest; }
  since(folder: string, n: number): Note[] { return (this.#log.get(folder) ?? []).filter((one) => one.n > n); }
  put(it: Partial<Kept> & { folder: string }): string {
    const id = `AAkALgAA${(++this.#next).toString(36).padStart(5, '0')}${randomBytes(12).toString('base64url')}AAA=`, now = Date.now(), raw = it.raw ?? null;
    this.#mails.set(id, { read: false, flag: 'notFlagged', draft: false, received: now, words: null, marks: new Map(), messageId: (raw && header(raw, 'Message-ID')) ?? `<${randomBytes(8).toString('hex')}@made-up.prod.outlook.example>`, ...it, id, raw, created: it.created ?? it.received ?? now, modified: now, version: ++this.#n, deep: this.#n } as Kept);
    this.#note(it.folder, id, false);
    return id;
  }
  change(one: Kept, what: Partial<Kept>): void { Object.assign(one, what, { modified: Date.now() }); this.#note(one.folder, one.id, Object.keys(what).length === 1 && 'read' in what); one.version = this.#n; if (!('read' in what && Object.keys(what).length === 1)) one.deep = this.#n; }
  move(one: Kept, folder: string): void { const from = one.folder; one.folder = folder; one.modified = Date.now(); this.#note(from, one.id, false); this.#note(folder, one.id, false); one.version = one.deep = this.#n; }
  #note(folder: string, id: string, onlyRead: boolean): void { this.#log.get(folder)?.push({ n: ++this.#n, id, onlyRead }); }
  everybody({ words, raw }: Kept): string[] { const all = words ? [...words.to, ...words.cc, ...words.bcc] : ['To', 'Cc', 'Bcc'].flatMap((name) => people(header(raw!, name))); return [...new Set(all.map((one) => one.emailAddress.address))]; }
  size(one: Kept): number { return one.raw?.length ?? Buffer.byteLength(one.words!.body.content) + one.words!.files.reduce((sum, file) => sum + Math.ceil(file.bytes.length / 3) * 4, 2000); }
  /** Microsoft keeps no mail as it was. It writes it anew each time somebody asks. */
  async write(one: Kept): Promise<Uint8Array> {
    if (one.raw) return one.raw;
    const { words } = one, w = words!, all = (some: Person[]) => some.map(({ emailAddress: { name = '', address } }) => ({ name, address })), line = (tag: string) => one.marks.get(`String ${tag}`);
    const composer = new MailComposer({
      messageId: one.messageId, date: new Date(one.received), subject: w.subject, ...(w.from ? { from: all([w.from])[0]! } : {}), to: all(w.to), cc: all(w.cc), bcc: all(w.bcc), replyTo: all(w.replyTo), ...(line('0x1042') ? { inReplyTo: line('0x1042')! } : {}), ...(line('0x1039') ? { references: line('0x1039')! } : {}),
      headers: w.headers.map((it) => ({ key: it.name, value: it.value })), ...(w.body.contentType.toLowerCase() === 'html' ? { html: w.body.content, text: w.body.content.replace(/<style[^]*?<\/style>|<[^>]+>/g, ' ') } : { text: w.body.content }),
      attachments: w.files.map((file) => ({ filename: file.name, content: file.bytes, contentType: file.type, ...(file.cid ? { cid: file.cid } : {}), contentDisposition: file.inline ? 'inline' as const : 'attachment' as const })), disableFileAccess: true, disableUrlAccess: true,
    }).compile();
    composer.keepBcc = true;
    return new Uint8Array(await composer.build());
  }
  /** Out of Drafts and into Sent, and to everybody. */
  async send(one: Kept, now: number, { ownMessageId = false }: { ownMessageId?: boolean } = {}): Promise<void> {
    const raw = await this.write(one), to = this.everybody(one);
    if (ownMessageId) one.messageId = `<${randomBytes(10).toString('hex')}@made-up.prod.outlook.example>`;
    if (ownMessageId && one.raw) one.raw = new Uint8Array(Buffer.concat([Buffer.from(`Message-ID: ${one.messageId}\r\n`), without(one.raw, 'Message-ID')]));
    const mark = (name: string) => [...one.marks].find(([id]) => id.endsWith(`Name ${name}`))?.[1] ?? null;
    this.went.push({ id: one.id, operation: mark(OPERATION) ?? header(raw, 'X-Deft-Mail-Operation'), draft: mark(DRAFT) ?? header(raw, 'X-Deft-Mail-Draft'), messageId: one.messageId, to, wire: without(raw, 'Bcc'), files: one.words?.files ?? [] });
    one.draft = false; one.read = true; one.received = now;
    this.move(one, this.known('sentitems'));
  }
}

type Grant = { box: MicrosoftMailbox; scopes: string[]; refresh: string; before?: string | undefined; over: number | null };
type Asked = { method: string; path: string; query: URLSearchParams; type: string; headers: IncomingMessage['headers']; body: Buffer; box: MicrosoftMailbox; scopes?: string[] };
type Answer = { status: number; body?: object | null; raw?: Uint8Array; headers?: Record<string, string> };
export type FakeMicrosoft = Awaited<ReturnType<typeof startFakeMicrosoft>>;

export async function startFakeMicrosoft(options: { now?: () => number; back?: string; /** An app for one's own computer, which has no secret. */ isPublic?: boolean } = {}) {
  const now = options.now ?? Date.now, back = options.back ?? 'http://localhost:8790/signed-in', isPublic = options.isPublic ?? false;
  const boxes = new Map<string, MicrosoftMailbox>(), grants: Grant[] = [], access = new Map<string, { grant: Grant; until: number; /** What was asked for with this one. It holds nothing else. */ scopes: string[] }>(), uploads = new Map<string, { box: MicrosoftMailbox; id: string; file: File; size: number; got: Buffer[] }>();
  const codes = new Map<string, { box: MicrosoftMailbox; scopes: string[]; challenge: string; offline: boolean; until: number }>();
  /** Everything secret it ever gave out or knows, for the search through logs and answers. */
  const secrets = new Set<string>([CLIENT.secret]), secret = (kind: string) => { const one = `${kind}${randomBytes(24).toString('base64url')}`; secrets.add(one); return one; };
  const heard: { method: string; path: string; form?: URLSearchParams }[] = [];
  let running = 0;
  const behaviour = {
    slowMs: 0,
    /** The next calls to Graph break: `before` nothing was done, `after` it was done and no answer comes, `middle` the answer breaks off in the middle. `on`: only this call. */
    cut: [] as { how: 'before' | 'after' | 'middle'; on?: RegExp }[],
    /** The next calls get this no. */
    say: [] as { status: number; code?: string; message?: string; headers?: Record<string, string>; on?: RegExp; /** It is done all the same. */ done?: boolean }[],
    /** The next renewals get this answer, or none. */
    renew: [] as ({ status: number; error: string; codes?: number[] } | 'cut')[],
    noRefresh: false, slowRenewMs: 0,
    /** The company of the person wants its admin to agree first. */
    adminFirst: false,
    /** The mail goes out, the answer never comes. */
    loseSendAnswer: false,
    /** The mail is taken, and goes only after so long. Until then it stays a draft. */
    slowSendMs: 0,
    /** Another Message-ID: when the mail is put there, or when it is sent. */
    ownMessageIds: false as false | 'put' | 'sent',
    /** The lines of our own get lost, as people write of finished mail that is given as it is. */
    losesLines: false,
    /** It never says that it has all of a large file. */
    neverWhole: false,
    /** Of a change it tells only what has changed. */
    tellsLittle: false,
    /** So many come together at the most, whatever is asked for. */
    page: 1000,
    /** Mails whose text can not be given (`raw`), or of which nothing can be said but how they stand (`all`). */
    sick: new Map<string, 'raw' | 'all' | 'always'>(),
    /** Every question about one mail gets a 5xx. The lists are answered as always. */
    mailsAway: false,
    /** Everything gets a 5xx. */
    away: false,
    /** Runs before a call is answered: so somebody can change the mailbox between two pages of a list. */
    meanwhile: null as ((name: string, query: URLSearchParams) => void | Promise<void>) | null,
    /** This call is done, and its answer never comes: the line stays open for as long as somebody waits. */
    hold: null as { on: RegExp; then(): void } | null,
    counts: true,
  };
  /** The most that ran at the same time, and how often it was too much. */
  const most = { atOnce: 0, refused: 0 };

  // ── The sign-in ───────────────────────────────────────────────
  const no = (status: number, error: string, code: number) => Object.assign(new No(status, error), { codes: [code] });
  const authorize = (query: URLSearchParams): { to: string } | { error: string } => {
    if (query.get('client_id') !== CLIENT.id) return { error: 'AADSTS700016' };
    if (query.get('redirect_uri') !== back) return { error: 'AADSTS50011' };
    if (query.get('response_type') !== 'code' || !query.get('state') || query.get('code_challenge_method') !== 'S256' || !query.get('code_challenge')) return { error: 'AADSTS90014' };
    const to = new URL(back), box = boxes.get(query.get('as') ?? ''), taken = query.getAll('without'), refuse = (error: string, said: string) => { to.searchParams.set('error', error); to.searchParams.set('error_description', said); return { to: to.href }; };
    to.searchParams.set('state', query.get('state')!);
    if (query.get('deny') || !box) return refuse('access_denied', 'AADSTS65004: User declined to consent to access the app.');
    if (behaviour.adminFirst) return refuse('consent_required', 'AADSTS90094: The grant requires admin permission.');
    const asked = query.get('scope')!.split(' '), scopes = asked.map((one) => one.replace('https://graph.microsoft.com/', '')).filter((one) => !taken.includes(one)), code = secret('0.AX');
    codes.set(code, { box, scopes, challenge: query.get('code_challenge')!, offline: scopes.includes('offline_access'), until: now() + MINUTE });
    to.searchParams.set('code', code);
    return { to: to.href };
  };
  /** The page itself, for a browser: which account, and whether one agrees to all of it, to a part or to nothing. */
  const agreement = (url: URL): string => {
    const link = (more: Record<string, string>, words: string) => { const to = new URL(url); for (const [name, value] of Object.entries(more)) to.searchParams.set(name, value); return `<p><a href="${to.search.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">${words}</a></p>`; };
    return `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><title>Made-up Microsoft</title><h1>Sign in</h1>${[...boxes.keys()].map((email) => `${link({ as: email }, `Accept as ${email}`)}${link({ as: email, without: 'Mail.Send' }, `Accept a part as ${email}`)}`).join('')}${link({ deny: '1' }, 'Cancel')}</html>`;
  };
  const token = (form: URLSearchParams): object => {
    if (form.get('client_id') !== CLIENT.id) throw no(400, 'unauthorized_client', 700016);
    if (isPublic && form.has('client_secret')) throw no(401, 'invalid_client', 700025);
    if (!isPublic && !form.has('client_secret')) throw no(401, 'invalid_client', 7000218);
    if (!isPublic && form.get('client_secret') !== CLIENT.secret) throw no(401, 'invalid_client', 7000215);
    // Microsoft names the permissions in capitals of its own, some with the address before them.
    const wants = (form.get('scope') ?? '').split(' ').map((one) => one.replace('https://graph.microsoft.com/', '')).filter(Boolean);
    // A token has what is asked for here, of what they have agreed to. It says no more than that.
    const give = (grant: Grant, more: object) => { const one = secret('eyJ0'), scopes = grant.scopes.filter((it) => wants.includes(it)); access.set(one, { grant, until: now() + 3599_000, scopes }); return { token_type: 'Bearer', scope: scopes.filter((it) => it !== 'offline_access').map((it) => (it === 'Mail.Send' ? `https://graph.microsoft.com/${it}` : it)).join(' '), expires_in: 3599, ext_expires_in: 3599, access_token: one, ...(grant.scopes.includes('offline_access') && !behaviour.noRefresh ? { refresh_token: grant.refresh } : {}), ...more }; };
    if (form.get('grant_type') === 'authorization_code') {
      const code = codes.get(form.get('code') ?? '');
      codes.delete(form.get('code') ?? '');
      if (!code) throw no(400, 'invalid_grant', 54005);
      if (code.until < now() || form.get('redirect_uri') !== back || createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== code.challenge) throw no(400, 'invalid_grant', 70000);
      const grant: Grant = { box: code.box, scopes: code.scopes, refresh: secret('0.AR'), over: null };
      grants.push(grant);
      const { tenant, oid, email } = code.box, claims = { aud: CLIENT.id, iss: `https://login.microsoftonline.com/${tenant}/v2.0`, tid: tenant, oid, sub: `pair-${oid}`, preferred_username: email, exp: Math.floor(now() / 1000) + 3600 };
      return give(grant, { id_token: `${Buffer.from('{"alg":"RS256"}').toString('base64url')}.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${secret('sig')}` });
    }
    const said = behaviour.renew.shift();
    if (said === 'cut') throw 'cut';
    if (said) throw Object.assign(new No(said.status, said.error), { codes: said.codes ?? [] });
    const given = form.get('refresh_token'), grant = grants.find((one) => one.refresh === given || (given && one.before === given));
    if (!grant) throw no(400, 'invalid_grant', 9002313);
    if (grant.over !== null) throw no(400, 'invalid_grant', grant.over);
    // Nobody has agreed to one of these.
    if (wants.some((one) => !grant.scopes.includes(one))) throw no(400, 'invalid_grant', 65001);
    // Each renewal brings a new one. The old one is worth nothing any more once the new one was used: before that the answer may have been lost.
    if (grant.refresh === given) { grant.before = given; grant.refresh = secret('0.AR'); }
    return give(grant, {});
  };
  const end = (box: MicrosoftMailbox, code: number) => { for (const one of grants) if (one.box === box) one.over = code; for (const [key, one] of access) if (one.grant.box === box) access.delete(key); };

  // ── Graph ─────────────────────────────────────────────────────
  const etag = (one: Kept) => `W/"CQAAABYA${one.version}"`;
  /** Everything Microsoft can say of a mail. Of that only what is asked for is said. */
  const all = (one: Kept): Record<string, unknown> => {
    const { words, raw } = one, iso = (at: number) => new Date(at).toISOString().replace(/\.\d+Z$/, 'Z'), line = (name: string) => header(raw!, name);
    return {
      id: one.id, changeKey: `CQAAABYA${one.version}`, parentFolderId: one.folder, isRead: one.read, isDraft: one.draft, flag: { flagStatus: one.flag }, receivedDateTime: iso(one.received), createdDateTime: iso(one.created), lastModifiedDateTime: iso(one.modified), sentDateTime: iso(one.received), internetMessageId: one.messageId,
      subject: words ? words.subject : line('Subject') ?? '', ...(words ? { body: words.body } : {}), from: words ? words.from : people(line('From'))[0], toRecipients: words ? words.to : people(line('To')), ccRecipients: words ? words.cc : people(line('Cc')), bccRecipients: words?.bcc ?? [], replyTo: words?.replyTo ?? [], hasAttachments: words ? words.files.some((file) => !file.inline) : /content-disposition:\s*attachment/i.test(Buffer.from(raw!).toString('latin1')),
      // Of our own mail there are no lines of its way.
      ...(raw && !one.draft && one.folder !== null ? { internetMessageHeaders: lines(raw) } : {}),
    };
  };
  const chosen = (one: Kept, query: URLSearchParams): Record<string, unknown> => {
    const it = all(one), names = query.get('$select')?.split(','), wanted = query.get('$expand'), ids = wanted ? [...wanted.matchAll(/id eq '([^']*)'/g)].map((found) => found[1]!) : [], some = ids.flatMap((id) => (id === 'Integer 0x0E08' ? [{ id: 'Integer 0xe08', value: String(boxOf(one)?.size(one) ?? 0) }] : one.marks.has(id) ? [{ id, value: one.marks.get(id)! }] : []));
    return { '@odata.etag': etag(one), ...(names ? { id: it.id, ...Object.fromEntries(names.filter((name) => name in it).map((name) => [name, it[name]])) } : Object.fromEntries(Object.entries(it).filter(([name]) => name !== 'internetMessageHeaders'))), ...(some.length ? { singleValueExtendedProperties: some } : {}) };
  };
  const boxOf = (one: Kept) => [...boxes.values()].find((box) => { try { return box.must(one.id) === one; } catch { return false; } });
  const text = (one: Kept): string => { const { words, raw } = one, file = raw && Buffer.from(raw).toString('utf8'); return `${words ? `${words.subject}\n${words.body.content}` : `${header(raw!, 'Subject')}\n${file}\n${[...file!.matchAll(/\r\n\r\n([A-Za-z0-9+/=\r\n]+)(?:--|$)/g)].map((it) => Buffer.from(it[1]!, 'base64').toString('utf8')).join('\n')}`}`.toLowerCase(); };
  /** The filters that are asked for here, and no others. */
  const filter = (query: string): ((one: Kept) => boolean) => {
    const tests = query.split(/ and (?![^(]*\))/).map((part): ((one: Kept) => boolean) => {
      const mark = /^singleValueExtendedProperties\/any\(ep: ep\/id eq '([^']*)' and ep\/value eq '((?:[^']|'')*)'\)$/.exec(part), time = /^receivedDateTime (ge|lt) (\S+)$/.exec(part), id = /^internetMessageId eq '((?:[^']|'')*)'$/.exec(part), read = /^isRead eq (true|false)$/.exec(part), flag = /^flag\/flagStatus eq '(\w+)'$/.exec(part);
      if (mark) return (one) => one.marks.get(mark[1]!)?.toLowerCase() === mark[2]!.replace(/''/g, "'").toLowerCase();
      if (time) { const at = Date.parse(time[2]!); return (one) => (time[1] === 'ge' ? Math.floor(one.received / 1000) * 1000 >= at : one.received < at); }
      if (id) return (one) => one.messageId === id[1]!.replace(/''/g, "'");
      if (read) return (one) => one.read === (read[1] === 'true');
      if (flag) return (one) => one.flag === flag[1];
      throw new No(400, 'ErrorInvalidUrlQueryFilter', `The query filter contains one or more invalid nodes: ${part}`);
    });
    return (one) => tests.every((test) => test(one));
  };
  /** The language of Microsoft's search, as far as it is spoken here. */
  const search = (query: string): ((one: Kept) => boolean) => {
    if (!/^".*"$/.test(query)) throw new No(400, 'BadRequest', 'Syntax error: the search clause has to stand in quotes.');
    const words = query.slice(1, -1).replace(/\\"/g, '"'), tests = [...words.matchAll(/(NOT )?(?:(\w+)(:|>=|<=))?("[^"]*"|\S+)/g)].filter((one) => one[0] !== 'AND').map(([, not, field, how, value]) => {
      const plain = value!.replace(/"/g, '').toLowerCase(), begins = plain.endsWith('*'), bare = begins ? plain.slice(0, -1) : plain, fits = (where: string) => (begins ? new RegExp(`(^|[^\\p{L}\\p{N}])${bare}`, 'u').test(where) : where.includes(bare));
      const line = (one: Kept, name: string) => (one.words ? JSON.stringify(name === 'from' ? one.words.from : name === 'to' ? one.words.to : one.words.cc) : header(one.raw!, name) ?? '').toLowerCase();
      const test = (one: Kept): boolean => !field ? fits(`${text(one)}\n${line(one, 'from')}`) : field === 'subject' ? fits((one.words?.subject ?? header(one.raw!, 'Subject') ?? '').toLowerCase()) : field === 'from' || field === 'to' || field === 'cc' ? fits(line(one, field)) : field === 'hasAttachments' ? all(one).hasAttachments === true
        : field === 'received' ? (how === '>=' ? one.received >= Date.parse(`${plain} UTC`) : one.received < Date.parse(`${plain} UTC`) + 24 * 60 * MINUTE) : (() => { throw new Error(`the made-up Microsoft does not know ${field} in a search`); })();
      return (one: Kept) => test(one) !== Boolean(not);
    });
    return (one) => tests.every((test) => test(one));
  };
  const list = (asked: Asked, some: Kept[]): object => {
    const { query } = asked, order = query.get('$orderby'), filters = query.get('$filter'), size = Math.min(1000, behaviour.page, Number(query.get('$top') ?? 10)), from = Number(query.get('$skip') ?? 0);
    if (query.get('$search') && (filters || order)) throw new No(400, 'SearchWithOrderBy', 'The query parameter \'$orderBy\' is not supported with \'$search\'.');
    // What the list is sorted by has to stand first in the filter.
    if (order && filters && !filters.startsWith(order.split(' ')[0]!)) throw new No(400, 'InefficientFilter', 'The restriction or sort order is too complex for this operation.');
    if (order === 'lastModifiedDateTime desc') some.sort((a, b) => b.modified - a.modified || b.version - a.version); else if (order && order !== 'receivedDateTime desc') throw new Error(`the made-up Microsoft does not sort by ${order}`);
    const fits = filters ? filter(filters) : query.get('$search') ? search(query.get('$search')!) : () => true, found = some.filter(fits), next = new URLSearchParams(query);
    next.set('$skip', String(from + size));
    return { value: found.slice(from, from + size).map((one) => chosen(one, query)), ...(from + size < found.length ? { '@odata.nextLink': `${at}${asked.path}?${next.toString()}` } : {}) };
  };
  /** The changes of one folder. The first round lists all of it, and its point is from before it began. */
  const delta = (asked: Asked, folder: string): object => {
    const { box, query } = asked, wants = Number(/odata\.maxpagesize=(\d+)/.exec(String(asked.headers.prefer ?? ''))?.[1] ?? 10), size = Math.min(wants, behaviour.page), way = `${at}/v1.0/me/mailFolders('${encodeURIComponent(folder)}')/messages/delta`;
    const point = query.get('$deltatoken'), skip = query.get('$skiptoken'), shown = query.get('$select') ?? '';
    const lost = () => new No(410, 'syncStateNotFound', 'The sync state generation is not found; generation of a new sync state is required.');
    if (point) {
      const [n = '', select = ''] = Buffer.from(point, 'base64url').toString().split(' ');
      if (Number(n) < box.oldest || !n) throw lost();
      const notes = box.since(folder, Number(n)), ids = [...new Set(notes.map((one) => one.id))];
      if (ids.length > size) { const last = notes.findIndex((one) => one.id === ids[size]); return { value: tell(box, folder, ids.slice(0, size), notes, select), '@odata.nextLink': `${way}?$deltatoken=${Buffer.from(`${notes[last]!.n - 1} ${select}`).toString('base64url')}` }; }
      return { value: tell(box, folder, ids, notes, select), '@odata.deltaLink': `${way}?$deltatoken=${Buffer.from(`${box.n} ${select}`).toString('base64url')}` };
    }
    // A token names a place in the list, so the same question has the same answer, however often it is asked.
    const walk = skip ? box.walks.get(skip) : { folder, ids: box.newest().filter((one) => one.folder === folder).map((one) => one.id), n: box.n, select: shown };
    if (!walk) throw lost();
    const value = walk.ids.slice(0, size).map((id) => { try { const one = box.must(id); if (one.folder === folder) return chosen(one, new URLSearchParams({ $select: walk.select })); } catch { /* Gone. */ } return { id, '@removed': { reason: 'deleted' } }; });
    if (walk.ids.length > size) { const key = `s${randomBytes(12).toString('base64url')}`; box.walks.set(key, { ...walk, ids: walk.ids.slice(size) }); return { value, '@odata.nextLink': `${way}?$skiptoken=${key}` }; }
    return { value, '@odata.deltaLink': `${way}?$deltatoken=${Buffer.from(`${walk.n} ${walk.select}`).toString('base64url')}` };
  };
  const tell = (box: MicrosoftMailbox, folder: string, ids: string[], notes: { id: string; onlyRead: boolean }[], select: string) => ids.map((id) => {
    let one: Kept;
    try { one = box.must(id); } catch { return { id, '@removed': { reason: 'deleted' } }; }
    if (one.folder !== folder) return { id, '@removed': { reason: 'deleted' } };
    return behaviour.tellsLittle && notes.filter((it) => it.id === id).every((it) => it.onlyRead) ? { id, isRead: one.read } : chosen(one, new URLSearchParams({ $select: select }));
  });

  const wordsOf = (given: Record<string, any>): Words => ({ subject: given.subject ?? '', body: given.body ?? { contentType: 'text', content: '' }, to: given.toRecipients ?? [], cc: given.ccRecipients ?? [], bcc: given.bccRecipients ?? [], from: given.from ?? null, replyTo: given.replyTo ?? [], headers: given.internetMessageHeaders ?? [], files: (given.attachments ?? []).map(fileOf) });
  const fileOf = (one: Record<string, any>): File => { if (one['@odata.type'] !== '#microsoft.graph.fileAttachment') throw new No(400, 'BadRequest', 'What kind of file is this?'); const bytes = Buffer.from(one.contentBytes, 'base64'); if (bytes.length >= 3 * MB) throw new No(413, 'ErrorAttachmentSizeLimitExceeded', 'The attachment is too large for one request.'); return { name: one.name, type: one.contentType ?? 'application/octet-stream', cid: one.contentId ?? null, inline: one.isInline === true, bytes }; };
  const mark = (one: Kept, some: { id: string; value: string }[] = []) => { for (const { id, value } of some) one.marks.set(id, value); };
  const fits = (box: MicrosoftMailbox, one: Kept) => { if (box.size(one) > box.largest) throw new No(400, 'ErrorMessageSizeExceeded', 'The message exceeds the maximum supported size.'); };
  const folderOf = (box: MicrosoftMailbox, name: string): string => (box.folders.has(name) ? name : name === box.root || name === box.hidden ? name : box.known(name));

  /** The name of a call, and what it does. */
  const route = (asked: Asked): { name: string; run(): Answer | Promise<Answer> } => {
    // Links that Microsoft gives have the folder in brackets.
    const { method, query, box } = asked, parts = asked.path.replace('/v1.0/me', '').replace(/mailFolders\('([^']*)'\)/, 'mailFolders/$1').split('/').filter(Boolean).map(decodeURIComponent), [what = '', id, deed, more, last] = parts, json = () => JSON.parse(asked.body.toString() || '{}') as Record<string, any>;
    const ok = (body: object, status = 200): Answer => ({ status, body }), on = `${method} ${[what, id === undefined ? '' : ':id', deed, more, last].filter(Boolean).join('/')}`, mail = () => box.must(id!), allowed = () => { if (!asked.scopes?.includes(SETTINGS)) throw new No(403, 'ErrorAccessDenied', 'Access is denied. Check credentials and try again.'); }, draft = () => { const one = mail(); if (!one.draft) throw new No(400, 'ErrorInvalidPropertySet', 'This can only be done to a draft.'); return one; };
    const seen = (one: Kept) => { const sick = behaviour.sick.get(one.id); if (behaviour.mailsAway || sick === 'always') throw new No(500, 'ErrorInternalServerError', 'An internal server error occurred.'); return sick; };
    const folderSaid = (one: Folder) => ({ id: one.id, displayName: one.name, parentFolderId: one.parent, childFolderCount: [...box.folders.values()].filter((it) => it.parent === one.id).length, totalItemCount: box.newest().filter((it) => it.folder === one.id).length, unreadItemCount: box.newest().filter((it) => it.folder === one.id && !it.read).length, isHidden: false });
    const childrenOf = (parent: string) => { const some = [...box.folders.values()].filter((one) => one.parent === parent), size = Math.min(behaviour.page, Number(query.get('$top') ?? 10)), from = Number(query.get('$skip') ?? 0), next = new URLSearchParams(query); next.set('$skip', String(from + size)); return { value: some.slice(from, from + size).map(folderSaid), ...(from + size < some.length ? { '@odata.nextLink': `${at}${asked.path}?${next.toString()}` } : {}) }; };
    const makeIn = (parent: string) => { const { displayName } = json(); if ([...box.folders.values()].some((one) => one.parent === parent && one.name.toLowerCase() === String(displayName).toLowerCase())) throw new No(409, 'ErrorFolderExists', 'A folder with the specified name already exists.'); return ok(folderSaid(box.folders.get(box.makeFolder(displayName, parent))!), 201); };
    switch (on) {
      case 'GET ': return { name: 'me', run: () => { const names = query.get('$select')?.split(',') ?? []; if (names.includes('proxyAddresses') && box.tenant === PERSONAL) throw new No(400, 'BadRequest', "Property 'proxyAddresses' is not supported for this account."); const it: Record<string, unknown> = { id: box.oid, displayName: box.name, mail: box.email, userPrincipalName: box.email, proxyAddresses: [...box.aliases.map((one) => `smtp:${one}`), `SMTP:${box.email}`] }; return ok(Object.fromEntries(names.map((name) => [name, it[name]]))); } };
      case 'POST getMailTips': return { name: 'getMailTips', run: () => { if (!box.saysLargest) throw new No(400, 'BadRequest', 'Not here.'); return ok({ value: [{ emailAddress: { address: json().EmailAddresses[0] }, maxMessageSize: box.largest }] }); } };
      case 'GET mailboxSettings/:id': return { name: 'settings.get', run: () => { allowed(); return ok({ ...box.replies }); } };
      case 'PATCH mailboxSettings': return { name: 'settings.update', run: () => {
        allowed();
        const { automaticRepliesSetting: next } = json() as { automaticRepliesSetting: Partial<typeof box.replies> }, start = Date.parse(`${(next.scheduledStartDateTime ?? box.replies.scheduledStartDateTime).dateTime.slice(0, 19)}Z`), end = Date.parse(`${(next.scheduledEndDateTime ?? box.replies.scheduledEndDateTime).dateTime.slice(0, 19)}Z`);
        if (next.status === 'scheduled' && !(end > start)) throw new No(400, 'ErrorInvalidArgument', 'The end time must be after the start time.');
        // It writes the words anew.
        Object.assign(box.replies, next, ...(['internalReplyMessage', 'externalReplyMessage'] as const).flatMap((name) => (next[name] ? [{ [name]: next[name].replace(/^<html><body>/, '<html>\n<body>\n').replace(/<\/body><\/html>$/, '\n</body>\n</html>\n') }] : [])));
        return ok({ automaticRepliesSetting: { ...box.replies } });
      } };
      case 'GET mailFolders': return { name: 'folders.list', run: () => ok(childrenOf(box.root)) };
      case 'GET mailFolders/:id': return { name: 'folders.get', run: () => { const its = folderOf(box, id!); return ok(folderSaid(box.folders.get(its) ?? { id: its, name: 'Oberste Ebene', parent: '' })); } };
      case 'GET mailFolders/:id/childFolders': return { name: 'folders.children', run: () => ok(childrenOf(folderOf(box, id!))) };
      case 'POST mailFolders': return { name: 'folders.create', run: () => makeIn(box.root) };
      case 'POST mailFolders/:id/childFolders': return { name: 'folders.create', run: () => makeIn(folderOf(box, id!)) };
      case 'PATCH mailFolders/:id': return { name: 'folders.update', run: () => { const one = box.folders.get(id!); if (!one) throw missing(); box.renameFolder(one.id, json().displayName); return ok(folderSaid(one)); } };
      case 'POST mailFolders/:id/move': return { name: 'folders.move', run: () => { const one = box.folders.get(id!), to = folderOf(box, json().destinationId); if (!one) throw missing(); if ([...box.folders.values()].some((it) => it.parent === to && it.id !== one.id && it.name === one.name)) throw new No(409, 'ErrorFolderExists', 'A folder with the specified name already exists.'); box.moveFolder(one.id, to); return ok(folderSaid(one), 201); } };
      case 'DELETE mailFolders/:id': return { name: 'folders.delete', run: () => { if (!box.folders.has(id!)) throw missing(); box.dropFolder(id!); return { status: 204 }; } };
      case 'GET mailFolders/:id/messages': return { name: 'messages.list', run: () => ok(list(asked, box.newest().filter((one) => one.folder === folderOf(box, id!)))) };
      case 'GET mailFolders/:id/messages/delta': return { name: 'messages.delta', run: () => ok(delta(asked, folderOf(box, id!))) };
      case 'GET messages': return { name: 'messages.list', run: () => ok(list(asked, box.newest().filter((one) => box.folders.has(one.folder)))) };
      case 'GET messages/:id': return { name: 'messages.get', run: () => { const one = mail(), sick = seen(one); if (sick === 'all' && query.get('$select')?.includes('subject')) throw new No(500, 'ErrorInternalServerError', 'An internal server error occurred.'); return ok(chosen(one, query)); } };
      case 'GET messages/:id/$value': return { name: 'messages.value', run: async () => { const one = mail(); if (seen(one)) throw new No(500, 'ErrorInternalServerError', 'An internal server error occurred.'); return { status: 200, raw: await box.write(one) }; } };
      case 'PATCH messages/:id': return { name: 'messages.update', run: () => {
        const given = json(), one = 'internetMessageId' in given || 'singleValueExtendedProperties' in given ? draft() : mail();
        if (asked.headers['if-match'] && asked.headers['if-match'] !== etag(one)) throw new No(412, 'ErrorIrresolvableConflict', 'The change key does not match.');
        mark(one, given.singleValueExtendedProperties);
        box.change(one, { ...(given.isRead === undefined ? {} : { read: given.isRead }), ...(given.flag ? { flag: given.flag.flagStatus } : {}), ...(given.internetMessageId ? { messageId: given.internetMessageId } : {}) });
        return ok(chosen(one, query));
      } };
      case 'DELETE messages/:id': return { name: 'messages.delete', run: () => { const one = mail(); if (one.folder === box.hidden) throw missing(); if (asked.headers['if-match'] && asked.headers['if-match'] !== etag(one)) throw new No(412, 'ErrorIrresolvableConflict', 'The change key does not match.'); box.removeElsewhere(one.id); return { status: 204 }; } };
      case 'POST messages/:id/move': return { name: 'messages.move', run: () => { const one = mail(), to = folderOf(box, json().destinationId); if (to !== one.folder) box.move(one, to); return ok(chosen(one, query), 201); } };
      case 'POST messages': return { name: 'messages.create', run: () => {
        let one: Kept;
        if (asked.type.startsWith('text/plain')) {
          const raw = new Uint8Array(Buffer.from(asked.body.toString(), 'base64'));
          if (!/^[A-Za-z0-9+/=\s]+$/.test(asked.body.toString()) || !header(raw, 'From')) throw new No(400, 'ErrorMimeContentInvalidBase64String', 'Invalid base64 string for MIME content.');
          one = box.must(box.put({ raw: behaviour.losesLines ? without(without(raw, 'X-Deft-Mail-Operation'), 'X-Deft-Mail-Draft') : raw, folder: box.known('drafts'), read: true, draft: true }));
        } else {
          const given = json();
          if ((given.internetMessageHeaders ?? []).some((it: { name: string }) => !/^x-/i.test(it.name))) throw new No(400, 'InvalidInternetMessageHeader', 'The internet message header name should start with \'x-\' or \'X-\'.');
          if ((given.internetMessageHeaders ?? []).length > 5) throw new No(400, 'InvalidInternetMessageHeaderCollection', 'Maximum number of headers in one message should be less than or equal to 5.');
          one = box.must(box.put({ words: wordsOf(given), folder: box.known('drafts'), read: true, draft: true, ...(given.internetMessageId ? { messageId: given.internetMessageId } : {}) }));
          mark(one, given.singleValueExtendedProperties);
        }
        if (behaviour.ownMessageIds === 'put') one.messageId = `<${randomBytes(10).toString('hex')}@made-up.prod.outlook.example>`;
        try { fits(box, one); } catch (error) { box.destroy(one.id); throw error; }
        return ok(chosen(one, query), 201);
      } };
      case 'GET messages/:id/attachments': return { name: 'attachments.list', run: () => { const from = Number(query.get('$skip') ?? 0), all = mail().words?.files ?? [], to = from + behaviour.page; return ok({ value: all.slice(from, to).map(({ name }) => ({ id: randomUUID(), name })), ...(to < all.length ? { '@odata.nextLink': `${at}${asked.path}?$select=name&$skip=${to}` } : {}) }); } };
      case 'POST messages/:id/attachments': return { name: 'attachments.create', run: () => { const one = draft(); one.words!.files.push(fileOf(json())); try { fits(box, one); } catch (error) { one.words!.files.pop(); throw error; } box.change(one, {}); return ok({ id: randomUUID() }, 201); } };
      case 'POST messages/:id/attachments/createUploadSession': return { name: 'attachments.session', run: () => {
        const one = draft(), { AttachmentItem: it } = json(), key = secret('upload');
        if (it.size > 150 * MB || box.size(one) + Math.ceil(it.size / 3) * 4 > box.largest) throw new No(413, 'ErrorAttachmentSizeLimitExceeded', 'The attachment size exceeds the maximum of the mailbox.');
        uploads.set(key, { box, id: one.id, file: { name: it.name, type: it.contentType ?? 'application/octet-stream', cid: it.contentId ?? null, inline: it.isInline === true, bytes: Buffer.alloc(0) }, size: it.size, got: [] });
        return ok({ uploadUrl: `${at}/api/v2.0/AttachmentSessions('${key}')?authtoken=${key}`, expirationDateTime: new Date(now() + 60 * MINUTE).toISOString(), nextExpectedRanges: ['0-'] }, 201);
      } };
      case 'POST messages/:id/send': return { name: 'messages.send', run: async () => {
        const one = draft(), to = box.everybody(one), from = (one.words ? one.words.from?.emailAddress.address : people(header(one.raw!, 'From'))[0]?.emailAddress.address) ?? box.email;
        if (!to.length) throw new No(400, 'ErrorInvalidRecipients', 'At least one recipient is not valid.');
        if (to.some((email) => !can(email))) throw new No(400, 'ErrorInvalidRecipients', 'At least one recipient is not valid.');
        if (![box.email, ...box.aliases].some((email) => email.toLowerCase() === from.toLowerCase())) throw new No(403, 'ErrorSendAsDenied', 'The user account which was used to submit this request does not have the right to send mail on behalf of the specified sending account.');
        const go = () => box.send(one, now(), { ownMessageId: behaviour.ownMessageIds === 'sent' });
        if (behaviour.slowSendMs) setTimeout(() => { void go(); }, behaviour.slowSendMs); else await go();
        return { status: 202 };
      } };
    }
    throw new Error(`the made-up Microsoft does not know ${on}`);
  };

  const wrong = (error: No): Answer => ({ status: error.status, headers: error.headers, body: { error: { code: error.code, message: error.message, innerError: { date: new Date().toISOString(), 'request-id': randomUUID() } } } });
  const call = async (asked: Asked): Promise<Answer> => {
    try {
      const { name, run } = route(asked), at = now();
      await behaviour.meanwhile?.(name, asked.query);
      if (!/IdType="ImmutableId"/.test(String(asked.headers.prefer ?? '')) && name !== 'me') throw new Error(`${name} was asked without names that stay`);
      if (behaviour.away) throw new No(503, 'ServiceUnavailable', 'The service is not available.');
      if (!asked.box.hasMailbox && name !== 'me') throw new No(404, 'MailboxNotEnabledForRESTAPI', 'The mailbox is either inactive, soft-deleted, or is hosted on-premise.');
      if (asked.body.length > REQUEST) throw new No(413, 'RequestEntityTooLarge', 'The request is too large.');
      if (behaviour.counts && asked.box.calls.filter((one) => one.at > at - 10 * MINUTE).length >= LIMIT) { most.refused++; throw new No(429, 'ApplicationThrottled', 'Application is over its request limit.', { 'Retry-After': '30' }); }
      asked.box.calls.push({ name, at });
      const said = behaviour.say.findIndex((one) => !one.on || one.on.test(name));
      if (said >= 0) { const [one] = behaviour.say.splice(said, 1); if (one!.done) await run(); throw new No(one!.status, one!.code ?? 'ErrorInternalServerError', one!.message ?? 'An error.', one!.headers); }
      return await run();
    } catch (error) { if (!(error instanceof No)) throw error; return wrong(error); }
  };
  const upload = (request: IncomingMessage, key: string, body: Buffer): Answer => {
    const one = uploads.get(key), range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(request.headers['content-range'] ?? ''));
    if (!one) return wrong(new No(404, 'ErrorItemNotFound', 'No such upload.'));
    if (request.headers.authorization) return wrong(new No(401, 'InvalidAuthenticationToken', 'This address wants no other token.'));
    const have = one.got.reduce((sum, piece) => sum + piece.length, 0);
    if (!range || Number(range[1]) !== have || Number(range[2]) !== have + body.length - 1 || Number(range[3]) !== one.size || body.length > REQUEST) return wrong(new No(416, 'ErrorInvalidRange', 'The specified byte range is invalid.'));
    one.got.push(body);
    if (have + body.length < one.size) return { status: 200, body: { ExpirationDateTime: '', nextExpectedRanges: [String(have + body.length)] } };
    if (behaviour.neverWhole) return { status: 200, body: {} };
    uploads.delete(key);
    try { const mail = one.box.must(one.id); mail.words!.files.push({ ...one.file, bytes: Buffer.concat(one.got) }); one.box.change(mail, {}); } catch (error) { if (error instanceof No) return wrong(error); throw error; }
    return { status: 201, headers: { Location: `${at}/api/v2.0/Attachments('x')` } };
  };

  const server = createServer((request, response) => { void serve(request, response).catch((error: unknown) => { console.error(`made-up Microsoft: ${String((error as Error)?.stack ?? error)}`); if (!response.headersSent) response.writeHead(500); response.end(); }); });
  const serve = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = new URL(request.url!, 'http://microsoft.example'), path = url.pathname, method = request.method!, chunks: Buffer[] = [], signs = path.startsWith('/common/');
    const json = (status: number, body: object | null, headers: Record<string, string> = {}) => { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers }); response.end(body ? JSON.stringify(body) : ''); };
    const broken = signs ? -1 : behaviour.cut.findIndex((one) => !one.on || one.on.test(`${method} ${path}`)), cut = broken >= 0 ? behaviour.cut.splice(broken, 1)[0]!.how : null;
    if (cut === 'before') { request.socket.destroy(); return; }
    try { for await (const chunk of request) chunks.push(chunk as Buffer); } catch { return; }
    const body = Buffer.concat(chunks);
    if (path === '/common/oauth2/v2.0/authorize' && !url.searchParams.has('as') && !url.searchParams.has('deny')) { response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); response.end(agreement(url)); return; }
    if (path === '/common/oauth2/v2.0/authorize') { const answer = authorize(url.searchParams); if ('error' in answer) return json(400, answer); response.writeHead(302, { Location: answer.to }); response.end(); return; }
    if (path === '/common/oauth2/v2.0/token') {
      const form = new URLSearchParams(body.toString());
      heard.push({ method, path, form });
      if (behaviour.slowRenewMs && form.get('grant_type') === 'refresh_token') await new Promise((done) => setTimeout(done, behaviour.slowRenewMs));
      try { return json(200, token(form)); }
      catch (error) { if (error === 'cut') { request.socket.destroy(); return; } if (!(error instanceof No)) throw error; const codes = (error as { codes?: number[] }).codes ?? []; return json(error.status, { error: error.code, error_description: `AADSTS${codes[0] ?? 0}: No. ${form.get('refresh_token') ?? ''}`, error_codes: codes, timestamp: '', trace_id: randomUUID(), correlation_id: randomUUID() }); }
    }
    heard.push({ method, path });
    const piece = /^\/api\/v2\.0\/AttachmentSessions\('([^']+)'\)$/.exec(path)?.[1], held = access.get(/^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1] ?? '');
    if (!piece && (!held || held.until < now() || held.grant.over !== null)) return json(401, { error: { code: 'InvalidAuthenticationToken', message: 'Lifetime validation failed, the token is expired.', innerError: {} } });
    if (!piece && !SCOPES.every((one) => held!.scopes.includes(one))) return json(403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied. Check credentials and try again.' } });
    if (++running > AT_ONCE && behaviour.counts) { running--; most.refused++; return json(429, { error: { code: 'ApplicationThrottled', message: 'Application is over its MailboxConcurrency limit.' } }, { 'Retry-After': '1' }); }
    most.atOnce = Math.max(most.atOnce, running);
    try {
      if (behaviour.slowMs) await new Promise((done) => setTimeout(done, behaviour.slowMs));
      const lose = behaviour.loseSendAnswer && /\/send$/.test(path), answer = piece ? upload(request, piece, body) : await call({ method, path, query: url.searchParams, type: request.headers['content-type'] ?? '', headers: request.headers, body, box: held!.grant.box, scopes: held!.scopes });
      if (cut === 'after' || lose) { if (lose) behaviour.loseSendAnswer = false; request.socket.destroy(); return; }
      if (behaviour.hold?.on.test(`${method} ${path}`)) { const { then } = behaviour.hold; behaviour.hold = null; then(); return; }
      const text = answer.raw ? Buffer.from(answer.raw) : Buffer.from(answer.body ? JSON.stringify(answer.body) : ''), type = answer.raw ? 'text/plain' : 'application/json';
      if (cut === 'middle' && text.length) { response.writeHead(answer.status, { 'Content-Type': type, 'Content-Length': String(text.length) }); response.write(text.subarray(0, text.length / 2)); setTimeout(() => request.socket.destroy(), 5); return; }
      // Of a mail Microsoft does not say how long it is.
      response.writeHead(answer.status, { ...(text.length ? { 'Content-Type': type } : {}), ...answer.headers });
      response.end(text);
    } finally { running--; }
  };
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url: at, boxes, grants, behaviour, heard, most, secrets,
    /** How many requests it is working on. */
    get running() { return running; },
    /** What stands in the settings of our server. */
    config: { id: CLIENT.id, secret: isPublic ? null : CLIENT.secret, at },
    /** Somebody with a Microsoft account. */
    account(email: string, name = '', more: { personal?: boolean; archive?: boolean; folders?: string[] } = {}): MicrosoftMailbox { const box = new MicrosoftMailbox(email, name, more); boxes.set(email, box); for (const one of more.folders ?? []) box.makeFolder(one); return box; },
    /** The person agrees on Microsoft's page. Gives the address the browser is sent back to. `without`: a permission that does not come along. */
    async agree(goTo: string, as: string, { without: taken = [], deny = false }: { without?: string[]; deny?: boolean } = {}): Promise<URL> {
      const asked = new URL(goTo);
      asked.searchParams.set('as', as);
      for (const one of taken) asked.searchParams.append('without', one);
      if (deny) asked.searchParams.set('deny', '1');
      const answer = await fetch(asked, { redirect: 'manual' });
      if (answer.status !== 302) throw new Error(`Microsoft did not agree: ${await answer.text()}`);
      return new URL(answer.headers.get('location')!);
    },
    /** A sign-in without the page, for tests of the provider alone. */
    grant(email: string, scopes = [...SCOPES, 'offline_access', 'openid', 'profile']): string { const one: Grant = { box: boxes.get(email)!, scopes, refresh: secret('0.AR'), over: null }; grants.push(one); return one.refresh; },
    /** The person takes the permission away in their account there, or changes the password. The number is what Microsoft says then. */
    takeAway(email: string, code = 50173): void { end(boxes.get(email)!, code); },
    /** Access tokens end, as they do after an hour. */
    old(): void { access.clear(); },
    stop: () => new Promise<void>((done) => { server.close(() => done()); server.closeAllConnections(); }),
  };
}
