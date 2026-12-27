/** From nothing to a filled list, and the settings, on the stand-in. */
import { expect, type Page } from '@playwright/test';
import { asked, openSettings, toasts } from './hand.ts';
import { drafts, isPhone, isReal, open, openRow, put, row, settled, standInOnly, test, turn } from './page.ts';

const box = (page: Page, name: string) => page.locator('.set-box', { has: page.getByRole('button', { name: new RegExp(`^${name}`) }) });

test('from the first page to a filled list in three steps', async ({ page }) => {
  await open(page, 'state=first-run');
  await expect(page.getByRole('heading', { name: 'Bring in your mail' })).toBeVisible();
  // One: the address.
  await expect(page.getByLabel('Email address')).toBeFocused();
  // Deft knows an address already. Whoever has another one types over it.
  await expect(page.getByLabel('Email address')).toHaveValue('ines@saltmarsh.example');
  await page.keyboard.type('ines@saltmarsh');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('That does not look like an email address.');
  await page.keyboard.type('.example');
  await page.keyboard.press('Enter');
  // Two: how to sign in there.
  await expect(page.getByRole('heading', { name: 'Connect saltmarsh.example' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Use other servers' })).toBeVisible();
  await page.getByLabel('Password', { exact: true }).fill('wrong');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('The mail server did not take this password. Many providers ask you to make one just for apps.');
  await expect(page.getByLabel('Password', { exact: true })).toBeFocused();
  await page.getByLabel('Password', { exact: true }).fill('right one');
  await page.keyboard.press('Enter');
  // Three: the mail comes in, and can be read while it does.
  await expect(page.getByText('messages. Newest first, so you can start now.')).toBeVisible();
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await expect(page.locator('.list-note')).toContainText('Your mail is coming in');
  await expect(page.getByText('Newest first')).toHaveCount(0, { timeout: 15_000 });
  await expect(row(page, 'proof')).toBeVisible();
  const [connect] = await asked(page, /POST \/api\/mailboxes$/);
  expect(connect!.body).toEqual({ kind: 'password', email: 'ines@saltmarsh.example', password: 'wrong' });
});

test('Google: over its own page and back, or with an app password and its steps', async ({ page }) => {
  await open(page, 'state=first-run');
  await page.getByLabel('Email address').fill('ines@gmail.example');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Connect Gmail' })).toBeVisible();
  await expect(page.getByLabel(/password/i)).toHaveCount(0);
  await page.getByRole('button', { name: 'Use an app password instead' }).click();
  await expect(page.locator('.steps li')).toHaveCount(3);
  // It is another page now: whoever uses keys begins at its top, and what is wrong stands under the field. Other servers are for others.
  await expect(page.getByRole('heading', { name: 'Connect Gmail' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Use other servers' })).toHaveCount(0);
  await page.getByLabel('The password you made').fill('wrong'); await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toContainText('did not take this password');
  const under = async (what: string) => (await page.locator(what).boundingBox())!, [field, wrong] = [await under('#connect-password'), await under('#connect-wrong')];
  expect(wrong.y - field.y - field.height).toBeLessThan(24);
  await expect(page.locator('.steps a').first()).toHaveAttribute('href', 'https://account.gmail.example/two-step');
  await expect(page.getByLabel('The password you made')).toBeVisible();
  await page.getByRole('button', { name: 'Sign in with Google instead' }).click();
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await page.waitForURL((url) => !url.search.includes('code='));
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  expect(page.url()).not.toMatch(/state|code/);
  expect(await page.evaluate(() => localStorage.getItem('deft-email:connecting'))).toBeNull();
});

test('back from the page of Google, and the stream brings the mailbox before the answer: no form is left beside the list', async ({ page }) => {
  standInOnly(page, 'the answer is held back in the page');
  await page.addInitScript(() => {
    Object.defineProperty(window, 'standIn', { configurable: true, set(one: { fetch: typeof fetch }) {
      Object.defineProperty(window, 'standIn', { configurable: true, writable: true, value: one });
      const real = one.fetch;
      one.fetch = async (url, init) => { const answer = await real(url, init); if (String(url).includes('/mailboxes/finish')) await new Promise((go) => { setTimeout(go, 1500); }); return answer; };
    } });
  });
  await open(page, 'state=first-run');
  await page.getByLabel('Email address').fill('ines@gmail.example');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  // While the page is on its way there and back nobody can be asked.
  await expect.poll(() => page.evaluate(() => window.standIn.heard.some((one) => one.line.endsWith('/mailboxes/finish'))).catch(() => false)).toBe(true);
  await page.clock.runFor(2000);
  await expect(page.getByRole('heading', { name: /Coming back|Connect another mailbox/ })).toHaveCount(0);
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
});

test('another account was chosen on the page of Google: it says which one is connected', async ({ page }) => {
  await open(page, 'state=first-run');
  await page.getByLabel('Email address').fill('ines@gmail.example');
  await page.keyboard.press('Enter');
  // They had typed another one before they chose this one there.
  await page.addInitScript(() => { const key = 'deft-email:connecting', one = JSON.parse(localStorage.getItem(key) ?? 'null') as object | null; if (one && location.search.includes('code=')) localStorage.setItem(key, JSON.stringify({ ...one, typed: 'office@gmail.example' })); });
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect(toasts(page)).toContainText('ines@gmail.example is connected, not office@gmail.example. You chose that account at Gmail.');
});

test('somebody said no on the page of Google', async ({ page }) => {
  await open(page);
  await page.evaluate(() => localStorage.setItem('deft-email:connecting', JSON.stringify({ browser: 'x'.repeat(30), state: 'abc', at: Date.now(), provider: 'Gmail', again: null, typed: 'office@gmail.example' })));
  await page.goto(isReal(page) ? `${new URL(page.url()).origin}/?error=access_denied&state=abc` : '/stand-in.html?error=access_denied&state=abc');
  await expect(page.getByRole('alert')).toContainText('Gmail did not let us in. Try again, or use another way to sign in.');
  await expect(page.getByLabel('Email address')).toHaveValue('office@gmail.example');
});

test('servers of one\'s own, typed by hand', async ({ page }) => {
  standInOnly(page, 'a provider that nobody knows: test/e2e/ways/first.e2e.ts walks it with small servers');
  await open(page);
  await openSettings(page);
  await page.getByRole('button', { name: 'Connect a mailbox' }).click();
  await expect(page.getByRole('heading', { name: 'Connect another mailbox' })).toBeVisible();
  await page.getByLabel('Email address').fill('ines@own.example');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('We do not know this mail provider.')).toBeVisible();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('The server for incoming mail needs a name and a port.');
  const imap = page.getByRole('group', { name: 'Incoming mail (IMAP)' }), smtp = page.getByRole('group', { name: 'Outgoing mail (SMTP)' });
  await imap.getByLabel('Server').fill('mail.own.example');
  await smtp.getByLabel('Server').fill('mail.own.example');
  await smtp.getByLabel('Security').selectOption('starttls');
  await expect(smtp.getByLabel('Port')).toHaveValue('587');
  await page.getByLabel('User name, if it is not your address').fill('ines');
  await page.getByLabel('Password', { exact: true }).fill('right');
  await page.getByRole('button', { name: 'Show the password' }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(toasts(page)).toContainText('ines@own.example is connected.');
  expect((await asked(page, /POST \/api\/mailboxes$/))[0]!.body).toEqual({ kind: 'password', email: 'ines@own.example', password: 'right', servers: { imap: { host: 'mail.own.example', port: 993, tls: 'tls' }, smtp: { host: 'mail.own.example', port: 587, tls: 'starttls' }, user: 'ines' } });
});

test('servers that were found stand in the form, and the person only presses Connect', async ({ page }) => {
  await open(page, 'state=first-run');
  await page.getByLabel('Email address').fill('ines@found.example');
  await page.keyboard.press('Enter');
  await expect(page.getByText('We found these servers')).toBeVisible();
  const imap = page.getByRole('group', { name: 'Incoming mail (IMAP)' }), smtp = page.getByRole('group', { name: 'Outgoing mail (SMTP)' });
  await expect(imap.getByLabel('Server')).toHaveValue('mail.host.example');
  await expect(imap.getByLabel('Port')).toHaveValue('1993');
  await expect(smtp.getByLabel('Server')).toHaveValue('out.host.example');
  await expect(smtp.getByLabel('Port')).toHaveValue('587');
  await expect(smtp.getByLabel('Security')).toHaveValue('starttls');
  await page.getByLabel('Password', { exact: true }).fill('right');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  expect((await asked(page, /POST \/api\/mailboxes$/))[0]!.body).toEqual({ kind: 'password', email: 'ines@found.example', password: 'right', servers: { imap: { host: 'mail.host.example', port: 1993, tls: 'tls' }, smtp: { host: 'out.host.example', port: 587, tls: 'starttls' } } });
});

test('a mailbox that was signed out is signed in again, and nothing is lost', async ({ page }) => {
  await open(page, 'state=expired');
  await page.getByRole('button', { name: 'Sign in again' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to Accounts again' })).toBeVisible();
  await expect(page.locator('.first-box').getByText('The password was changed.')).toBeVisible();
  await page.getByLabel('Password', { exact: true }).fill('the new one');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(toasts(page)).toContainText('Accounts is connected again.');
  await expect(page.getByText('Accounts is signed out.')).toHaveCount(0);
  expect((await asked(page, /reconnect$/))[0]!.line).toBe('POST /api/mailboxes/accounts/reconnect');
});

test('name, signature and addresses of a mailbox', async ({ page }) => {
  await open(page);
  await openSettings(page);
  await box(page, 'Ines').getByRole('button', { name: /^Ines/ }).click();
  await box(page, 'Ines').getByLabel('Name in the menu').fill('Studio');
  await page.keyboard.press('Enter');
  const mine = box(page, 'Studio');
  await expect(mine).toBeVisible();
  const signature = mine.getByRole('textbox', { name: 'Signature' });
  await signature.press('ControlOrMeta+a');
  await page.keyboard.type('Ines Marlow, Saltmarsh');
  await mine.locator('.signature-field').getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await asked(page, /PATCH .*mailboxes\/ines/)).at(-1)?.body?.signature).toMatch(/^<(p|div)>Ines Marlow, Saltmarsh<\/\1>$/);
  await mine.getByRole('button', { name: 'Add an address' }).click();
  await mine.getByLabel('Email address').fill('ines.marlow@saltmarsh.example');
  await mine.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(mine.getByRole('button', { name: 'Remove ines.marlow@saltmarsh.example' })).toBeVisible();
  // The new address can be chosen where a mail is written.
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to your mail' }).click(); else await page.getByRole('button', { name: 'Close the settings' }).click();
  await openRow(page, 'proof');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await page.locator('.who-line').click();
  await page.getByLabel('From', { exact: true }).selectOption({ label: 'ines.marlow@saltmarsh.example' });
  await expect(page.locator('.signature')).toHaveText('Ines Marlow, Saltmarsh');
});

test('what is chosen counts at once, and is still so after a reload', async ({ page }) => {
  await open(page);
  await openSettings(page);
  await page.getByRole('radio', { name: '20 s' }).check({ force: true });
  await page.getByRole('radio', { name: 'Always show' }).check({ force: true });
  await page.getByRole('radio', { name: 'Dark' }).check({ force: true });
  await expect(page.locator('html')).toHaveClass('dark');
  await settled(page);
  expect((await asked(page, /settings$/)).map((one) => one.body)).toEqual([{ undoSeconds: 20 }, { pictures: 'show' }, { theme: 'dark' }]);
  await page.reload();
  await openSettings(page);
  await expect(page.getByRole('radio', { name: '20 s' })).toBeChecked();
  await expect(page.locator('html')).toHaveClass('dark');
});

test('new mail is told outside of the page, when it was allowed and nobody looks', async ({ page, context }) => {
  test.skip(isPhone(page));
  await context.grantPermissions(['notifications']);
  await page.addInitScript(() => { const told: string[] = []; Object.assign(window, { told, Notification: class { static permission = 'granted'; static requestPermission = async () => 'granted'; onclick = null; constructor(title: string, more: { body: string }) { told.push(`${title}: ${more.body}`); Object.assign(window, { last: this }); } close() {} } }); document.hasFocus = () => false; });
  await open(page);
  await openSettings(page);
  await page.getByRole('radio', { name: 'Always', exact: true }).check({ force: true });
  await turn(page, 'arrive');
  await expect.poll(() => page.evaluate(() => (window as unknown as { told: string[] }).told)).toEqual(['Wren Calloway: Re: Agreement for brand and signs']);
  // It is pressed while a signature is not saved yet.
  const box = page.locator('.set-box').first(), words = box.getByRole('textbox', { name: 'Signature' });
  if (!await words.isVisible()) await box.getByRole('button').first().click();
  await words.click();
  await page.keyboard.type('Until five');
  await page.evaluate(() => (window as unknown as { last: { onclick: () => void } }).last.onclick());
  await expect(page.locator('.toasts')).toContainText('Mail waits for you in the inbox.');
  await expect(words).toContainText('Until five');
  await page.getByRole('radio', { name: 'Never' }).check({ force: true });
  await turn(page, 'arrive');
  await settled(page);
  expect(await page.evaluate(() => (window as unknown as { told: string[] }).told)).toHaveLength(1);
});

test('the backup: well, and what is wrong with it', async ({ page }) => {
  standInOnly(page, 'a folder for backups with something wrong about it');
  await open(page);
  await openSettings(page);
  await expect(page.getByText('Everything is backed up.')).toBeVisible();
  await expect(page.locator('.settings')).toContainText('Today, 10:20 AM');
  for (const [wrong, words] of [[{ to: null, lastAt: null }, 'There is no backup.'], [{ problem: 'The folder is full.' }, 'The backup does not work. The folder is full.'], [{ problem: 'One file is missing in the backup.', missing: 1 }, 'Look at the backup. One file is missing in the backup.'], [{ sameDisk: true }, 'The backup lies on the same disk as the data.']] as const) {
    await put(page, { backup: wrong });
    if (isPhone(page)) await page.getByRole('button', { name: 'Back to your mail' }).click(); else await page.getByRole('button', { name: 'Close the settings' }).click();
    await openSettings(page);
    await expect(page.locator('.settings [role="alert"]')).toContainText(words);
  }
});

test('disconnecting asks first, and only then the mail goes from here', async ({ page }) => {
  await open(page);
  await openSettings(page);
  await box(page, 'Accounts').getByRole('button', { name: /^Accounts/ }).click();
  await page.getByRole('button', { name: 'Disconnect this mailbox' }).click();
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.getByRole('button', { name: 'Keep it' }).click();
  expect(await asked(page, /^DELETE/)).toHaveLength(0);
  await page.getByRole('button', { name: 'Disconnect this mailbox' }).click();
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(toasts(page)).toContainText('Accounts is disconnected.');
  await expect(box(page, 'Accounts')).toHaveCount(0);
});

test('when something written goes with a mailbox, it is said how much, and asked once more', async ({ page }) => {
  await open(page);
  const name = 'Ines', count = (await drafts(page)).filter((one) => one.mailbox === 'ines').length;
  expect(count).toBeGreaterThan(0);
  await openSettings(page);
  await box(page, name).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await page.getByRole('button', { name: 'Disconnect this mailbox' }).click();
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(box(page, name)).toContainText(`Disconnect it all the same? ${count === 1 ? 'A draft' : `${count} drafts`} would go with this mailbox.`);
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(toasts(page)).toContainText(`${name} is disconnected.`);
});

test('signing out from the settings', async ({ page }) => {
  await open(page);
  await settled(page);
  await openSettings(page);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'You are signed out' })).toBeVisible();
});
