/**
 * The local copy: what the page can show before the server has answered, and what a person did that the server does not have yet.
 * One database for each Deft address, workspace and person, and every tab of this browser writes into it. So whatever rests on what lies there is one transaction with a look at it.
 * A browser can refuse to give one, close it, or have no room: every write says whether it was kept.
 */
import type { Draft, Message, Thread, ThreadRow } from '../../../shared/types.ts';
import type { Out } from './routes.ts';
import { pressOf, sends, type SendRequest, type Waiting } from './waiting.ts';
import { hear, firstOf, meet, type Writing } from './versions.ts';
import type { Upload } from './uploads.ts';

export type Me = Out<'me'>;
export type Who = { deft: string; workspace: string; person: string };
const NAME = 'deft-email ';
export const nameOf = (who: Who) => `${NAME}${JSON.stringify([who.deft, who.workspace, who.person])}`;
export const whoIs = (me: Me): Who => ({ deft: deftOf(me.workspace.url), workspace: me.workspace.id, person: me.person.id });
const deftOf = (url: string) => { try { return new URL(url).origin; } catch { return url; } };

export const DAYS = 30 * 86_400_000, THREADS = 1000;
/** For so long a page has a waiting thing to itself. An answer is not waited for longer than that. */
export const TAKEN = 45_000;
type RowKept = { id: string; row: ThreadRow; opened: number };
type TextKept = { id: string; thread: Thread };
type PictureKept = { key: string; thread: string; blob: Blob };
export type Kept = { me: Me | null; event: number | null; rows: ThreadRow[]; waiting: Waiting[]; writing: Writing[]; files: Upload[]; /** Too long without the server: the mail in it was thrown away. */ tooOld: boolean };
/** What became of words that were to be written down. `two`: other words lay there, so these ones stand beside them as `other`. `gone`: another tab has sent it or thrown it away. */
export type Put = { is: 'kept' | 'taken'; one: Writing } | { is: 'two'; one: Writing; other: Writing } | { is: 'gone' } | { is: 'not' };
const STORES = ['about', 'rows', 'threads', 'pictures', 'waiting', 'writing', 'files'] as const;
type Store = (typeof STORES)[number];

const answer = <T>(ask: IDBRequest<T>) => new Promise<T>((done, fail) => { ask.onsuccess = () => done(ask.result); ask.onerror = () => fail(ask.error!); });

export class Copy {
  private db: IDBDatabase | null = null;
  private readonly factory: IDBFactory | null;
  readonly who: Who;
  /** Another page of ours has thrown it away, or it was closed by hand: it is not opened again. */
  private over = false;
  /** When a thread was last opened, to know what to keep. */
  private opened = new Map<string, number>();
  /** The version of each text that lies here, whichever tab has brought it. */
  readonly texts = new Map<string, number>();
  private seenAt = 0;

  private constructor(factory: IDBFactory | null, who: Who) { this.factory = factory; this.who = who; }
  static async open(who: Who, factory: IDBFactory | null = globalThis.indexedDB ?? null): Promise<Copy> { const one = new Copy(factory, who); await one.connect(); return one; }
  private async connect(): Promise<IDBDatabase | null> {
    if (this.db || this.over || !this.factory) return this.db;
    try {
      const ask = this.factory.open(nameOf(this.who), 3);
      ask.onupgradeneeded = ({ oldVersion }) => {
        const db = ask.result, run = ask.transaction!;
        if (!oldVersion) {
          db.createObjectStore('about');
          for (const [name, key] of [['rows', 'id'], ['threads', 'id'], ['pictures', 'key'], ['waiting', 'n'], ['writing', 'id']] as const) db.createObjectStore(name, { keyPath: key });
          run.objectStore('pictures').createIndex('thread', 'thread');
        }
        if (oldVersion < 2) db.createObjectStore('files', { keyPath: 'id' });
        run.objectStore('writing').createIndex('key', 'key');
      };
      const db = await answer(ask);
      if (this.over) { db.close(); return null; }
      // Another page of ours wants to throw it away.
      db.onversionchange = () => { this.over = true; this.db = null; db.close(); };
      // The browser itself has closed it. It is opened again when it is needed.
      db.onclose = () => { if (this.db === db) this.db = null; };
      this.db = db;
    } catch { this.db = null; }
    return this.db;
  }

