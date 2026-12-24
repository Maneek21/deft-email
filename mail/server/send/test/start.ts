/** One person with one made-up mailbox and one thread in it, through the whole server. */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { rig, until, type Page } from '../../../test/help/server.ts';
import type { FakeMail, FakeOptions } from '../../providers/fake/index.ts';

type Options = Parameters<typeof rig>[0];
export async function start(style: FakeOptions['style'] = 'folders', more: { rig?: Options; mail?: FakeMail; sendAs?: FakeOptions['sendAs'] } = {}) {
  const one = await rig(more.rig), maya = await one.signIn('u_maya'), { box, id } = one.connect('u_maya', 'maya@studio.example', { style, ...(more.sendAs ? { sendAs: more.sendAs } : {}) });
  box.deliver({ subject: 'Samples', messageId: 'a@x.example', text: 'Which paper?', at: Date.now() - 60_000, ...more.mail });
  await one.live(id);
  const [row] = one.store.mail(id).list({ list: 'inbox', limit: 1 }), thread = row!.id, message = one.store.mail(id).messages(thread)[0]!.id, ines = { name: 'Ines', email: 'ines@northwind.example' };
  const it = {
    one, box, mailbox: id, thread, message, ines, get maya() { return maya; },
    draft: async (given: object = {}, page: Page = maya) => (await page.ask('newDraft', { in: { mode: 'new', mailbox: id, to: [ines], subject: 'Samples', html: '<p>The grey one.</p>', key: crypto.randomUUID(), ...given } })).body,
    save: (draft: { id: string; revision: number }, change: object, page: Page = maya) => page.ask('saveDraft', { params: { id: draft.id }, in: { revision: draft.revision, ...change } }),
    drafts: async (page: Page = maya) => (await page.ask('drafts')).body.drafts,
    addFile: (draft: { id: string }, name: string, bytes: Uint8Array | string, type = 'application/octet-stream', page: Page = maya) => page.ask('addFile', { params: { id: draft.id }, body: typeof bytes === 'string' ? bytes : new Uint8Array(bytes), headers: { 'X-File-Name': encodeURIComponent(name), 'Content-Type': type } }),
    send: (draft: { id: string; revision: number }, given: object = {}, page: Page = maya) => page.ask('send', { params: { id: draft.id }, in: { revision: draft.revision, key: crypto.randomUUID(), ...given } }),
    settle: (outgoing: string, say: string, key: string = crypto.randomUUID(), page: Page = maya) => page.ask('settle', { params: { id: outgoing }, in: { key, say } }),
    takeBack: (outgoing: string) => maya.ask('takeBack', { params: { id: outgoing } }),
    all: async () => (await maya.ask('outgoing')).body.outgoing,
    out: async (which: string) => (await it.all()).find((mail: { id: string }) => mail.id === which),
    /** What the row says, also when it is closed. */
    row: (which: string) => one.store.db.prepare('SELECT * FROM outgoing WHERE id = ?').get(which) as { state: string; copy: string; mail: string | null; closed_at: number | null; draft: string; text: string | null; next_at: number | null; goes_at: number; tries: number },
    /** Time passes for the server. */
    go: (ms = 11_000) => { one.clock.ahead += ms; one.deps.inside.emit('outgoing', id); one.deps.inside.emit('check', id); },
    state: (which: string, wanted: string) => until(async () => { const mail = await it.out(which); return mail?.state === wanted && mail; }, `it did not become ${wanted}`),
    show: async () => (await maya.ask('thread', { params: { id: thread } })).body,
  };
  return it;
}
export type It = Awaited<ReturnType<typeof start>>;
export const quiet = (ms = 80) => new Promise<void>((done) => { setTimeout(done, ms); });
/** One is made at every start, so there are several. */
export const newest = (backups: string) => join(backups, readdirSync(backups).filter((name) => name.endsWith('.backup')).sort().at(-1)!);
