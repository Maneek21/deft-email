/** A store in a folder of its own, with made-up people and mail. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mime, type FakeMail } from '../../server/providers/fake/index.ts';
import type { RemoteMessage } from '../../server/providers/provider.ts';
import { openStore, type Store, type StoreOptions } from '../../server/store/index.ts';
import type { NewMail } from '../../server/store/mailbox.ts';

export const DEFT = 'https://team.example';
export function folder(): { path: string; remove(): void } {
  const path = mkdtempSync(join(tmpdir(), 'deft-email-'));
  return { path, remove: () => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) };
}
export const filesIn = (path: string) => ({ data: join(path, 'data'), key: null, keyFile: join(path, 'master.key') });
export const storeIn = (path: string, options: StoreOptions = {}): Store => openStore(filesIn(path), options);

let count = 0;
export function addPerson(store: Store, more: { name?: string; workspace?: string; role?: string; standing?: string; id?: string } = {}): string {
  const id = `p_${++count}`, name = more.name ?? 'Maya Lindqvist';
  store.db.prepare("INSERT INTO people (id, deft, workspace, person, name, email, role, workspace_name, standing, checked_at, profile_at, listed_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'Studio', ?, ?, ?, ?)")
    .run(id, DEFT, more.workspace ?? 'w_studio', more.id ?? `u_${id}`, name, `${name.split(' ')[0]!.toLowerCase()}@studio.example`, more.role ?? 'member', more.standing ?? 'in', store.now(), store.now(), store.now());
  return id;
}
export const addMailbox = (store: Store, person: string, name = 'Maya Lindqvist', email = 'maya@studio.example') => store.addMailbox({ person, kind: 'fake', name, email, signIn: { box: email } });

/** What the sync and the reader of mail would hand to the store together. */
export function newMail(mail: FakeMail & { ref?: string }): NewMail {
  const from = mail.from ?? { name: 'Ines Duarte', email: 'ines@northwind.example' }, to = mail.to ?? [{ name: 'Maya Lindqvist', email: 'maya@studio.example' }], at = mail.at ?? Date.now();
  const raw = mail.raw ?? mime({ ...mail, from, to, at });
  const remote: RemoteMessage = {
    ref: mail.ref ?? `ref/${++count}`, threadRef: mail.threadRef ?? null, place: mail.place ?? 'inbox', labels: mail.labels ?? [], unread: mail.unread ?? true, starred: mail.starred ?? false, at, raw, headers: null, size: raw.length,
  };
  const text = mail.text ?? '';
  return { remote, read: { from, to, cc: mail.cc ?? [], bcc: [], replyTo: [], subject: mail.subject ?? '', snippet: text.slice(0, 100), files: [], text, parts: { read: { html: mail.html ?? `<p>${text}</p>`, text } } } };
}