  /** One transaction. It resolves when everything in it is on the disk, and with null when it is not. A failing copy never stops the mail: it is only a copy. */
  private async in<T>(stores: readonly Store[], mode: IDBTransactionMode, work: (store: (name: Store) => IDBObjectStore) => T | Promise<T>): Promise<T | null> {
    for (let n = 0; n < 2; n++) {
      const db = this.db ?? await this.connect();
      if (!db) return null;
      try {
        const run = db.transaction([...stores], mode, { durability: 'relaxed' });
        const over = new Promise<void>((done, fail) => { run.oncomplete = () => done(); run.onabort = run.onerror = () => fail(run.error ?? new Error('aborted')); });
        over.catch(() => {});
        const result = await work((name) => run.objectStore(name));
        if (mode === 'readwrite') await over;
        return result;
      } catch (error) {
        const name = (error as { name?: string } | null)?.name;
        // A connection that the browser has closed says so only when it is used.
        if (name === 'InvalidStateError' && this.db === db) { this.db = null; continue; }
        this.full = name === 'QuotaExceededError';
        return null;
      }
    }
    return null;
  }
  private full = false;
  /** For what a person wrote or pressed. When there is no room, the copy of the mail makes some: that can be fetched again. */
  private async words<T>(stores: readonly Store[], work: (store: (name: Store) => IDBObjectStore) => T | Promise<T>): Promise<T | null> {
    this.full = false;
    const first = await this.in(stores, 'readwrite', work);
    if (first !== null || !this.full) return first;
    this.texts.clear();
    await this.in(['about', 'threads', 'pictures'], 'readwrite', (store) => { store('threads').clear(); store('pictures').clear(); store('about').delete('texts'); });
    return this.in(stores, 'readwrite', work);
  }

  /** Everything the first picture needs, in one go. */
  async read(now: number): Promise<Kept> {
    const none: Kept = { me: null, event: null, rows: [], waiting: [], writing: [], files: [], tooOld: false }, words = (all: Writing[]) => all.filter((one) => one.unsaved);
    const all = await this.in(STORES, 'readonly', (store) => Promise.all([
      answer(store('about').get('me')) as Promise<Me | undefined>, answer(store('about').get('event')) as Promise<number | undefined>, answer(store('about').get('seenAt')) as Promise<number | undefined>,
      answer(store('rows').getAll()) as Promise<RowKept[]>, answer(store('waiting').getAll()) as Promise<Waiting[]>, answer(store('writing').getAll()) as Promise<Writing[]>, answer(store('about').get('texts')) as Promise<Map<string, number> | undefined>, answer(store('files').getAll()) as Promise<Upload[]>, answer(store('about').get('old')) as Promise<boolean | undefined>,
    ]));
    if (!all) return none;
    const [me, event, seenAt = 0, rows, waiting, writing, texts, files, old = false] = all;
    this.seenAt = seenAt;
    // A clock that was turned back must not make old mail look new, so the distance counts in both directions.
    if (me && Math.abs(now - seenAt) > DAYS) { await this.forgetMail(); return { ...none, waiting, writing: words(writing), files, tooOld: true }; }
    // Another tab has thrown the mail away, and the server has not answered since.
    if (!me && old) return { ...none, waiting, writing: words(writing), files, tooOld: true };
    this.opened.clear(); this.texts.clear();
    for (const one of rows) if (one.opened) this.opened.set(one.id, one.opened);
    texts?.forEach((version, id) => this.texts.set(id, version));
    return { me: me ?? null, event: event ?? null, rows: rows.map((one) => one.row), waiting, writing, files, tooOld: false };
  }
  /** Too long since the server last answered. */
  tooOld(now: number) { return this.seenAt > 0 && Math.abs(now - this.seenAt) > DAYS; }

