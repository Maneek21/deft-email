/** A person brings in their mailbox on the page itself: real page, real server, and small mail servers that do as they are told. */
import { fakeImap, type FakeImap } from '../../server/providers/imap/test/fake-imap.ts';
import { fakeSmtp, type FakeSmtp } from '../../server/providers/imap/test/fake-smtp.ts';
import { HOST, testNet } from '../../server/providers/imap/test/rig.ts';
import { rig, until, type Rig } from '../help/server.ts';
import { signIn } from './journey.ts';
import { expect, isPhone, test } from './site.ts';

let one: Rig, imap: FakeImap, smtp: FakeSmtp;
test.beforeEach(async ({ site }, info) => {
  const port = 5700 + info.parallelIndex;
  [imap, smtp] = await Promise.all([fakeImap(), fakeSmtp({ tls: 'starttls', size: 20 * 1024 * 1024 })]);
  for (let i = 1; i <= 12; i++) imap.add(Buffer.from(`Message-ID: <first-${i}@made-up.example>\r\nDate: ${new Date(Date.now() - i * 3_600_000).toUTCString()}\r\nFrom: Bea Oduya <bea@lanternbooks.example>\r\nTo: maya@studio.example\r\nSubject: Paper samples ${i}\r\n\r\nThe grey one, sample ${i}.\r\n`), { at: new Date(Date.now() - i * 3_600_000) });
  one = await rig({ page: site, config: { port, url: `http://localhost:${port}`, net: testNet() } });
});
test.afterEach(async () => { await one.stop(); await imap.close(); await smtp.close(); });

test('connect with servers typed by hand, read, and after a refused password sign in again', async ({ page }) => {
  test.setTimeout(60_000);
  const wrong: string[] = [];
  page.on('pageerror', (error) => wrong.push(String(error)));
  await signIn(page, one.config.url, 'Maya');
  await page.getByLabel('Email address').fill('maya@studio.example');
  await page.keyboard.press('Enter');
  await expect(page.getByText('We do not know this mail provider.')).toBeVisible({ timeout: 15_000 });
  const incoming = page.getByRole('group', { name: 'Incoming mail (IMAP)' }), outgoing = page.getByRole('group', { name: 'Outgoing mail (SMTP)' });
  await incoming.getByLabel('Server').fill(HOST);
  await incoming.getByLabel('Port').fill(String(imap.port));
  await outgoing.getByLabel('Server').fill(HOST);
  await outgoing.getByLabel('Security').selectOption('starttls');
  await outgoing.getByLabel('Port').fill(String(smtp.port));

  // Not the right password: it is said, and the form keeps the rest.
  const no = 'NO [AUTHENTICATIONFAILED] Invalid credentials';
  imap.login = no;
  await page.getByLabel('Password', { exact: true }).fill('not this one');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('did not accept this address and password');
  imap.login = null;
  await page.getByLabel('Password', { exact: true }).fill('this one');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.row[data-row]')).toHaveCount(12);
  await page.locator('.row', { hasText: 'Paper samples 3' }).locator('[data-main]').click();
  await expect(page.locator('.mail-frame').last().contentFrame().getByText('The grey one, sample 3.')).toBeVisible();
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  const mailbox = () => one.store.mailbox(one.store.db.prepare('SELECT id FROM mailboxes').pluck().get() as string)!;
  expect(mailbox().largest).toBe(20 * 1024 * 1024);

  // The password is changed somewhere else. It is said once, and nothing tries the old one again.
  imap.login = no;
  imap.cutAll();
  await until(() => mailbox().health.state === 'signed-out', 'the mailbox was not signed out', 20_000);
  const notice = page.locator('.notice', { hasText: 'is signed out.' }), tries = () => imap.heard.filter((line) => /LOGIN|AUTHENTICATE/.test(line)).length, before = tries();
  await expect(notice).toBeVisible();
  one.clock.ahead += 3_600_000;
  one.deps.inside.emit('check', mailbox().id);
  await page.waitForTimeout(1000);
  expect(tries()).toBe(before);
  // What came meanwhile is there after signing in again.
  imap.add(Buffer.from('Message-ID: <after@made-up.example>\r\nFrom: Bea Oduya <bea@lanternbooks.example>\r\nTo: maya@studio.example\r\nSubject: After the change\r\n\r\nHere again.\r\n'));
  imap.login = null;
  await notice.getByRole('button', { name: 'Sign in again' }).click();
  await page.getByLabel('Password', { exact: true }).fill('the new one');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(notice).toHaveCount(0);
  await until(() => mailbox().health.state === 'live', 'the mailbox did not come back');
  await expect(page.locator('.row', { hasText: 'After the change' })).toBeVisible({ timeout: 20_000 });
  expect(wrong).toEqual([]);
});
