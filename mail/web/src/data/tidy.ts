/** Keeping the copy on this device in order. It belongs to `Copy` and works on its fields; none of it is needed for the first picture. */
import type { Reply, ThreadRow } from '../../../shared/types.ts';
import { answer, Copy, DAYS, NAME, nameOf, type RowKept, type TextKept, type Who } from './copy.ts';
import type { Left } from './forms.ts';
import type { Upload } from './uploads.ts';
import type { Writing } from './versions.ts';
import type { Waiting } from './waiting.ts';

/** A mailbox was taken away: nothing of it stays here. */
export async function forgetMailbox(c: Copy, id: string) {
  await c.index(['rows'], async (store, texts) => {
    const [rows, threads] = await Promise.all([answer(store('rows').getAll()) as Promise<RowKept[]>, answer(store('threads').getAll()) as Promise<TextKept[]>]);
    c.drop(store, texts, [...new Set([...rows.filter((one) => one.row.mailbox === id), ...threads.filter((one) => one.thread.mailbox === id)].map((one) => one.id))]);
  });
  await c.in(['about'], 'readwrite', async (store) => { const all = await answer(store('about').get('replies')) as Reply[] | undefined; if (all) store('about').put(all.filter((one) => one.mailbox !== id), 'replies'); });
}
export async function trim(c: Copy, now: number) {
  await c.index(['rows'], async (store, texts) => {
    const [all, keys] = await Promise.all([answer(store('rows').getAll()) as Promise<RowKept[]>, answer(store('threads').getAllKeys()) as Promise<string[]>]);
    const stay = new Set(c.staying(all, now).map(({ row }) => row.id));
    c.drop(store, texts, [...new Set([...all.map((one) => one.id), ...keys, ...texts.keys()])].filter((id) => !stay.has(id)));
  });
}
/** The next texts to fetch for the inbox. What would be thrown away again is not among them. */
export function missing(c: Copy, rows: Iterable<ThreadRow>, now: number, most: number): string[] {
  const all = [...rows].map((row) => ({ row, opened: c.opened.get(row.id) ?? 0 }));
  return c.staying(all, now).filter(({ row }) => row.places.includes('inbox') && row.at > now - DAYS && (c.texts.get(row.id) ?? -1) < row.version).slice(0, most).map(({ row }) => row.id);
}

/** Copies of other people on this device that nobody opened for 30 days lose their mail too. */
export async function sweep(factory: IDBFactory, mine: Who, now: number) {
  for (const { name } of await (async () => factory.databases?.())().catch(() => []) ?? []) {
    if (!name?.startsWith(NAME) || name === nameOf(mine)) continue;
    const [deft = '', workspace = '', person = ''] = JSON.parse(name.slice(NAME.length)) as string[], copy = await Copy.open({ deft, workspace, person }, factory);
    await copy.read(now);
    copy.close();
  }
}
/** What no tab has brought to the server yet: drafts, presses, drafts whose files still go up, and what was typed in forms when a sign-in ran out. */
export async function unsent(c: Copy): Promise<{ drafts: string[]; presses: number[]; /** For Deft, and not settled. */ open: number[]; forms: string[] } | null> {
  return c.in(['about', 'writing', 'waiting', 'files'], 'readonly', async (store) => {
    const [forms = [], writing, waiting, files] = await Promise.all([answer(store('about').get('forms')) as Promise<Left[] | undefined>, answer(store('writing').getAll()) as Promise<Writing[]>, answer(store('waiting').getAll()) as Promise<Waiting[]>, answer(store('files').getAll()) as Promise<Upload[]>]), here = new Set(writing.filter((one) => one.thrown === undefined).map((one) => one.id));
    return { drafts: [...new Set([...writing.filter((one) => one.unsaved && one.thrown === undefined).map((one) => one.id), ...files.filter((one) => here.has(one.draft)).map((one) => one.draft)])], presses: waiting.filter((one) => !one.open).map((one) => one.n), open: waiting.filter((one) => one.open).map((one) => one.n), // An address and its servers are one form for whoever types them.
      forms: forms.flatMap((one) => Object.keys(one.forms).filter((name) => !(name.startsWith('servers ') && 'connect' in one.forms)).map((name) => `${one.id} ${name}`)) };
  });
}