  private keeps(row: ThreadRow, now: number) { return (row.places.includes('inbox') && row.at > now - DAYS) || (this.opened.get(row.id) ?? 0) > now - DAYS; }

  /** The list of the texts that lie here, for a change to it in the same transaction. Every tab writes into it. */
  private async index<T>(stores: readonly Store[], work: (store: (name: Store) => IDBObjectStore, texts: Map<string, number>) => T | Promise<T>): Promise<T | null> {
    let texts = new Map<string, number>();
    const done = await this.in([...new Set<Store>(['about', 'threads', 'pictures', ...stores])], 'readwrite', async (store) => {
      texts = await answer(store('about').get('texts')) as Map<string, number> | undefined ?? texts;
      const result = await work(store, texts);
      store('about').put(texts, 'texts');
      return { result };
    });
    if (!done) return null;
    this.texts.clear();
    texts.forEach((version, id) => this.texts.set(id, version));
    return done.result;
  }
  /** A row, unless a newer one lies there. */
  private async putRow(rows: IDBObjectStore, row: ThreadRow, opened = this.opened.get(row.id) ?? 0) {
    const old = await answer(rows.get(row.id)) as RowKept | undefined;
    rows.put({ id: row.id, row: old && old.row.version > row.version ? old.row : row, opened: Math.max(opened, old?.opened ?? 0) } satisfies RowKept);
  }
  /** What the server said. The number of the last event is written together with what it brought, never before, and an older answer writes over nothing newer. */
  async save(change: { rows?: ThreadRow[]; gone?: string[]; event?: number; me?: Me }, now: number) {
    this.seenAt = Math.max(this.seenAt, now);
    const some = Boolean(change.rows?.length || change.gone?.length), about = async (store: (name: Store) => IDBObjectStore) => {
      const all = store('about'), [event, me] = await Promise.all([answer(all.get('event')) as Promise<number | undefined>, answer(all.get('me')) as Promise<Me | undefined>]);
      all.put(this.seenAt, 'seenAt');
      if (change.me && !(me && me.server === change.me.server && me.event > change.me.event)) { all.put(change.me, 'me'); all.delete('old'); }
      if (change.event !== undefined && !((event ?? 0) > change.event && me?.server === (change.me ?? me)?.server)) all.put(change.event, 'event');
    };
    if (!some) return void await this.in(['about'], 'readwrite', about);
    await this.index(['rows'], async (store, texts) => {
      const rows = store('rows'), drop = [...(change.gone ?? [])];
      await about(store);
      await Promise.all((change.rows ?? []).map(async (row) => {
        const old = await answer(rows.get(row.id)) as RowKept | undefined;
        if (this.keeps(row, now) || (old?.opened ?? 0) > now - DAYS) return this.putRow(rows, row);
        if (!old || old.row.version <= row.version) drop.push(row.id);
      }));
      this.drop(store, texts, drop);
    });
  }
  private drop(store: (name: Store) => IDBObjectStore, texts: Map<string, number>, ids: string[]) {
    const pictures = store('pictures').index('thread');
    for (const id of ids) {
      store('rows').delete(id); store('threads').delete(id);
      this.opened.delete(id); texts.delete(id);
      pictures.getAllKeys(id).onsuccess = (event) => { for (const key of (event.target as IDBRequest<IDBValidKey[]>).result) store('pictures').delete(key); };
    }
  }
  /** A mailbox was taken away: nothing of it stays here. */
  async forgetMailbox(id: string) {
    await this.index(['rows'], async (store, texts) => {
      const [rows, threads] = await Promise.all([answer(store('rows').getAll()) as Promise<RowKept[]>, answer(store('threads').getAll()) as Promise<TextKept[]>]);
      this.drop(store, texts, [...new Set([...rows.filter((one) => one.row.mailbox === id), ...threads.filter((one) => one.thread.mailbox === id)].map((one) => one.id))]);
    });
  }
  /** The threads that stay: never more than 1,000, and nothing older than 30 days. The newest first, or what was last opened. */
  private staying(all: { row: ThreadRow; opened: number }[], now: number) { return all.filter((one) => (one.row.places.includes('inbox') && one.row.at > now - DAYS) || one.opened > now - DAYS).sort((a, b) => Math.max(b.row.at, b.opened) - Math.max(a.row.at, a.opened)).slice(0, THREADS); }
  async trim(now: number) {
    await this.index(['rows'], async (store, texts) => {
      const [all, keys] = await Promise.all([answer(store('rows').getAll()) as Promise<RowKept[]>, answer(store('threads').getAllKeys()) as Promise<string[]>]);
      const stay = new Set(this.staying(all, now).map(({ row }) => row.id));
      this.drop(store, texts, [...new Set([...all.map((one) => one.id), ...keys, ...texts.keys()])].filter((id) => !stay.has(id)));
    });
  }
  /** The next texts to fetch for the inbox. What would be thrown away again is not among them. */
  missing(rows: Iterable<ThreadRow>, now: number, most: number): string[] {
    const all = [...rows].map((row) => ({ row, opened: this.opened.get(row.id) ?? 0 }));
    return this.staying(all, now).filter(({ row }) => row.places.includes('inbox') && row.at > now - DAYS && (this.texts.get(row.id) ?? -1) < row.version).slice(0, most).map(({ row }) => row.id);
  }

