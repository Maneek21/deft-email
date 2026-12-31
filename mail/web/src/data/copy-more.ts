/** What of the copy comes after the first list. A write waits for this part (`late` in copy.ts), so nothing that a person pressed or wrote may be in here. */
import type { Message, Reply, Thread, ThreadRow } from '../../../shared/types.ts';
import type { Upload } from './uploads.ts';
import { answer, DAYS, type Copy, type Me, type RowKept, type Store, type TextKept } from './copy.ts';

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
