/**
 * A made-up mailbox in memory, behind the same contract as the real ones. Tests and `npm run dev` use it; a normal server does not open it.
 * `FakeMailbox` is the world outside: it delivers mail, changes mail from another program, and misbehaves when it is told to.
 */
import { randomUUID } from 'node:crypto';
import type { Address, Away, Place } from '../../../shared/types.ts';
import type { OpenProvider } from '../../http.ts';
import { NotAllowed, SignedOut, SlowDown, type Change, type ChangeResult, type FrozenMail, type MailProvider, type Ref, type RemoteChange, type RemoteMessage, type SendResult } from '../provider.ts';

export type FakeMail = {
  from?: Address; to?: Address[]; cc?: Address[]; subject?: string; text?: string; html?: string; at?: number;
  /** Left out: one is made. Null: the mail has none. */
  messageId?: string | null; answers?: string[]; headers?: Record<string, string>;
  place?: Exclude<Place, 'snoozed'>; labels?: string[]; unread?: boolean; starred?: boolean; raw?: Uint8Array; threadRef?: string;
};
type Kept = { key: number; ref: Ref; place: Place; labels: string[]; unread: boolean; starred: boolean; at: number; raw: Uint8Array; threadRef: string };
type Verdict = 'accepted' | 'refused' | 'unsure';
export type FakeOptions = {
  email: string; name?: string; sendAs?: Address[]; labels?: { ref: string; name: string; color: string | null }[];
  /**
   * `labels`: like Gmail. A mail keeps its ref when it moves, has a thread id, and the provider files the Sent copy.
   * `folders`: like IMAP. A mail gets a new ref when it moves, threads have no id, and we file the Sent copy. A draft takes the place of the one before only when both have the same name in their head.
   */
  style?: 'labels' | 'folders';
  /** Its clock, for what comes in without a time. */
  now?: () => number;
};

const line = (value: string) => (/^[\x20-\x7e]*$/.test(value) ? value : `=?utf-8?B?${Buffer.from(value).toString('base64')}?=`);
const person = ({ name, email }: Address) => (name ? `${/^[\w ]+$/.test(name) ? name : /^[\x20-\x7e]*$/.test(name) ? `"${name.replace(/["\\]/g, '\\$&')}"` : line(name)} <${email}>` : email);
/** A plain, correct mail. */
export function mime(mail: FakeMail & { to: Address[]; from: Address; at: number }): Uint8Array {
  const headers: [string, string | null | undefined][] = [
    ['Message-ID', mail.messageId === null ? null : `<${mail.messageId ?? `${randomUUID()}@made-up.example`}>`], ['Date', new Date(mail.at).toUTCString().replace('GMT', '+0000')],
    ['From', person(mail.from)], ['To', mail.to.map(person).join(', ')], ['Cc', mail.cc?.map(person).join(', ')], ['Subject', line(mail.subject ?? '')],
    ['In-Reply-To', mail.answers?.length ? `<${mail.answers.at(-1)}>` : null], ['References', mail.answers?.map((id) => `<${id}>`).join(' ')],
    ...Object.entries(mail.headers ?? {}), ['MIME-Version', '1.0'],
  ];
  const part = (type: string, text: string) => `Content-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(text).toString('base64').replace(/.{76}/g, '$&\r\n')}\r\n`;
  const text = mail.text ?? '';
  const body = mail.html === undefined ? part('text/plain', text)
    : `Content-Type: multipart/alternative; boundary="made-up"\r\n\r\n--made-up\r\n${part('text/plain', text)}--made-up\r\n${part('text/html', mail.html)}--made-up--\r\n`;
  return new TextEncoder().encode(`${headers.filter(([, value]) => value).map(([name, value]) => `${name}: ${value}\r\n`).join('')}${body}`);
}
const DRAFT = 'X-Deft-Mail-Draft';
const headOf = (raw: Uint8Array) => Buffer.from(raw).toString('latin1').split(/\r?\n\r?\n/, 1)[0]!.replace(/\r?\n[ \t]+/g, ' ');
const header = (raw: Uint8Array, name: string) => new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(headOf(raw))?.[1]?.trim() ?? null;