  async thread(id: string): Promise<Thread | null> { return (await this.in(['threads'], 'readonly', (store) => answer(store('threads').get(id)) as Promise<TextKept | undefined>))?.thread ?? null; }
  /** Texts for threads whose rows are kept. */
  async keepThreads(threads: Thread[], now: number, opened = false) {
    if (opened) for (const one of threads) this.opened.set(one.id, now);
    const mine = threads.filter((one) => this.keeps(one, now));
    if (!mine.length) return;
    await this.index(['rows'], async (store, texts) => {
      for (const thread of mine) {
        const { messages: _, ...row } = thread;
        await this.putRow(store('rows'), row);
        if ((texts.get(thread.id) ?? -1) > thread.version) continue;
        store('threads').put({ id: thread.id, thread } satisfies TextKept);
        texts.set(thread.id, thread.version);
      }
    });
  }
  /** The person looked at it, so it stays for 30 days wherever it is. */
  async open(row: ThreadRow, now: number) {
    this.opened.set(row.id, now);
    await this.in(['rows'], 'readwrite', (store) => this.putRow(store('rows'), row, now));
  }

  async picture(message: Message, file: string): Promise<Blob | null> { return (await this.in(['pictures'], 'readonly', (store) => answer(store('pictures').get(`${message.id}/${file}`)) as Promise<PictureKept | undefined>))?.blob ?? null; }
  async keepPicture(message: Message, file: string, blob: Blob) {
    if (!this.texts.has(message.thread)) return;
    await this.in(['pictures'], 'readwrite', (store) => { store('pictures').put({ key: `${message.id}/${file}`, thread: message.thread, blob } satisfies PictureKept); });
  }

