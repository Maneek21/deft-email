/** The disk is gone, and the server is set back to its last copy. What was done since then is not in it, and nothing of that may be done a second time. */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { FakeMailbox } from '../../../server/providers/fake/index.ts';
import { timeOf } from '../../../server/store/backup.ts';
import { restore } from '../../../server/store/restore.ts';
import { expect, outgoing, test, until } from './hands.ts';

const PAPER = 'Paper samples for the spring book', LUNCH = 'Lunch on Thursday', PROOF = 'Proof of the cover';
test.use({ begin: { backups: true } });
test('set back to a copy: the list is as at the provider, what may have gone out asks first, and work goes on', async ({ way }) => {
  test.setTimeout(60_000);
  const { one, page } = way;
  // Every session ends with it, and what the page asks in that moment is answered so.
  way.watch.quietly(/ (401|409|503)$/);
  // Before the copy: an answer for tomorrow, and one that is only begun.
  await way.open(PAPER);
  await way.write('reply');
  await way.say('Number 14, please.');
  await way.saved();
  if (way.hand === 'keys') await page.keyboard.press('ControlOrMeta+Shift+Enter'); else await way.press(way.button('Send later', way.composer));
  await way.choose(/^Tomorrow morning/);
  await until(() => outgoing(way, `Re: ${PAPER}`)?.state === 'scheduled');
  await way.list();
  await way.open(LUNCH);
  await way.write('reply');
  await way.say('Noon is');
  await way.saved();
  await one.deps.backup.run();

  // After it: the one for tomorrow goes now, the other one is finished and sent, and a mail is put away.
  await page.keyboard.type(' good.');
  await way.saved();
  await way.send();
  await way.gone(1);
  await way.goTo('Scheduled');
  await way.openWritten(PAPER);
  await way.press(way.button('Send now', page.locator('main')));
  await way.gone(2);
  // Somebody deletes it in Sent. What lies there would answer for itself later.
  await until(() => one.store.db.prepare("SELECT 1 FROM outgoing WHERE subject = ? AND copy = 'filed'").get(`Re: ${PAPER}`), 'it does not lie in Sent');
  const box = way.maya.box as FakeMailbox;
  box.removeElsewhere(box.mails('sent').find((mail) => Buffer.from(mail.raw).includes(`Subject: Re: ${PAPER}`))!.ref);
  await way.goTo('Inbox');
  await way.open(PROOF);
  await way.act('archive');
  await way.lies('proof-1@made-up.example', 'archive');

  const { backups, data, key, keyFile } = one.config, newest = readdirSync(backups!).filter((name) => timeOf(name) !== null).sort().at(-1)!;
  await one.restart(() => restore({ data, key, keyFile }, join(backups!, newest), () => {}, one.now()));
  await expect(page.getByRole('heading', { name: 'Welcome back, Maya' })).toBeVisible({ timeout: 20_000 });
  // The one who looks at the end was put out like everybody.
  way.caller.server = way.caller.session = null;
  await one.signIn('u_maya', way.caller);
  await way.press(way.button('Sign in with Deft'));
  await way.allow();
  await expect(way.row(PAPER)).toBeVisible();
  // The provider knows better than the copy.
  await expect(way.row(PROOF)).toHaveCount(0, { timeout: 15_000 });
  way.later(24 * 3_600_000);
  await until(() => outgoing(way, `Re: ${PAPER}`)?.state === 'on-hold');
  await page.waitForTimeout(500);
  expect(way.went.length).toBe(2);
  // It asks what became of the mail, and the person says it.
  await way.goTo('Scheduled');
  await way.openWritten(PAPER);
  await expect(page.getByRole('region', { name: 'Messages' }).getByRole('alert')).toContainText('It may have gone out already.');
  await way.press(way.button('It was sent', page.locator('main')));
  await until(() => (one.store.db.prepare('SELECT count(*) FROM outgoing WHERE closed_at IS NULL').pluck().get() as number) === 0, 'the word of the person was not taken');
  // The one that was finished after the copy stands there as it was in it, and says that it has gone: the copy in Sent says so.
  await way.goTo('Inbox');
  await way.open(LUNCH);
  await way.press(way.touch ? way.button('Go on') : way.button('Go on with your reply'));
  await expect(way.editor).toContainText('Noon is');
  await expect(way.composer).toContainText('This has gone out already: it lies in Sent.');
  await way.press(way.button('Delete this draft', way.composer));
  await until(() => (one.store.db.prepare('SELECT count(*) FROM drafts WHERE sent_at IS NULL').pluck().get() as number) === 0, 'the draft was not thrown away', 20_000);
  // And work goes on.
  way.maya.box.deliver({ subject: 'After the copy', text: 'Are you back?', messageId: 'after@made-up.example' });
  await way.list();
  await way.open('After the copy');
  await way.write('reply');
  await way.say('Yes.');
  await way.saved();
  await way.send();
  await way.gone(3);
  expect(way.went.map((mail) => mail.to.length)).toEqual([1, 1, 1]);
});