export class FakeMailbox {
  readonly options: Required<FakeOptions>;
  /** Every mail that truly left, with the people it reached. What a test counts to see that nothing goes twice. */
  readonly went: { operation: string; draft: string; messageId: string; to: string[]; wire: Uint8Array }[] = [];
  readonly drafts = new Map<Ref, Uint8Array>();
  /** The versions of each draft that were seen, as at Gmail: a draft that was changed where it lies has another ref, with a number behind its place. */
  readonly #versions = new Map<Ref, { raw: Uint8Array; number: number }>();
  /** How often each method was called. */
  readonly calls: Record<string, number> = {};
  /** How it misbehaves. Every one can be changed at any time. */
  readonly behaviour = {
    /** Every call takes this long. */
    slowMs: 0,
    /** The next calls break: `before` nothing was done yet, `after` it was done and only the answer is lost. */
    cut: [] as ('before' | 'after')[],
    /** The next calls are asked to wait this long. */
    slowDown: [] as number[],
    signedOut: false,
    /** What the mail server says about single people. Everybody else is accepted. */
    people: {} as Record<string, Verdict>,
    /** The mail goes out, the answer never comes. */
    loseSendAnswer: false,
    /** The provider should file a copy in Sent and does not, or does not take ours. */
    noSentCopy: false,
    /** Looking in Sent gives no usable answer. */
    cannotSearchSent: false,
    /** The mail server does not know SMTPUTF8: addresses in other letters are refused before anything leaves. */
    plainLettersOnly: false,
    /** Reading works, and the server that sends refuses the sign-in. */
    sendingOut: false,
    /** The person has not allowed us to change the automatic reply. */
    awayAsks: false,
    /** The largest mail it says it takes. */
    largest: null as number | null,
    /** Its own copy in Sent leaves the Bcc people out. */
    hidesBcc: false,
    /** Of mails with these words in their head it gives nothing but the head, however often it is asked. With `marks` not even that. */
    keepsBack: null as { words: string; marks?: boolean } | null,
  };
  /** Its automatic reply, as somebody has set it. */
  away: Away = { on: false, from: null, until: null, text: '', outside: null, who: 'everybody' };
  readonly #mails = new Map<number, Kept>();
  #log: { seq: number; key: number; change: RemoteChange['is']; ref: Ref }[] = [];
  #next = 1; #seq = 0; #life = 1;
  readonly #folderLife = new Map<string, number>();
  readonly #wakes = new Set<() => void>();

  constructor(options: FakeOptions) { this.options = { name: '', style: 'labels', sendAs: [{ name: options.name ?? '', email: options.email }], labels: [], now: Date.now, ...options }; }