  // ── What the person pressed ─────────────────────────────────────
  /** Gives back its number, or null when it is not kept. Two tabs can press in the same moment: then the second one gets the next number that is free. */
  async keepWaiting(one: Waiting): Promise<number | null> {
    const press = pressOf(one.what);
    return this.words(['waiting'], async (store) => {
      const all = store('waiting');
      let { n } = one;
      for (let old; (old = await answer(all.get(n)) as Waiting | undefined) && pressOf(old.what) !== press;) n++;
      all.put({ ...one, n });
      return n;
    });
  }
  async dropWaiting(...ns: number[]) { await this.in(['waiting'], 'readwrite', (store) => { for (const n of ns) store('waiting').delete(n); }); }
  /** One look at a waiting thing and what follows from it, in one step: no other page of this person comes between the two. */
  private async step<T>(n: number, work: (row: Waiting | undefined, put: (row: Waiting) => void, drop: () => void) => T): Promise<T | null> {
    return this.in(['waiting'], 'readwrite', async (store) => { const all = store('waiting'); return work(await answer(all.get(n)) as Waiting | undefined, (row) => { all.put(row); }, () => { all.delete(n); }); });
  }
  /**
   * Takes a waiting thing for one try. `gone`: it was stopped or done in another page. `busy`: another page is at it.
   * `leaves`: the try goes over the line now, and from here on it can not be stopped any more. `request` is written down with that, unless an earlier one is there already.
   * `open`: the pages that are open now, when this browser can say it. Null: this browser keeps nothing, so there is no other page either.
   */
  async claim(n: number, by: string, now: number, leaves = false, request?: SendRequest, open: ReadonlySet<string> | null = null): Promise<Waiting | 'gone' | 'busy' | null> {
    return this.step<Waiting | 'gone' | 'busy'>(n, (row, put) => {
      if (!row || row.open) return 'gone';
      if (row.taken && row.taken.by !== by && Math.abs(now - row.taken.at) < TAKEN && (open?.has(row.taken.by) ?? true)) return 'busy';
      // The page where Send was pressed has the words and the files. While it is open it gets the mail ready.
      if (row.what.is === 'send' && !row.what.request && row.by && row.by !== by && open?.has(row.by)) return 'busy';
      // A page that took it and never said what came of it was closed in the middle.
      const mine: Waiting = { ...row, taken: { by, at: now }, ...(row.taken && row.taken.by !== by ? { tried: true } : {}), ...(leaves ? { left: true } : {}), ...(request && row.what.is === 'send' && !row.what.request ? { what: { ...row.what, request } } : {}) };
      put(mine);
      return mine;
    });
  }
  /** After a try that did not end it: other pages may take it. */
  async release(n: number, by: string, tried: boolean): Promise<void> {
    await this.step(n, (row, put) => { if (row?.taken?.by !== by) return; const { taken: _, ...rest } = row; put({ ...rest, ...(tried ? { tried } : {}) }); });
  }
  /** Stops a waiting thing. False: it may have left, here or from another page, or it is not there any more. Null: this browser keeps nothing. */
  async withdraw(n: number): Promise<boolean | null> {
    return this.step(n, (row, _, drop) => {
      // What goes out as mail says so in the moment it leaves. Everything else is on its way as soon as a page has it, and may be done although no answer came.
      if (!row || row.left || (!sends(row) && (row.tried || row.taken))) return false;
      drop();
      return true;
    });
  }

