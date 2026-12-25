/**
 * The local copy: what the page can show before the server has answered, and what a person did that the server does not have yet.
 * One database for each Deft address, workspace and person. Without a database (a private window) everything still works, only nothing is kept.
 */
import type { Message, Thread, ThreadRow } from '../../../shared/types.ts';
import type { Out } from './routes.ts';
import { sends, type Waiting } from './waiting.ts';
import type { Writing } from './drafts.ts';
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
const STORES = ['about', 'rows', 'threads', 'pictures', 'waiting', 'writing', 'files'] as const;
type Store = (typeof STORES)[number];

const answer = <T>(ask: IDBRequest<T>) => new Promise<T>((done, fail) => { ask.onsuccess = () => done(ask.result); ask.onerror = () => fail(ask.error!); });

export class Copy {
  private readonly db: IDBDatabase | null;
  private readonly factory: IDBFactory | null;
  readonly who: Who;
  /** When a thread was last opened, to know what to keep. */
  private opened = new Map<string, number>();
  /** The version of each text that is here, so that nothing is fetched twice. */
  readonly texts = new Map<string, number>();
  private seenAt = 0;

  private constructor(db: IDBDatabase | null, factory: IDBFactory | null, who: Who) { this.db = db; this.factory = factory; this.who = who; }
  static async open(who: Who, factory: IDBFactory | null = globalThis.indexedDB ?? null): Promise<Copy> {
    if (!factory) return new Copy(null, null, who);
    try {
      const ask = factory.open(nameOf(who), 2);
      ask.onupgradeneeded = ({ oldVersion }) => {
        const db = ask.result;
        db.createObjectStore('files', { keyPath: 'id' });
        if (oldVersion) return;
        db.createObjectStore('about');
        for (const [name, key] of [['rows', 'id'], ['threads', 'id'], ['pictures', 'key'], ['waiting', 'n'], ['writing', 'id']] as const) db.createObjectStore(name, { keyPath: key });
        ask.transaction!.objectStore('pictures').createIndex('thread', 'thread');
      };
      const db = await answer(ask);
      // Another page of ours wants to throw it away.
      db.onversionchange = () => db.close();
      return new Copy(db, factory, who);
    } catch { return new Copy(null, null, who); }
  }

  /** One transaction. It resolves when everything in it is on the disk. A failing copy never stops the mail: it is only a copy. */
  private async in<T>(stores: readonly Store[], mode: IDBTransactionMode, work: (store: (name: Store) => IDBObjectStore) => T | Promise<T>): Promise<T | null> {
    if (!this.db) return null;
    try {
      const run = this.db.transaction([...stores], mode, { durability: 'relaxed' });
      const over = new Promise<void>((done, fail) => { run.oncomplete = () => done(); run.onabort = run.onerror = () => fail(run.error ?? new Error('aborted')); });
      over.catch(() => {});
      const result = await work((name) => run.objectStore(name));
      if (mode === 'readwrite') await over;
      return result;
    } catch { return null; }
  }

  /** Everything the first picture needs, in one go. */
  async read(now: number): Promise<Kept> {
    const none: Kept = { me: null, event: null, rows: [], waiting: [], writing: [], files: [], tooOld: false };
    const all = await this.in(STORES, 'readonly', (store) => Promise.all([
      answer(store('about').get('me')) as Promise<Me | undefined>, answer(store('about').get('event')) as Promise<number | undefined>, answer(store('about').get('seenAt')) as Promise<number | undefined>,
      answer(store('rows').getAll()) as Promise<RowKept[]>, answer(store('waiting').getAll()) as Promise<Waiting[]>, answer(store('writing').getAll()) as Promise<Writing[]>, answer(store('about').get('texts')) as Promise<Map<string, number> | undefined>, answer(store('files').getAll()) as Promise<Upload[]>,
    ]));
    if (!all) return none;
    const [me, event, seenAt = 0, rows, waiting, writing, texts, files] = all;
    this.seenAt = seenAt;
    // A clock that was turned back must not make old mail look new, so the distance counts in both directions.
    if (me && Math.abs(now - seenAt) > DAYS) { await this.forgetMail(); return { ...none, waiting, writing: writing.filter((one) => one.unsaved), files, tooOld: true }; }
    for (const one of rows) if (one.opened) this.opened.set(one.id, one.opened);
    texts?.forEach((version, id) => this.texts.set(id, version));
    return { me: me ?? null, event: event ?? null, rows: rows.map((one) => one.row), waiting, writing, files, tooOld: false };
  }
  /** Too long since the server last answered. */
  tooOld(now: number) { return this.seenAt > 0 && Math.abs(now - this.seenAt) > DAYS; }

