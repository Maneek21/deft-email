/** Data of the version before, and a server that was set back to a backup. */
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { until } from '../../test/help/server.ts';
import { filesIn, folder } from '../../test/help/store.ts';
import { restore } from '../store/restore.ts';
import { BEA, begin, devices, got, on, one, quiet, rows, service, world } from './test/start.ts';

world();
let place: ReturnType<typeof folder>, backups: string;
beforeEach(() => { place = folder(); mkdirSync(backups = join(place.path, 'backups')); });
afterEach(() => place.remove());

test('a store of the version before opens, keeps everything, and mail that is there already is not told', async () => {
  const { maya: before, box, id } = await begin();
  box.deliver({ from: BEA, subject: 'From before', messageId: 'before@x.example' });
  await one.live(id);
  const { thread } = one.store.mail(id).byRef(box.mails()[0]!.ref)!;
  await before.ask('newDraft', { in: { mode: 'new', mailbox: id, key: crypto.randomUUID(), subject: 'Mine' } });
  await before.ask('settings', { in: { notify: 'all' } });
  const seen = (await before.ask('thread', { params: { id: thread } })).body.version;
  expect((await before.ask('act', { in: { id: crypto.randomUUID(), threads: [{ id: thread, seen }], do: 'star', star: true } })).status).toBe(200);
  await until(() => box.mails()[0]!.starred, 'it has no star');
  // The form it had there: every step but the ones of this part.
  one.store.db.exec("DROP TABLE push_mail; DROP TABLE push_devices; DROP TABLE push_ended; DELETE FROM meta WHERE key = 'form of push'");
  await one.restart();
  await one.live(id);
  const maya = one.page(before.session);
  maya.server = before.server;
  const { body: me } = await maya.ask('me'), { body: list } = await maya.ask('threads', { in: { where: 'inbox' } }), { body: drafts } = await maya.ask('drafts');
  expect([me.settings.notify, list.threads.map((row: { subject: string; starred: boolean }) => [row.subject, row.starred]), drafts.drafts.map((it: { subject: string }) => it.subject)]).toEqual(['all', [['From before', true]], ['Mine']]);
  const browser = service.browser();
  await on(maya, browser);
  box.deliver({ from: BEA, subject: 'From now on' });
  expect((await got(browser)).map((it) => it.said.body)).toEqual(['From now on']);
});

test('after a restore no address is used any more, and mail that was told is not told again to whoever signs in anew', async () => {
  const { maya, box, id } = await begin('labels', { path: place.path, config: { backups } }), browser = service.browser(), files = filesIn(place.path);
  await one.live(id);
  await on(maya, browser);
  const { key } = (await maya.ask('deviceKey')).body;
  box.deliver({ from: BEA, subject: 'Told', messageId: 'told@x.example' });
  await got(browser);
  await one.deps.backup.run();
  box.deliver({ from: BEA, subject: 'After the copy' });
  await got(browser, 2);
  await one.restart(() => { restore(files, join(backups, readdirSync(backups).filter((name) => name.endsWith('.backup')).at(-1)!), () => {}); });
  await until(() => rows() === 0, 'the address is still here');
  const again = await one.signIn('u_maya');
  await one.live(id);
  // The same keys as before: a browser that was told by this server knows it again.
  expect((await again.ask('deviceKey')).body.key).toBe(key);
  await on(again, browser);
  await quiet();
  expect(browser.got.length).toBe(2);
  box.deliver({ from: BEA, subject: 'The next' });
  expect((await got(browser, 3)).at(-1)!.said.body).toBe('The next');
  expect((await devices(again)).length).toBe(1);
});
