/** A mailbox with rules, for tests: the whole server, a made-up mailbox behind it, and what stands where on both sides. */
import { randomUUID } from 'node:crypto';
import type { Label, Rule, RuleThen, RuleWhen, Thread, ThreadRow } from '../../../shared/types.ts';
import { rig, until, type Page } from '../../../test/help/server.ts';
import type { FakeMail, FakeOptions } from '../../providers/fake/index.ts';

export const BEA = { name: 'Bea Oduya', email: 'bea@northwind.example' }, INES = { name: 'Ines Duarte', email: 'ines@harbour.example' };
export type World = Awaited<ReturnType<typeof world>>;
export async function world(style: FakeOptions['style'] = 'labels', options: Parameters<typeof rig>[0] = {}, more: Partial<FakeOptions> = {}) {
  const one = await rig(options);
  let maya = await one.signIn('u_maya');
  const { box, id } = one.connect('u_maya', 'maya@studio.example', { style, now: one.now, labels: [{ ref: 'studio', name: 'Studio', color: null }, { ref: 'clients', name: 'Clients', color: null }], ...more });
  const file = () => one.store.mail(id), page = (as?: Page) => as ?? maya;
  const it = {
    one, box, id, style, file,
    get maya() { return maya; },
    /** After a restore everybody signs in again. */
    async signIn() { maya = await one.signIn('u_maya'); },
    label: (name: string): Label => file().labels().find((label) => label.name === name)!,
    rules: async (as?: Page): Promise<Rule[]> => (await page(as).ask('rules', { params: { id }, in: { since: 0 } })).body.rules,
    make: async (when: RuleWhen, then: RuleThen, given: object = {}, as?: Page) => { const { status, body } = await page(as).ask('newRule', { params: { id }, in: { key: randomUUID(), when, then, ...given } }); if (status !== 200) throw new Error(JSON.stringify(body)); return body as { rule: Rule; did: { id: string; rows: ThreadRow[]; undoUntil: number; filed: number } | null }; },
    /** The provider has a new mail, and it is here. */
    async comes(mail: FakeMail & { subject: string }) { const ref = box.deliver({ from: BEA, ...mail }); await until(() => it.here(mail.subject), `${mail.subject} did not come`); return ref; },
    here: (subject: string) => { const name = file().db.prepare("SELECT name FROM messages WHERE head ->> '$.subject' = ? ORDER BY id DESC").pluck().get(subject) as string | undefined; return name === undefined ? null : file().message(name); },
    row: (subject: string): ThreadRow | undefined => { const mail = it.here(subject); return mail ? file().row(mail.thread) as unknown as ThreadRow : undefined; },
    thread: async (subject: string, as?: Page): Promise<Thread> => (await page(as).ask('thread', { params: { id: it.here(subject)!.thread } })).body,
    /** Where a mail stands here, and where the provider has it, in the same words. */
    stands(subject: string) { const mail = it.here(subject)!; return tell(mail.remotePlace, mail.labels.map((label) => file().labels().find((other) => other.id === label)?.name ?? '?'), mail.unread, mail.starred); },
    there(subject: string) { const mail = box.mails().find((other) => Buffer.from(other.raw).toString('latin1').includes(`Subject: ${subject}\r\n`))!; return tell(mail.place, mail.labels.map((ref) => box.options.labels.find((label) => label.ref === ref)?.name ?? '?'), mail.unread, mail.starred); },
    /** The provider has heard all, and has it like we do. */
    async settled() {
      await until(() => (one.store.db.prepare('SELECT count(*) FROM wishes').pluck().get() as number) === 0, 'the provider has not heard it');
      await it.looked();
    },
    /** The keeper has asked once more, from the beginning, what is new. */
    async looked() { const n = box.calls.changes ?? 0; one.deps.inside.emit('check', id); await until(() => (box.calls.changes ?? 0) >= n + 2 || (one.deps.inside.emit('check', id), false), 'nobody looked'); },
    act: async (subject: string, what: object, as?: Page) => { const row = it.row(subject)!, { body } = await page(as).ask('act', { in: { id: randomUUID(), threads: [{ id: row.id, seen: row.version }], ...what } }); return body; },
    putBack: (subject: string, as?: Page, action = randomUUID()) => page(as).ask('putBack', { params: { id: it.here(subject)!.thread }, in: { id: action } }),
    undo: (action: string, as?: Page) => page(as).ask('undo', { params: { id: action } }),
    /** The server ends and begins again. */
    async restart(between: () => void | Promise<void> = () => {}) { await one.restart(between); const { session, server } = maya; maya = one.page(session); maya.server = server; },
    live: () => one.live(id), stop: () => one.stop(),
  };
  return it;
}
const tell = (place: string, labels: string[], unread: boolean, starred: boolean): string => [place, ...labels.sort(), ...(unread ? [] : ['read']), ...(starred ? ['star'] : [])].join(' ');