  // ── What the person writes ──────────────────────────────────────
  /** Everything that names a draft by the page's own key goes along to its new name. */
  private async rename(store: (name: Store) => IDBObjectStore, from: string, to: string) {
    const [waiting, files, writing] = await Promise.all([answer(store('waiting').getAll()) as Promise<Waiting[]>, answer(store('files').getAll()) as Promise<Upload[]>, answer(store('writing').getAll()) as Promise<Writing[]>]);
    for (const one of waiting) if (one.what.is === 'send' && one.what.draft === from) store('waiting').put({ ...one, what: { ...one.what, draft: to } });
    for (const one of files) if (one.draft === from) store('files').put({ ...one, draft: to });
    for (const one of writing) if (one.of === from) store('writing').put({ ...one, of: to });
    store('writing').delete(from);
  }
  /**
   * Writes down what this tab holds of a draft. `from`: its name until now, when it has got another one. `saw`: what this tab last saw there.
   * `aside`: the name of a second version, for when somebody else's words lie there that this tab has never seen.
   */
  async keepWriting(one: Writing, tab: string, saw: string | undefined, aside: string, from = one.id): Promise<Put> {
    const put = await this.words<Put>(['writing', 'waiting', 'files'], async (store) => {
      const all = store('writing'), get = (id: string) => answer(all.get(id)) as Promise<Writing | undefined>, byKey = await answer(all.index('key').get(one.key)) as Writing | undefined;
      // A draft of its own from now on: its old name goes, unless somebody has written there what this tab has never seen.
      if (from !== one.id && !one.draft) {
        const old = await get(from);
        if (old && !(old.unsaved && old.by !== tab && old.mark !== saw)) await this.rename(store, from, one.id);
        from = one.id;
      }
      const there = [from === one.id ? undefined : await get(from), await get(one.id) ?? byKey].filter((x, i, some) => x !== undefined && some.findIndex((y) => y?.id === x.id) === i) as Writing[];
      if (!there.length && one.unsaved && one.by !== tab && saw !== undefined) return { is: 'gone' };
      let mine = one, taken = false, other: Writing | null = null;
      for (const row of there) {
        const is = meet(row, mine, tab, saw);
        if ('put' in is) { mine = is.put; continue; }
        // A thing that another tab throws away goes on its own way.
        if (row.thrown !== undefined) return { is: 'gone' };
        if ('two' in is) { const { draft: _, going: __, ...words } = mine; other = { ...words, id: aside, key: aside, asked: false, draft: null, of: firstOf(row) }; }
        // Those words began before the server had given the draft an id.
        mine = row.draft || !mine.draft ? row : hear(row, mine.draft, row.server); taken = true;
      }
      // The server has given it an id, here or in another tab.
      const id = mine.draft?.id ?? there.find((x) => x.draft)?.id ?? mine.id;
      if (mine.id !== id) mine = { ...mine, id };
      for (const old of new Set([from, one.id, ...there.map((x) => x.id)])) if (old !== id) await this.rename(store, old, id);
      all.put(mine);
      if (!other) return { is: taken ? 'taken' : 'kept', one: mine };
      all.put(other);
      return { is: 'two', one: mine, other };
    });
    return put ?? { is: 'not' };
  }
  /** What the server says a draft is now. Nothing that somebody wrote is written over by it. Null: it was thrown away here, or nothing is kept. */
  async hearWriting(draft: Draft, server: string): Promise<Writing | null> {
    return this.in(['writing', 'waiting', 'files'], 'readwrite', async (store) => {
      const all = store('writing'), old = (await answer(all.get(draft.id)) ?? (draft.key ? await answer(all.index('key').get(draft.key)) : undefined)) as Writing | undefined;
      if (old?.thrown !== undefined) return null;
      const now = hear(old, draft, server);
      if (old && old.id !== now.id) await this.rename(store, old.id, now.id);
      if (now !== old) all.put(now);
      return now;
    });
  }
  /** Everything that is written, and the files that still go up, as every tab has left them. Null: nothing is kept. */
  async written(): Promise<{ writing: Writing[]; files: Upload[] } | null> { return this.in(['writing', 'files'], 'readonly', async (store) => { const [writing, files] = await Promise.all([answer(store('writing').getAll()) as Promise<Writing[]>, answer(store('files').getAll()) as Promise<Upload[]>]); return { writing, files }; }); }
  /** Gone from the server too, or sent: nothing of it stays, unless somebody wrote in it what this tab has never seen. */
  async dropWriting(id: string, mark?: string) { await this.in(['writing'], 'readwrite', async (store) => { const old = await answer(store('writing').get(id)) as Writing | undefined; if (old && !(old.unsaved && old.mark !== mark && mark !== undefined)) store('writing').delete(id); }); }
  /** Thrown away, until this moment not for good. Words that this tab has never seen are not its to throw away. */
  async throwWriting(one: Writing, until: number) { await this.words(['writing'], async (store) => { const old = await answer(store('writing').get(one.id)) as Writing | undefined; if (!old?.unsaved || old.mark === one.mark) store('writing').put({ ...one, thrown: until }); return true; }); }
  /** Taken back in time. */
  async bringWriting(one: Writing) { await this.words(['writing'], async (store) => { const old = await answer(store('writing').get(one.id)) as Writing | undefined; if (!old || old.thrown !== undefined) store('writing').put(one); return true; }); }
  /** The time is over. False: somebody goes on with it, or another version still needs this draft of the server. */
  async endWriting(id: string, draft: string | null): Promise<boolean | null> {
    return this.in(['writing', 'files'], 'readwrite', async (store) => {
      const all = await answer(store('writing').getAll()) as Writing[], mine = all.find((one) => one.id === id);
      if (mine && mine.thrown === undefined) return false;
      for (const one of await answer(store('files').getAll()) as Upload[]) if (one.draft === id) store('files').delete(one.id);
      store('writing').delete(id);
      return !all.some((one) => one.id !== id && draft !== null && one.draft?.id === draft);
    });
  }

