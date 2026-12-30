/** Post-list local copy operations, loaded after the first list is drawn. */
import type { Message, Reply, Thread, ThreadRow } from '../../../shared/types.ts';
import { pressOf, sends, type SendRequest, type Waiting } from './waiting.ts';
import type { Writing } from './versions.ts';
import type { Upload } from './uploads.ts';
import { answer, DAYS, TAKEN, type Copy, type Me, type RowKept, type Store, type TextKept } from './copy.ts';

type PictureKept = { key: string; thread: string; blob: Blob };

async function putRow(copy: Copy, rows: IDBObjectStore, row: ThreadRow, opened = copy.opened.get(row.id) ?? 0) {
  const old = await answer(rows.get(row.id)) as RowKept | undefined;
  rows.put({ id: row.id, row: old && old.row.version > row.version ? old.row : row, opened: Math.max(opened, old?.opened ?? 0) } satisfies RowKept);
}

export async function save(copy: Copy, change: { rows?: ThreadRow[]; gone?: string[]; event?: number; me?: Me }, now: number) {
  const some = Boolean(change.rows?.length || change.gone?.length), about = async (store: (name: Store) => IDBObjectStore) => {
    const all = store('about'), [event, me] = await Promise.all([answer(all.get('event')) as Promise<number | undefined>, answer(all.get('me')) as Promise<Me | undefined>]);
    all.put(copy.seenAt, 'seenAt');
    if (change.me && !(me && me.server === change.me.server && me.event > change.me.event)) { all.put(change.me, 'me'); all.delete('old'); }
    if (change.event !== undefined && !((event ?? 0) > change.event && me?.server === (change.me ?? me)?.server)) all.put(change.event, 'event');
  };
  if (!some) return void await copy.in(['about'], 'readwrite', about);
  await copy.index(['rows'], async (store, texts) => {
    const rows = store('rows'), drop = [...(change.gone ?? [])];
    await about(store);
    await Promise.all((change.rows ?? []).map(async (row) => {
      const old = await answer(rows.get(row.id)) as RowKept | undefined;
      if (copy.keeps(row, now) || (old?.opened ?? 0) > now - DAYS) return putRow(copy, rows, row);
      if (!old || old.row.version <= row.version) drop.push(row.id);
    }));
    copy.drop(store, texts, drop);
  });
}

export async function keepThreads(copy: Copy, threads: Thread[], now: number, opened = false) {
  if (opened) for (const one of threads) copy.opened.set(one.id, now);
  const mine = threads.filter((one) => copy.keeps(one, now));
  if (!mine.length) return;
  await copy.index(['rows'], async (store, texts) => {
    for (const thread of mine) {
      const { messages: _, ...row } = thread;
      await putRow(copy, store('rows'), row);
      if ((texts.get(thread.id) ?? -1) > thread.version) continue;
      store('threads').put({ id: thread.id, thread } satisfies TextKept);
      texts.set(thread.id, thread.version);
    }
  });
}

export async function openRow(copy: Copy, row: ThreadRow, now: number) {
  copy.opened.set(row.id, now);
  await copy.in(['rows'], 'readwrite', (store) => putRow(copy, store('rows'), row, now));
}

export async function picture(copy: Copy, message: Message, file: string): Promise<Blob | null> {
  return (await copy.in(['pictures'], 'readonly', (store) => answer(store('pictures').get(`${message.id}/${file}`)) as Promise<PictureKept | undefined>))?.blob ?? null;
}

export async function keepPicture(copy: Copy, message: Message, file: string, blob: Blob) {
  if (!copy.texts.has(message.thread)) return;
  await copy.in(['pictures'], 'readwrite', (store) => { store('pictures').put({ key: `${message.id}/${file}`, thread: message.thread, blob } satisfies PictureKept); });
}