  private keeps(row: ThreadRow, now: number) { return (row.places.includes('inbox') && row.at > now - DAYS) || (this.opened.get(row.id) ?? 0) > now - DAYS; }

  /** What the server said. The number of the last event is written together with what it brought, never before. */
  async save(change: { rows?: ThreadRow[]; gone?: string[]; event?: number; me?: Me }, now: number) {
    this.seenAt = Math.max(this.seenAt, now);
    await this.in(['about', 'rows', 'threads', 'pictures'], 'readwrite', (store) => {
      const about = store('about'), rows = store('rows'), drop = [...(change.gone ?? [])];
      about.put(this.seenAt, 'seenAt');
      if (change.me) about.put(change.me, 'me');
      if (change.event !== undefined) about.put(change.event, 'event');
      for (const row of change.rows ?? []) if (this.keeps(row, now)) rows.put({ id: row.id, row, opened: this.opened.get(row.id) ?? 0 } satisfies RowKept); else drop.push(row.id);
      if (drop.length) this.drop(store, drop);
    });
  }
  private drop(store: (name: Store) => IDBObjectStore, ids: string[]) {
    const pictures = store('pictures').index('thread');
    for (const id of ids) {
      store('rows').delete(id);
      this.opened.delete(id);
      if (!this.texts.delete(id)) continue;
      store('threads').delete(id);
      pictures.getAllKeys(id).onsuccess = (event) => { for (const key of (event.target as IDBRequest<IDBValidKey[]>).result) store('pictures').delete(key); };
    }
    store('about').put(new Map(this.texts), 'texts');
  }
  /** A mailbox was taken away: nothing of it stays here. */
  async forgetMailbox(id: string) {
    await this.in(['about', 'rows', 'threads', 'pictures'], 'readwrite', async (store) => {
      const [rows, threads] = await Promise.all([answer(store('rows').getAll()) as Promise<RowKept[]>, answer(store('threads').getAll()) as Promise<TextKept[]>]);
      this.drop(store, [...new Set([...rows.filter((one) => one.row.mailbox === id), ...threads.filter((one) => one.thread.mailbox === id)].map((one) => one.id))]);
    });
  }
  /** Never more than 1,000 threads, and nothing older than 30 days. */
  async trim(now: number) {
    await this.in(['about', 'rows', 'threads', 'pictures'], 'readwrite', async (store) => {
      const all = await answer(store('rows').getAll()) as RowKept[];
      const keep = all.filter((one) => this.keeps(one.row, now)).sort((a, b) => Math.max(b.row.at, b.opened) - Math.max(a.row.at, a.opened)).slice(0, THREADS), ids = new Set(keep.map((one) => one.id));
      this.drop(store, [...new Set([...all.map((one) => one.id), ...this.texts.keys()])].filter((id) => !ids.has(id)));
    });
  }

  async thread(id: string): Promise<Thread | null> {
    if (!this.texts.has(id)) return null;
    return (await this.in(['threads'], 'readonly', (store) => answer(store('threads').get(id)) as Promise<TextKept | undefined>))?.thread ?? null;
  }
  /** Texts for threads whose rows are kept. */
  async keepThreads(threads: Thread[], now: number, opened = false) {
    const mine = threads.filter((one) => { if (opened) this.opened.set(one.id, now); return this.keeps(one, now) && (this.texts.get(one.id) ?? -1) <= one.version; });
    if (!mine.length) return;
    await this.in(['about', 'rows', 'threads'], 'readwrite', (store) => {
      for (const thread of mine) {
        const { messages: _, ...row } = thread;
        store('threads').put({ id: thread.id, thread } satisfies TextKept);
        store('rows').put({ id: thread.id, row, opened: this.opened.get(thread.id) ?? 0 } satisfies RowKept);
        this.texts.set(thread.id, thread.version);
      }
      store('about').put(new Map(this.texts), 'texts');
    });
  }
  /** The person looked at it, so it stays for 30 days wherever it is. */
  async open(row: ThreadRow, now: number) {
    this.opened.set(row.id, now);
    await this.in(['rows'], 'readwrite', (store) => { store('rows').put({ id: row.id, row, opened: now } satisfies RowKept); });
  }

  async picture(message: Message, file: string): Promise<Blob | null> { return (await this.in(['pictures'], 'readonly', (store) => answer(store('pictures').get(`${message.id}/${file}`)) as Promise<PictureKept | undefined>))?.blob ?? null; }
  async keepPicture(message: Message, file: string, blob: Blob) {
    if (!this.texts.has(message.thread)) return;
    await this.in(['pictures'], 'readwrite', (store) => { store('pictures').put({ key: `${message.id}/${file}`, thread: message.thread, blob } satisfies PictureKept); });
  }