  /** False when it is not kept. */
  async keepFile(one: Upload): Promise<boolean> { return (await this.words(['files'], (store) => { store('files').put(one); return true; })) ?? false; }
  /** Whether it still waits here. Another tab can have brought it up, or the person took it out there. Null: nobody can say. */
  async hasFile(id: string): Promise<boolean | null> { return this.in(['files'], 'readonly', async (store) => await answer(store('files').getKey(id)) !== undefined); }
  async dropFiles(ids: string[]) { await this.in(['files'], 'readwrite', (store) => { for (const id of ids) store('files').delete(id); }); }
  /** What no tab has brought to the server yet: drafts, presses, and drafts whose files still go up. */
  async unsent(): Promise<{ drafts: string[]; presses: number[] } | null> {
    return this.in(['writing', 'waiting', 'files'], 'readonly', async (store) => {
      const [writing, waiting, files] = await Promise.all([answer(store('writing').getAll()) as Promise<Writing[]>, answer(store('waiting').getAll()) as Promise<Waiting[]>, answer(store('files').getAll()) as Promise<Upload[]>]), here = new Set(writing.filter((one) => one.thrown === undefined).map((one) => one.id));
      return { drafts: [...new Set([...writing.filter((one) => one.unsaved && one.thrown === undefined).map((one) => one.id), ...files.filter((one) => here.has(one.draft)).map((one) => one.draft)])], presses: waiting.filter((one) => !one.open).map((one) => one.n) };
    });
  }

  /** The mail goes, what the person wrote and pressed stays. */
  async forgetMail() {
    this.opened.clear(); this.texts.clear(); this.seenAt = 0;
    await this.in(['about', 'rows', 'threads', 'pictures', 'writing'], 'readwrite', async (store) => {
      for (const name of ['about', 'rows', 'threads', 'pictures'] as const) store(name).clear();
      store('about').put(true, 'old');
      for (const one of await answer(store('writing').getAll()) as Writing[]) if (!one.unsaved) store('writing').delete(one.id);
    });
  }
  /** Copies of other people on this device that nobody opened for 30 days lose their mail too. */
  static async sweep(factory: IDBFactory, mine: Who, now: number) {
    for (const { name } of await (async () => factory.databases?.())().catch(() => []) ?? []) {
      if (!name?.startsWith(NAME) || name === nameOf(mine)) continue;
      const [deft = '', workspace = '', person = ''] = JSON.parse(name.slice(NAME.length)) as string[], copy = await Copy.open({ deft, workspace, person }, factory);
      await copy.read(now);
      copy.close();
    }
  }
  close() { this.over = true; this.db?.close(); this.db = null; }
  /** Everything goes, at once. */
  async wipe() {
    // Emptied first: deleting waits for every other page that has it open.
    await this.in(STORES, 'readwrite', (store) => { for (const name of STORES) store(name).clear(); });
    this.close();
    if (this.factory) await wipeCopy(this.who, this.factory);
  }
}
export const wipeCopy = (who: Who, factory: IDBFactory) => new Promise<void>((done) => { const ask = factory.deleteDatabase(nameOf(who)); ask.onsuccess = ask.onerror = ask.onblocked = () => done(); });