export async function keepWaiting(copy: Copy, one: Waiting): Promise<number | null> {
  const press = pressOf(one.what);
  return copy.words(['waiting'], async (store) => {
    const all = store('waiting');
    let { n } = one;
    for (let old; (old = await answer(all.get(n)) as Waiting | undefined) && pressOf(old.what) !== press;) n++;
    all.put({ ...one, n });
    return n;
  });
}

export async function dropWaiting(copy: Copy, ...ns: number[]) {
  await copy.in(['waiting'], 'readwrite', (store) => { for (const n of ns) store('waiting').delete(n); });
}

const step = async <T>(copy: Copy, n: number, work: (row: Waiting | undefined, put: (row: Waiting) => void, drop: () => void) => T): Promise<T | null> =>
  copy.in(['waiting'], 'readwrite', async (store) => { const all = store('waiting'); return work(await answer(all.get(n)) as Waiting | undefined, (row) => { all.put(row); }, () => { all.delete(n); }); });

export async function claim(copy: Copy, n: number, by: string, now: number, leaves = false, request?: SendRequest, open: ReadonlySet<string> | null = null): Promise<Waiting | 'gone' | 'busy' | null> {
  return step<Waiting | 'gone' | 'busy'>(copy, n, (row, put) => {
    if (!row || row.open) return 'gone';
    if (row.taken && row.taken.by !== by && Math.abs(now - row.taken.at) < TAKEN && (open?.has(row.taken.by) ?? true)) return 'busy';
    if (row.what.is === 'send' && !row.what.request && row.by && row.by !== by && open?.has(row.by)) return 'busy';
    const mine: Waiting = { ...row, taken: { by, at: now }, ...(row.taken && row.taken.by !== by ? { tried: true } : {}), ...(leaves ? { left: true } : {}), ...(request && row.what.is === 'send' && !row.what.request ? { what: { ...row.what, request } } : {}) };
    put(mine);
    return mine;
  });
}

export async function release(copy: Copy, n: number, by: string, tried: boolean): Promise<void> {
  await step(copy, n, (row, put) => { if (row?.taken?.by !== by) return; const { taken: _, ...rest } = row; put({ ...rest, ...(tried ? { tried } : {}) }); });
}

export async function withdraw(copy: Copy, n: number, press?: string): Promise<boolean | null> {
  return step(copy, n, (row, _, drop) => {
    if (!row || row.left || (press && press !== pressOf(row.what)) || (!sends(row) && !(press && row.open) && (row.tried || row.taken))) return false;
    drop();
    return true;
  });
}

export async function written(copy: Copy): Promise<{ writing: Writing[]; files: Upload[] } | null> {
  return copy.in(['writing', 'files'], 'readonly', async (store) => { const [w, files] = await Promise.all([answer(store('writing').getAll()) as Promise<Writing[]>, answer(store('files').getAll()) as Promise<Upload[]>]); return { writing: w, files }; });
}

export async function keepFile(copy: Copy, one: Upload): Promise<boolean> {
  return (await copy.words(['files'], (store) => { store('files').put(one); return true; })) ?? false;
}

export async function hasFile(copy: Copy, id: string): Promise<boolean | null> {
  return copy.in(['files'], 'readonly', async (store) => await answer(store('files').getKey(id)) !== undefined);
}

export async function dropFiles(copy: Copy, ids: string[]) {
  await copy.in(['files'], 'readwrite', (store) => { for (const id of ids) store('files').delete(id); });
}

export async function keepReplies(copy: Copy, all: Reply[]) {
  await copy.in(['about'], 'readwrite', async (store) => { store('about').put(all, 'replies'); });
}

export async function replies(copy: Copy): Promise<Reply[] | null> {
  return await copy.in(['about'], 'readonly', async (store) => await answer(store('about').get('replies')) as Reply[] | undefined) ?? null;
}

export async function show(copy: Copy, email: string, on: boolean) {
  await copy.in(['about'], 'readwrite', async (store) => { const all = new Set(await answer(store('about').get('shows')) as string[] | undefined); if (on) all.add(email); else all.delete(email); store('about').put([...all], 'shows'); });
}

export type { RowKept };
export { DAYS };