  /** False when this browser could not write it down. */
  async keepWaiting(one: Waiting): Promise<boolean> { return (await this.in(['waiting'], 'readwrite', (store) => { store('waiting').put(one); return true; })) ?? false; }
  async dropWaiting(...ns: number[]) { await this.in(['waiting'], 'readwrite', (store) => { for (const n of ns) store('waiting').delete(n); }); }
  /** One look at a waiting thing and what follows from it, in one step: no other page of this person comes between the two. */
  private async step<T>(n: number, work: (row: Waiting | undefined, put: (row: Waiting) => void, drop: () => void) => T): Promise<T | null> {
    return this.in(['waiting'], 'readwrite', async (store) => { const all = store('waiting'); return work(await answer(all.get(n)) as Waiting | undefined, (row) => { all.put(row); }, () => { all.delete(n); }); });
  }
  /**
   * Takes a waiting thing for one try. `gone`: it was stopped or done in another page. `busy`: another page is at it.
   * `leaves`: the try goes over the line now, and from here on it can not be stopped any more. Null: this browser keeps nothing, so there is no other page either.
   */
  async claim(n: number, by: string, now: number, leaves = false): Promise<Waiting | 'gone' | 'busy' | null> {
    return this.step<Waiting | 'gone' | 'busy'>(n, (row, put) => {
      if (!row || row.open) return 'gone';
      if (row.taken && row.taken.by !== by && Math.abs(now - row.taken.at) < TAKEN) return 'busy';
      // A page that took it and never said what came of it was closed in the middle.
      const mine: Waiting = { ...row, taken: { by, at: now }, ...(row.taken && row.taken.by !== by ? { tried: true } : {}), ...(leaves ? { left: true } : {}) };
      put(mine);
      return mine;
    });
  }
  /** After a try that did not end it: other pages may take it. */
  async release(n: number, by: string, tried: boolean): Promise<void> {
    await this.step(n, (row, put) => { if (row?.taken?.by !== by) return; const { taken: _, ...rest } = row; put({ ...rest, ...(tried ? { tried } : {}) }); });
  }
  /** Stops a waiting thing. False: it may have left, here or from another page, or it is not there any more. Null: this browser keeps nothing. */
  async withdraw(n: number, now: number): Promise<boolean | null> {
    return this.step(n, (row, _, drop) => {
      // What goes out as mail says so in the moment it leaves. Everything else is on its way as soon as a page has it.
      if (!row || row.left || (!sends(row) && (row.tried || (row.taken && Math.abs(now - row.taken.at) < TAKEN)))) return false;
      drop();
      return true;
    });
  }
  /** False when this browser keeps nothing. */
  async keepWriting(one: Writing): Promise<boolean> { return (await this.in(['writing'], 'readwrite', (store) => { store('writing').put(one); return true; })) ?? false; }
  async dropWriting(id: string) { await this.in(['writing'], 'readwrite', (store) => { store('writing').delete(id); }); }

  async keepFile(one: Upload) { await this.in(['files'], 'readwrite', (store) => { store('files').put(one); }); }
  async dropFiles(ids: string[]) { await this.in(['files'], 'readwrite', (store) => { for (const id of ids) store('files').delete(id); }); }

  /** The mail goes, what the person wrote and pressed stays. */
  async forgetMail() {
    this.opened.clear(); this.texts.clear(); this.seenAt = 0;
    await this.in(['about', 'rows', 'threads', 'pictures', 'writing'], 'readwrite', async (store) => {
      for (const name of ['about', 'rows', 'threads', 'pictures'] as const) store(name).clear();
      for (const one of await answer(store('writing').getAll()) as Writing[]) if (!one.unsaved) store('writing').delete(one.id);
    });
  }
  /** Copies of other people on this device that nobody opened for 30 days lose their mail too. */
  static async sweep(factory: IDBFactory, mine: Who, now: number) {
    for (const { name } of await factory.databases?.().catch(() => []) ?? []) {
      if (!name?.startsWith(NAME) || name === nameOf(mine)) continue;
      const [deft = '', workspace = '', person = ''] = JSON.parse(name.slice(NAME.length)) as string[], copy = await Copy.open({ deft, workspace, person }, factory);
      await copy.read(now);
      copy.close();
    }
  }
  close() { this.db?.close(); }
  /** Everything goes, at once. */
  async wipe() {
    // Emptied first: deleting waits for every other page that has it open.
    await this.in(STORES, 'readwrite', (store) => { for (const name of STORES) store(name).clear(); });
    this.db?.close();
    if (this.factory) await wipeCopy(this.who, this.factory);
  }
}
export const wipeCopy = (who: Who, factory: IDBFactory) => new Promise<void>((done) => { const ask = factory.deleteDatabase(nameOf(who)); ask.onsuccess = ask.onerror = ask.onblocked = () => done(); });
