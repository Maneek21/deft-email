/**
 * The local copy: what the page can show before the server has answered, and what a person did that the server does not have yet.
 * One database for each Deft address, workspace and person, and every tab of this browser writes into it. So whatever rests on what lies there is one transaction with a look at it.
 * A browser can refuse to give one, close it, or have no room: every write says whether it was kept.
 */
import type { Reply, Thread, ThreadRow } from '../../../shared/types.ts';
import type { Out } from './routes.ts';
import { standsAt } from './rows.ts';
import type { Waiting } from './waiting.ts';
import { load } from './client.ts';
import type { Writing } from './versions.ts';
import type { Upload } from './uploads.ts';

export type Me = Out<'me'>;
export type Who = { deft: string; workspace: string; person: string };
export const NAME = 'deft-email ';
const INBOX = { where: 'inbox' } as const;
export const nameOf = (who: Who) => `${NAME}${JSON.stringify([who.deft, who.workspace, who.person])}`;
export const whoIs = (me: Me): Who => ({ deft: deftOf(me.workspace.url), workspace: me.workspace.id, person: me.person.id });
const deftOf = (url: string) => { try { return new URL(url).origin; } catch { return url; } };

export const DAYS = 30 * 86_400_000, THREADS = 1000;
/** For so long a page has a waiting thing to itself. An answer is not waited for longer than that. */
export const TAKEN = 45_000;
export type RowKept = { id: string; row: ThreadRow; opened: number };
export type TextKept = { id: string; thread: Thread };
type PictureKept = { key: string; thread: string; blob: Blob };
export type Kept = { me: Me | null; event: number | null; rows: ThreadRow[]; waiting: Waiting[]; writing: Writing[]; files: Upload[]; /** Senders whose pictures are shown without a question. */ shows: string[]; /** Too long without the server: the mail in it was thrown away. */ tooOld: boolean };
/** What became of words that were to be written down. `two`: other words lay there, so these ones stand beside them as `other`. `gone`: another tab has sent it or thrown it away. */
export type Put = { is: 'kept' | 'taken'; one: Writing } | { is: 'two'; one: Writing; other: Writing } | { is: 'gone' } | { is: 'not' };
const STORES = ['about', 'rows', 'threads', 'pictures', 'waiting', 'writing', 'files'] as const;
export type Store = (typeof STORES)[number];

export const answer = <T>(ask: IDBRequest<T>) => new Promise<T>((done, fail) => { ask.onsuccess = () => done(ask.result); ask.onerror = () => fail(ask.error!); });

/** Null when it can not be had now: then it is done the next time. */
const tidy = () => import('./tidy.ts').catch(() => null);
type Written = typeof import('./written.ts');
type More = typeof import('./copy-more.ts');
type Rest<F> = F extends (copy: Copy, ...all: infer A) => unknown ? A : never;
let written: Written | null = null;
let more: More | null = null;
export const bringWritten = async (): Promise<Written | null> => (written ??= await load(() => import('./written.ts')).catch(() => null));
const bringMore = async (): Promise<More | null> => (more ??= await load(() => import('./copy-more.ts')).catch(() => null));

export class Copy {
  private db: IDBDatabase | null = null;
  readonly factory: IDBFactory | null;
  readonly who: Who;
  /** Another page of ours has thrown it away, or it was closed by hand: it is not opened again. */
  private over = false;
  /** When a thread was last opened, to know what to keep. */
  opened = new Map<string, number>();
  /** The version of each text that lies here, whichever tab has brought it. */
  readonly texts = new Map<string, number>();
  seenAt = 0;