  // ── The world outside ─────────────────────────────────────────
  deliver(mail: FakeMail = {}): Ref {
    const at = mail.at ?? this.options.now(), place = mail.place ?? 'inbox', me = { name: this.options.name, email: this.options.email }, other = { name: 'Ines Duarte', email: 'ines@northwind.example' };
    const raw = mail.raw ?? mime({ ...mail, at, from: mail.from ?? (place === 'sent' ? me : other), to: mail.to ?? [place === 'sent' ? other : me] });
    const key = this.#next++;
    // An answer goes to the thread of any mail it names, and otherwise the first name in it begins one.
    const named = [...`${header(raw, 'References') ?? ''} ${header(raw, 'In-Reply-To') ?? ''}`.matchAll(/<([^>]+)>/g)].map((one) => one[1]!), root = named[0] ?? /<([^>]+)>/.exec(header(raw, 'Message-ID') ?? '')?.[1] ?? String(key);
    const answered = named.length ? [...this.#mails.values()].find((one) => named.includes(header(one.raw, 'Message-ID')?.replace(/[<>]/g, '') ?? '')) : undefined;
    const kept: Kept = { key, ref: '', place, labels: mail.labels ?? [], unread: mail.unread ?? place !== 'sent', starred: mail.starred ?? false, at, raw, threadRef: mail.threadRef ?? answered?.threadRef ?? `thread:${root}` };
    kept.ref = this.#refOf(kept);
    this.#mails.set(key, kept);
    this.#note(kept, 'new');
    return kept.ref;
  }
  /** A second, exactly equal copy of a mail, as when it was sent to two of our addresses. */
  copy(ref: Ref, place?: Exclude<Place, 'snoozed'>): Ref { const one = this.#must(ref); return this.deliver({ raw: one.raw, at: one.at, place: place ?? one.place as Exclude<Place, 'snoozed'>, unread: one.unread, threadRef: one.threadRef }); }
  /** The person did something in another mail program. Gives the ref the mail has now. */
  elsewhere(ref: Ref, change: Change): Ref { return this.#change(this.#must(ref), change); }
  removeElsewhere(ref: Ref): void { const one = this.#must(ref); this.#mails.delete(one.key); this.#note(one, 'gone'); }
  /** Every mail in this place gets a new ref, as when an IMAP server gives a folder a new UIDVALIDITY. Nobody is told. */
  resetFolder(place: Place): void {
    this.#folderLife.set(place, (this.#folderLife.get(place) ?? 1) + 1);
    for (const one of this.#mails.values()) if (one.place === place) one.ref = this.#refOf(one);
    this.loseState();
  }
  /** It forgets what has changed. The next question about changes is answered with `lost`. */
  loseState(): void { this.#life++; this.#log = []; }
  /** The mails as they are now, the newest first. */
  mails(place?: Place): (Omit<Kept, 'key'> & { messageId: string | null })[] {
    return this.#newest().filter((one) => !place || one.place === place).map(({ key: _, ...one }) => ({ ...one, messageId: header(one.raw, 'Message-ID')?.replace(/[<>]/g, '') ?? null }));
  }

  // ── Behind the contract ───────────────────────────────────────
  open(): MailProvider {
    const { options, behaviour } = this, folders = options.style === 'folders', newest = () => this.#newest();
    /** One call over the line: slow, broken, signed out, or asked to wait, as it was told. */
    const call = async <T>(name: string, signal: AbortSignal | null, work: () => T): Promise<T> => {
      this.calls[name] = (this.calls[name] ?? 0) + 1;
      signal?.throwIfAborted();
      if (behaviour.slowMs) await new Promise<void>((done, fail) => {
        const timer = setTimeout(done, behaviour.slowMs);
        signal?.addEventListener('abort', () => { clearTimeout(timer); fail(signal.reason as Error); }, { once: true });
      });
      if (behaviour.signedOut) throw new SignedOut(`${options.email} is signed out.`, 'Sign in to this mailbox again.');
      const wait = behaviour.slowDown.shift();
      if (wait !== undefined) throw new SlowDown(wait);
      const cut = behaviour.cut.shift();
      if (cut === 'before') throw new Error('the line was cut');
      const answer = work();
      if (cut === 'after') throw new Error('the line was cut');
      return answer;
    };
    const send = (mail: FrozenMail): SendResult => {
      if (behaviour.sendingOut) return { is: 'nothing-went', code: 'signed-out', text: 'The server for outgoing mail did not take this password.', fix: 'Sign in to this mailbox again.', later: false };
      if (behaviour.largest !== null && mail.wire.length > behaviour.largest) return { is: 'nothing-went', code: 'too-big', text: 'This mail is too big for your mail server.', fix: 'Take out a file, or send it as a link.', later: false };
      if (mail.utf8 && behaviour.plainLettersOnly) return { is: 'nothing-went', code: 'no-utf8', text: 'Your mail server only knows addresses in plain letters.', fix: 'Use another address of this person.', later: false };
      const people = mail.to.map((email) => ({ email, is: behaviour.people[email] ?? 'accepted' as Verdict }));
      // `unsure` people got it here: that is the worse of the two cases, and the one a test must be able to see.
      const reached = people.filter((one) => one.is !== 'refused').map((one) => one.email);
      let ref: Ref | null = null;
      if (reached.length) {
        this.went.push({ operation: mail.operation, draft: mail.draft, messageId: mail.messageId, to: reached, wire: mail.wire });
        if (!folders && !behaviour.noSentCopy) ref = this.deliver({ raw: behaviour.hidesBcc ? mail.wire : mail.copy, place: 'sent', ...(mail.thread.threadRef ? { threadRef: mail.thread.threadRef } : {}) });
      }
      if (behaviour.loseSendAnswer) return lost(mail);
      return { is: 'answered', ref, people: people.map((one) => ({ ...one, text: one.is === 'accepted' ? null : one.is === 'refused' ? REFUSED : LOST })) };
    };
    const REFUSED = 'There is no such mailbox.', LOST = 'The answer was lost.';
    /** The line is cut after the body. The mail server has said its no to single people before that, and a no stays a no. */
    const lost = (mail: FrozenMail): SendResult => ({ is: 'answered', ref: null, people: mail.to.map((email) => (behaviour.people[email] === 'refused' ? { email, is: 'refused', text: REFUSED } : { email, is: 'unsure', text: LOST })) });
    const inSent = (fits: (raw: Uint8Array) => boolean, since: number) => this.#newest().find((one) => one.place === 'sent' && one.at >= since && fits(one.raw));

    return {
      kind: 'fake', can: { labels: !folders, searchAll: true }, filesSent: !folders,
      check: (signal) => call('check', signal, () => {
        if (behaviour.sendingOut) throw new SignedOut('The server for outgoing mail did not take this password.', 'Sign in to this mailbox again.', 'sending');
        return { email: options.email, sendAs: options.sendAs, labels: options.labels };
      }),
      labels: (signal) => call('labels', signal, () => structuredClone(options.labels)),
      get largest() { return behaviour.largest; },
      page: (cursor, limit, signal) => call('page', signal, () => {
        const all = this.#newest(), from = cursor === null ? 0 : all.findIndex((one) => one.at < Number(cursor.split(':')[0]) || (one.at === Number(cursor.split(':')[0]) && one.key < Number(cursor.split(':')[1])));
        const mails = from === -1 ? [] : all.slice(from, from + limit), last = mails.at(-1);
        return { messages: mails.map((one) => this.#remote(one)), cursor: last && from + limit < all.length ? `${last.at}:${last.key}` : null, total: all.length };
      }),
      changes: (state, signal) => call('changes', signal, () => {
        const now = `${this.#life}:${this.#seq}`;
        if (state === null) return { changes: [], state: now, more: false, lost: false };
        const [life, seq] = state.split(':').map(Number);
        if (life !== this.#life) return { changes: [], state: now, more: false, lost: true };
        const fresh = this.#log.filter((one) => one.seq > seq!), some = fresh.slice(0, 50), told = new Set<string>(), came = new Set(some.flatMap((one) => (one.change === 'new' ? [one.ref] : [])));
        const changes: RemoteChange[] = [];
        for (const { key, change, ref } of some) {
          const one = this.#mails.get(key);
          // Its own ref tells whether it is still the same place: a mail that has moved on is told about under its newest ref, and one that went away and came back was never gone.
          if (!one || one.ref !== ref) { changes.push({ is: 'gone', ref }); continue; }
          if (change === 'gone' || told.has(ref)) continue;
          told.add(ref);
          changes.push(came.has(ref) ? { is: 'new', message: this.#remote(one) } : { is: 'changed', ref, place: one.place, labels: one.labels, unread: one.unread, starred: one.starred });
        }
        return { changes, state: `${life}:${some.at(-1)?.seq ?? seq}`, more: fresh.length > some.length, lost: false };
      }),
      watch: async (wake, signal) => {
        const heard = () => wake();
        this.#wakes.add(heard);
        await new Promise<void>((done) => { if (signal.aborted) done(); else signal.addEventListener('abort', () => done(), { once: true }); });
        this.#wakes.delete(heard);
      },
      async *all(signal) {
        const all = await call('all', signal, newest);
        for (let at = 0; at < all.length; at += 100) yield all.slice(at, at + 100).map(({ ref, place, labels, unread, starred }) => ({ ref, place, labels, unread, starred }));
      },
      get: (refs, signal) => call('get', signal, () => refs.map((ref) => this.#find(ref)).filter((one) => one !== undefined).map((one) => this.#remote(one))),
      raw: (ref, signal) => call('raw', signal, () => {
        const { raw } = this.#remote(this.#must(ref));
        if (!raw) throw Object.assign(new Error('this mail is not given'), { code: 'gone' });
        return raw;
      }),
      apply: (refs, change, signal) => call('apply', signal, () => refs.map((ref): ChangeResult => {
        const one = this.#find(ref);
        if (!one) return { ref, newRef: null, ok: false, text: 'This mail is not there any more.' };
        return { ref, newRef: this.#change(one, change), ok: true, text: null };
      })),
      send: async (mail, signal) => {
        const cut = behaviour.cut[0];
        try { return await call('send', signal, () => send(mail)); }
        catch (error) {
          if (error instanceof SignedOut || error instanceof SlowDown) throw error;
          // Cut before the body began to leave: certainly nothing went. After it: nobody knows.
          return cut === 'after' ? lost(mail)
            : { is: 'nothing-went', code: 'line', text: 'The mail server could not be reached.', fix: 'It is tried again by itself.', later: true };
        }
      },
      ...(folders ? {
        fileCopy: (mail: FrozenMail, signal: AbortSignal) => call('fileCopy', signal, () => {
          if (behaviour.noSentCopy) throw new Error('the copy was not taken');
          return inSent((raw) => header(raw, 'X-Deft-Mail-Operation') === mail.operation, 0)?.ref ?? this.deliver({ raw: mail.copy, place: 'sent' });
        }),
      } : {}),
      findSent: (what, since, signal) => call('findSent', signal, () => {
        if (behaviour.cannotSearchSent) return { is: 'cannot-tell' };
        const found = inSent((raw) => ('draft' in what ? header(raw, DRAFT) === what.draft && !(what.elsewhere && header(raw, 'X-Deft-Mail-Operation')) : header(raw, 'X-Deft-Mail-Operation') === what.operation || header(raw, 'Message-ID')?.replace(/[<>]/g, '') === what.messageId.replace(/[<>]/g, '')), since - 86_400_000);
        return found ? { is: 'found', ref: found.ref } : { is: 'absent' };
      }),
      saveDraft: (before, bytes, signal) => call('saveDraft', signal, () => { if (before !== null && this.#draftAt(before) !== before) throw Object.assign(new Error('this draft is not there'), { code: 'gone' }); const old = before && this.drafts.get(placeOf(before)); if (old && (!folders || header(old, DRAFT) === header(bytes, DRAFT))) this.drafts.delete(placeOf(before!)); const place = old && !folders ? placeOf(before!) : `draft/${this.#next++}`; this.drafts.set(place, bytes); return this.#draftAt(place)!; }),
      readDraft: (ref, signal) => call('readDraft', signal, () => { const now = this.#draftAt(ref); return now === null ? null : { ref: now, raw: this.drafts.get(placeOf(ref))! }; }),
      findDraft: (draft, signal, _ids, except = []) => call('findDraft', signal, () => { const place = [...this.drafts].findLast(([at, raw]) => header(raw, DRAFT) === draft && !except.some((ref) => placeOf(ref) === at))?.[0]; return place === undefined ? null : this.#draftAt(place); }),
      dropDraft: (ref, signal) => call('dropDraft', signal, () => { const now = this.#draftAt(ref); if (now !== ref) return now ? 'changed' : 'gone'; this.drafts.delete(placeOf(ref)); return 'dropped'; }),
      makeLabel: (name, signal) => call('makeLabel', signal, () => { const label = { ref: `label/${this.#next++}`, name, color: null }; options.labels.push(label); return label; }),
      renameLabel: (ref, name, signal) => call('renameLabel', signal, () => { const label = options.labels.find((one) => one.ref === ref); if (!label) throw new Error('no such label'); label.name = name; return label; }),
      dropLabel: (ref, signal) => call('dropLabel', signal, () => {
        const inside = this.#newest().filter((one) => one.labels.includes(ref));
        if (folders && inside.length) return { ok: false, text: `There are ${inside.length} mails in this folder.` };
        for (const one of inside) this.#change(one, { removeLabels: [ref] });
        options.labels.splice(0, Infinity, ...options.labels.filter((one) => one.ref !== ref));
        return { ok: true };
      }),
      search: (query, limit, signal) => call('search', signal, () => this.#newest().filter((one) => words(one.raw).includes(query.toLowerCase())).slice(0, limit).map((one) => one.ref)),
      away: {
        read: (signal) => call('readAway', signal, () => structuredClone(this.away)),
        set: (away, signal) => call('setAway', signal, () => { if (behaviour.awayAsks) throw new NotAllowed('Your provider has to allow this first.', 'Allow it there.'); this.away = structuredClone(away); return structuredClone(away); }),
      },
      close: async () => {},
    };
  }

  // ── Inside ────────────────────────────────────────────────────
  /** The ref of the draft at this place as it is now. */
  #draftAt(ref: Ref): Ref | null {
    const place = placeOf(ref), raw = this.drafts.get(place), seen = this.#versions.get(place);
    if (!raw) return null;
    const number = seen ? seen.number + Number(seen.raw !== raw) : 1;
    this.#versions.set(place, { raw, number });
    return number === 1 ? place : `${place}~${number}`;
  }
  #newest(): Kept[] { return [...this.#mails.values()].sort((a, b) => b.at - a.at || b.key - a.key); }
  #find(ref: Ref): Kept | undefined { return [...this.#mails.values()].find((one) => one.ref === ref); }
  #must(ref: Ref): Kept { const one = this.#find(ref); if (!one) throw Object.assign(new Error('this mail is not there'), { code: 'gone' }); return one; }
  #refOf(one: Kept): Ref { const folder = one.labels[0] ?? one.place; return this.options.style === 'folders' ? `${folder}/${this.#folderLife.get(one.place) ?? 1}/${one.key}` : `mail/${this.#folderLife.get(one.place) ?? 1}/${one.key}`; }
  #remote(one: Kept): RemoteMessage {
    const { keepsBack } = this.behaviour, head = keepsBack && headOf(one.raw).includes(keepsBack.words) ? new TextEncoder().encode(keepsBack.marks ? '' : `${Buffer.from(one.raw).toString('latin1').split(/\r?\n\r?\n/, 1)[0]}\r\n\r\n`) : null;
    if (head) return { ...this.#given(one), raw: null, headers: head };
    return this.#given(one);
  }
  #given(one: Kept): RemoteMessage {
    return { ref: one.ref, threadRef: this.options.style === 'labels' ? one.threadRef : null, place: one.place, labels: one.labels, unread: one.unread, starred: one.starred, at: one.at, raw: one.raw, headers: null, size: one.raw.length };
  }
  #note(one: Kept, change: RemoteChange['is'], ref = one.ref): void { this.#log.push({ seq: ++this.#seq, key: one.key, change, ref }); for (const wake of this.#wakes) wake(); }
  #change(one: Kept, change: Change): Ref {
    const before = one.ref;
    if (change.unread !== undefined) one.unread = change.unread;
    if (change.starred !== undefined) one.starred = change.starred;
    if (this.options.style === 'folders') {
      // A folder holds the mail instead of the inbox.
      if (change.removeLabels?.some((label) => one.labels.includes(label))) { one.labels = []; one.place = 'inbox'; }
      if (change.addLabels?.length) { one.labels = [change.addLabels.at(-1)!]; one.place = 'archive'; }
      if (change.place) { one.place = change.place; one.labels = []; }
    } else {
      if (change.place) one.place = change.place;
      one.labels = [...new Set([...one.labels.filter((label) => !change.removeLabels?.includes(label)), ...(change.addLabels ?? [])])];
    }
    if (this.options.style === 'folders') one.ref = this.#refOf(one);
    if (one.ref === before) this.#note(one, 'changed');
    else { this.#note(one, 'gone', before); this.#note(one, 'new'); }
    return one.ref;
  }
}
/** Where a draft lies, without the number of its version. */
const placeOf = (ref: Ref): Ref => ref.replace(/~\d+$/, '');
const words = (raw: Uint8Array): string => {
  const text = Buffer.from(raw).toString('utf8');
  return `${text}\n${[...text.matchAll(/\r\n\r\n([A-Za-z0-9+/=\r\n]+)(?:--|$)/g)].map((match) => Buffer.from(match[1]!, 'base64').toString('utf8')).join('\n')}`.toLowerCase();
};

/** The made-up mailboxes of this process by the name in their sign-in: `{ box: 'name' }`. */
export const fakeMailboxes = new Map<string, FakeMailbox>();
export const open: OpenProvider = ({ signIn }) => {
  const box = fakeMailboxes.get((signIn as { box?: string }).box ?? '');
  if (!box) throw new SignedOut('This made-up mailbox is not there.', 'Start `npm run dev` again.');
  return box.open();
};