  private constructor(factory: IDBFactory | null, who: Who) { this.factory = factory; this.who = who; }
  static async open(who: Who, factory: IDBFactory | null = globalThis.indexedDB ?? null): Promise<Copy> { const one = new Copy(factory, who); await one.connect(); return one; }
  private async connect(): Promise<IDBDatabase | null> {
    if (this.db || this.over || !this.factory) return this.db;
    try {
      const ask = this.factory.open(nameOf(this.who), 4);
      ask.onupgradeneeded = ({ oldVersion }) => {
        const db = ask.result, run = ask.transaction!;
        if (!oldVersion) {
          db.createObjectStore('about');
          for (const [name, key] of [['rows', 'id'], ['threads', 'id'], ['pictures', 'key'], ['waiting', 'n'], ['writing', 'id']] as const) db.createObjectStore(name, { keyPath: key });
          run.objectStore('pictures').createIndex('thread', 'thread');
        }
        if (oldVersion < 2) db.createObjectStore('files', { keyPath: 'id' });
        if (oldVersion < 3) run.objectStore('writing').createIndex('key', 'key');
        // The threads of an earlier page do not say which mail came over a list, and an answer would go to the whole list. They come again.
        if (oldVersion && oldVersion < 4) { for (const name of ['threads', 'pictures']) run.objectStore(name).clear(); run.objectStore('about').delete('texts'); }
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
  async in<T>(stores: readonly Store[], mode: IDBTransactionMode, work: (store: (name: Store) => IDBObjectStore) => T | Promise<T>): Promise<T | null> {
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
  full = false;
  /** For what a person wrote or pressed. When there is no room, the copy of the mail makes some: that can be fetched again. */
  async words<T>(stores: readonly Store[], work: (store: (name: Store) => IDBObjectStore) => T | Promise<T>): Promise<T | null> {
    this.full = false;
    const first = await this.in(stores, 'readwrite', work);
    if (first !== null || !this.full) return first;
    this.texts.clear();
    await this.in(['about', 'threads', 'pictures'], 'readwrite', (store) => { store('threads').clear(); store('pictures').clear(); store('about').delete('texts'); });
    return this.in(stores, 'readwrite', work);
  }

  /** Everything the first picture needs, in one go. */
  async read(now: number): Promise<Kept> {
    const none: Kept = { me: null, event: null, rows: [], waiting: [], writing: [], files: [], shows: [], tooOld: false }, words = (all: Writing[]) => all.filter((one) => one.unsaved);
    const all = await this.in(STORES, 'readonly', (store) => Promise.all([
      answer(store('about').get('me')) as Promise<Me | undefined>, answer(store('about').get('event')) as Promise<number | undefined>, answer(store('about').get('seenAt')) as Promise<number | undefined>,
      answer(store('rows').getAll()) as Promise<RowKept[]>, answer(store('waiting').getAll()) as Promise<Waiting[]>, answer(store('writing').getAll()) as Promise<Writing[]>, answer(store('about').get('texts')) as Promise<Map<string, number> | undefined>, answer(store('files').getAll()) as Promise<Upload[]>, answer(store('about').get('old')) as Promise<boolean | undefined>, answer(store('about').get('shows')) as Promise<string[] | undefined>,
    ]));
    if (!all) return none;
    const [me, event, seenAt = 0, rows, waiting, writing, texts, files, old = false, shows = []] = all;
    this.seenAt = seenAt;
    // A clock that was turned back must not make old mail look new, so the distance counts in both directions.
    if (me && Math.abs(now - seenAt) > DAYS) { await this.forgetMail(); return { ...none, waiting, writing: words(writing), files, shows, tooOld: true }; }
    // Another tab has thrown the mail away, and the server has not answered since.
    if (!me && old) return { ...none, waiting, writing: words(writing), files, shows, tooOld: true };
    this.opened.clear(); this.texts.clear();
    for (const one of rows) if (one.opened) this.opened.set(one.id, one.opened);
    texts?.forEach((version, id) => this.texts.set(id, version));
    return { me: me ?? null, event: event ?? null, rows: rows.map((one) => one.row), waiting, writing, files, shows, tooOld: false };
  }
  /** Too long since the server last answered. */
  tooOld(now: number) { return this.seenAt > 0 && Math.abs(now - this.seenAt) > DAYS; }

  keeps(row: ThreadRow, now: number) { return (row.places.includes('inbox') && standsAt(row, INBOX) > now - DAYS) || (this.opened.get(row.id) ?? 0) > now - DAYS; }

  /** The list of the texts that lie here, for a change to it in the same transaction. Every tab writes into it. */
  async index<T>(stores: readonly Store[], work: (store: (name: Store) => IDBObjectStore, texts: Map<string, number>) => T | Promise<T>): Promise<T | null> {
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
  async putRow(rows: IDBObjectStore, row: ThreadRow, opened = this.opened.get(row.id) ?? 0) {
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
  drop(store: (name: Store) => IDBObjectStore, texts: Map<string, number>, ids: string[]) {
    const pictures = store('pictures').index('thread');
    for (const id of ids) {
      store('rows').delete(id); store('threads').delete(id);
      this.opened.delete(id); texts.delete(id);
      pictures.getAllKeys(id).onsuccess = (event) => { for (const key of (event.target as IDBRequest<IDBValidKey[]>).result) store('pictures').delete(key); };
    }
  }
  /** The threads that stay: never more than 1,000, and nothing older than 30 days. The newest first, or what was last opened. */
  staying(all: { row: ThreadRow; opened: number }[], now: number) { return all.filter((one) => (one.row.places.includes('inbox') && standsAt(one.row, INBOX) > now - DAYS) || one.opened > now - DAYS).sort((a, b) => Math.max(standsAt(b.row, INBOX), b.opened) - Math.max(standsAt(a.row, INBOX), a.opened)).slice(0, THREADS); }
  // How the copy is kept in order is in tidy.ts, which is loaded right after the first picture.
  async trim(now: number): Promise<void> { await (await tidy())?.trim(this, now); }
  async forgetMailbox(id: string): Promise<void> { await (await tidy())?.forgetMailbox(this, id); }
  async unsent(): Promise<{ drafts: string[]; presses: number[]; open: number[]; forms: string[] } | null> { return await (await tidy())?.unsent(this) ?? null; }

  async thread(id: string): Promise<Thread | null> { return (await this.in(['threads'], 'readonly', (store) => answer(store('threads').get(id)) as Promise<TextKept | undefined>))?.thread ?? null; }
  /** Texts for threads whose rows are kept. */
  async keepThreads(threads: Thread[], now: number, opened = false) {
    if (opened) for (const one of threads) this.opened.set(one.id, now);
    await (more ?? await bringMore())?.keepThreads(this, threads, now, false);
  }
  /** The person looked at it, so it stays for 30 days wherever it is. */
  async open(row: ThreadRow, now: number) {
    this.opened.set(row.id, now);
    await (more ?? await bringMore())?.openRow(this, row, now);
  }

  async picture(...all: Rest<More['picture']>): Promise<Blob | null> { return await (more ?? await bringMore())?.picture(this, ...all) ?? null; }
  async keepPicture(...all: Rest<More['keepPicture']>) { await (more ?? await bringMore())?.keepPicture(this, ...all); }

  // ── What the person pressed ─────────────────────────────────────
  /** Gives back its number, or null when it is not kept. */
  async keepWaiting(...all: Rest<More['keepWaiting']>): Promise<number | null> { return await (more ?? await bringMore())?.keepWaiting(this, ...all) ?? null; }
  async dropWaiting(...ns: number[]) { await (more ?? await bringMore())?.dropWaiting(this, ...ns); }
  async claim(...all: Rest<More['claim']>): Promise<Waiting | 'gone' | 'busy' | null> { return await (more ?? await bringMore())?.claim(this, ...all) ?? null; }
  async release(...all: Rest<More['release']>): Promise<void> { await (more ?? await bringMore())?.release(this, ...all); }
  async withdraw(...all: Rest<More['withdraw']>): Promise<boolean | null> { return await (more ?? await bringMore())?.withdraw(this, ...all) ?? null; }

  // ── What the person writes ──────────────────────────────────────
  // It is in written.ts, which comes right after the first picture (`bringWritten`). From then on every step begins in the moment in which it is asked for.
  async keepWriting(...all: Rest<Written['keepWriting']>): Promise<Put> { const how = written ?? await bringWritten(); return how ? how.keepWriting(this, ...all) : { is: 'not' }; }
  async hearWriting(...all: Rest<Written['hearWriting']>): Promise<Writing | null> { const how = written ?? await bringWritten(); return how ? how.hearWriting(this, ...all) : null; }
  async dropWriting(...all: Rest<Written['dropWriting']>): Promise<void> { const how = written ?? await bringWritten(); await how?.dropWriting(this, ...all); }
  async throwWriting(...all: Rest<Written['throwWriting']>): Promise<void> { const how = written ?? await bringWritten(); await how?.throwWriting(this, ...all); }
  async bringWriting(...all: Rest<Written['bringWriting']>): Promise<void> { const how = written ?? await bringWritten(); await how?.bringWriting(this, ...all); }
  async endWriting(...all: Rest<Written['endWriting']>): Promise<boolean | null> { const how = written ?? await bringWritten(); return how ? how.endWriting(this, ...all) : null; }
  /** Everything that is written, and the files that still go up, as every tab has left them. Null: nothing is kept. */
  async written(): Promise<{ writing: Writing[]; files: Upload[] } | null> { return await (more ?? await bringMore())?.written(this) ?? null; }
  /** False when it is not kept. */
  async keepFile(one: Upload): Promise<boolean> { return await (more ?? await bringMore())?.keepFile(this, one) ?? false; }
  /** Whether it still waits here. Null: nobody can say. */
  async hasFile(id: string): Promise<boolean | null> { return await (more ?? await bringMore())?.hasFile(this, id) ?? null; }
  async dropFiles(ids: string[]) { await (more ?? await bringMore())?.dropFiles(this, ids); }
  async keepReplies(all: Reply[]) { await (more ?? await bringMore())?.keepReplies(this, all); }
  async replies(): Promise<Reply[] | null> { return await (more ?? await bringMore())?.replies(this) ?? null; }
  async show(email: string, on: boolean) { await (more ?? await bringMore())?.show(this, email, on); }
  /** The mail goes, what the person wrote, pressed and chose stays. */
  async forgetMail() {
    this.opened.clear(); this.texts.clear(); this.seenAt = 0;
    await this.in(['about', 'rows', 'threads', 'pictures', 'writing'], 'readwrite', async (store) => {
      const about = store('about');
      for (const name of ['rows', 'threads', 'pictures'] as const) store(name).clear();
      for (const name of ['event', 'me', 'replies', 'seenAt', 'texts']) about.delete(name);
      about.put(true, 'old');
      for (const one of await answer(store('writing').getAll()) as Writing[]) if (!one.unsaved) store('writing').delete(one.id);
    });
  }
  close() { this.over = true; this.db?.close(); this.db = null; }
  /** Everything goes, at once (never depends on a lazy chunk so offline sign-out/refusal always wipes). */
  async wipe() {
    await this.in(STORES, 'readwrite', (store) => { for (const name of STORES) store(name).clear(); });
    this.close();
    if (this.factory) await wipeCopy(this.who, this.factory);
  }
}
export const wipeCopy = (who: Who, factory: IDBFactory) => new Promise<void>((done) => { const ask = factory.deleteDatabase(nameOf(who)); ask.onsuccess = ask.onerror = ask.onblocked = () => done(); });
