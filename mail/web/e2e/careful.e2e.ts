/** What must not surprise anybody in a day of work: what the provider refuses or keeps back, who may do what, and what is said before a mail goes. */
import { expect, type Page } from '@playwright/test';
import { asked, composer, editor, file, fresh, html, openSettings, paste, reply, saved, send, stop, toasts } from './hand.ts';
import { heard, isPhone, open, openRow, row, settled, test, turn } from './page.ts';

const last = (page: Page) => page.locator('.message').last();
const saves = async (page: Page) => (await asked(page, /^PUT \/api\/drafts\//)).length;

test('a mailto address brings its people, its subject and text, and the text is only text', async ({ page }) => {
  await open(page);
  await turn(page, 'plant', 'address', '<p><a href="mailto:hello@asplandscape.example?subject=Two%20vans&amp;body=Dear%20all,%0D%0A%0D%0A%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E%20%26amp%3B">Write to us</a></p>');
  await openRow(page, 'address');
  await page.locator('.mail-frame').first().contentFrame().getByText('Write to us').click();
  await expect(composer(page).locator('.to-chip')).toHaveText(['hello@asplandscape.example']);
  await expect(page.getByLabel('Subject')).toHaveValue('Two vans');
  await expect(editor(page)).toContainText('<img src=x onerror=alert(1)> &amp;');
  expect(await html(page)).toBe('<div>Dear all,</div><div><br></div><div>&lt;img src=x onerror=alert(1)&gt; &amp;amp;</div>');
  await expect(editor(page).locator('img')).toHaveCount(0);
});

test('what is typed is saved each second, not only after a pause', async ({ page }) => {
  await open(page);
  await reply(page);
  await page.keyboard.type('One word');
  await saved(page);
  const before = await saves(page);
  // Never still for a whole second.
  for (let i = 0; i < 24; i++) { await page.keyboard.type(' x'); await page.waitForTimeout(150); }
  expect(await saves(page) - before).toBeGreaterThanOrEqual(2);
});

test('more than fifty people are counted before a mail goes to them', async ({ page }) => {
  await open(page);
  await fresh(page);
  await paste(page, { text: Array.from({ length: 60 }, (_, i) => `reader${i}@club.example`).join(', ') });
  await page.getByLabel('Subject').fill('Meeting');
  await editor(page).click();
  await page.keyboard.type('On Monday.');
  await saved(page);
  await send(page);
  await expect(stop(page)).toContainText('This goes to 60 people.');
  expect(await asked(page, /\/send$/)).toHaveLength(0);
  await stop(page).getByRole('button', { name: 'Send to all of them' }).click();
  await expect(toasts(page)).toContainText('Sending in');
  expect((await asked(page, /\/send$/))[0]!.body).toMatchObject({ people: 60 });
});

test('a mail that is too big says so while it is written, with both sizes', async ({ page }) => {
  await open(page);
  await turn(page, 'largest', 1024 * 1024);
  await reply(page);
  await page.keyboard.type('Here is the plan, attached.');
  await page.getByLabel('Files to attach').setInputFiles([file('plan.pdf', 2 * 1024 * 1024)]);
  await expect(stop(page)).toContainText(/This mail is too big: .* takes 1 MB at the most\./);
  await send(page);
  await expect(stop(page).getByRole('button', { name: 'Send anyway' })).toHaveCount(0);
  expect(await asked(page, /\/send$/)).toHaveLength(0);
  await page.getByRole('button', { name: 'Remove plan.pdf' }).click();
  await expect(stop(page)).toHaveCount(0);
});

test('the quoted mail can be left out of an answer, and comes back', async ({ page }) => {
  await open(page);
  await reply(page);
  await page.keyboard.type('Yes.');
  await composer(page).getByRole('button', { name: 'Leave the quoted mail out' }).click();
  await expect(composer(page).getByRole('button', { name: 'Show the quoted mail' })).toHaveCount(0);
  await saved(page);
  await expect.poll(async () => (await asked(page, /\/api\/drafts/)).at(-1)!.body!.quote).toBe(false);
  await composer(page).getByRole('button', { name: 'Quote the mail you answer' }).click();
  await expect(composer(page).getByRole('button', { name: 'Show the quoted mail' })).toBeVisible();
  await expect.poll(async () => (await asked(page, /\/api\/drafts/)).at(-1)!.body!.quote).toBe(true);
});

test('a mailbox a person may only read has no button that the server would refuse', async ({ page }) => {
  await open(page);
  await turn(page, 'may', 'accounts', 'read');
  await openRow(page, 'po');
  await expect(last(page)).toBeVisible();
  for (const name of ['Archive', 'Snooze', 'Delete', 'Reply', 'Forward', 'Star']) await expect(page.locator('main').getByRole('button', { name, exact: true }), name).toHaveCount(0);
  if (!isPhone(page)) await page.keyboard.press('e');
  await settled(page);
  expect((await heard(page)).filter((one) => /actions|drafts/.test(one.line))).toEqual([]);
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await openSettings(page);
  const box = page.locator('.set-box', { has: page.getByRole('button', { name: /accounts@saltmarsh/ }) });
  await box.getByRole('button', { name: /accounts@saltmarsh/ }).click();
  await expect(box).toContainText('You may read the mail in it. Whoever manages it can change that.');
  await expect(box.getByRole('button')).toHaveText([/accounts@saltmarsh/, 'Who sees it']);
});

test('when only sending does not work, reading goes on and it is said', async ({ page }) => {
  await open(page);
  await turn(page, 'cannotSend', 'accounts');
  const notice = page.locator('.notice', { hasText: 'Sending from Accounts does not work.' });
  await expect(notice).toContainText('New mail still comes in.');
  await openRow(page, 'po');
  await expect(page.locator('.mail-frame').last().contentFrame().getByText('88213')).toBeVisible();
  if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click();
  await notice.getByRole('button', { name: 'Sign in again' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to Accounts again' })).toBeVisible();
});

test('what the provider refuses later comes back into the list, with its words', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  if (isPhone(page)) await page.getByRole('button', { name: 'Archive' }).click(); else await page.keyboard.press('e');
  await expect(row(page, 'proof')).toHaveCount(0);
  await expect.poll(async () => (await heard(page)).some((one) => one.body?.do === 'move')).toBe(true);
  await settled(page);
  await turn(page, 'refuse', 'proof');
  await expect(toasts(page)).toContainText('Your mail provider did not do what you did with');
  await expect(toasts(page)).toContainText('This mail is locked.');
  await expect(row(page, 'proof')).toHaveCount(1);
});

test('a mail whose text the provider keeps back opens with its head, and nobody quotes our words about it', async ({ page }) => {
  await open(page);
  await turn(page, 'keepBack', 'lead');
  await row(page, 'lead').locator('[data-main]').click();
  await expect(last(page)).toContainText('Henrik Stone');
  await expect(last(page).getByRole('note')).toContainText('Your mail provider does not hand over the text of this mail.');
  await page.getByRole('button', { name: 'Reply', exact: true }).click();
  await expect(composer(page)).toContainText('The text of the mail you answer is not here, so your answer goes without it.');
  // Send says so too, so that nothing goes along when the text is there again by then.
  await page.keyboard.type('Thank you.');
  await saved(page);
  await send(page);
  await expect(toasts(page)).toContainText('Sending in');
  expect((await asked(page, /\/api\/drafts\/[^/]+$/)).at(-1)!.body!.quote).toBe(false);
});

test('two threads that turn out to be one: what is open goes on, and so does what is written', async ({ page }) => {
  await open(page);
  await reply(page, 'typerec');
  await page.keyboard.type('Thank you.');
  await saved(page);
  await turn(page, 'join', 'insure', 'typerec');
  await page.keyboard.type(' All is well.');
  await saved(page);
  await expect(editor(page)).toHaveText('Thank you. All is well.');
  await expect(page.locator('.thread').getByRole('heading', { name: 'Your cover renews on January 1' })).toBeVisible();
  await send(page);
  await expect(toasts(page)).toContainText('Sending in');
  await expect(last(page)).toContainText('Goes out in a moment');
});

test('a mail that did not reach everyone and was left as it is asks nothing any more', async ({ page }) => {
  await open(page);
  const lena = 'lena@quistphoto.example';
  await turn(page, 'onItsWay', 'ravi', { state: 'partly', to: [{ name: 'Ravi Anand', email: 'ravi@anandillustration.example' }, { name: 'Lena Quist', email: lena }], people: [{ email: 'ravi@anandillustration.example', is: 'accepted', text: null }, { email: lena, is: 'refused', text: 'There is no such mailbox.' }] });
  await openRow(page, 'ravi');
  await last(page).getByRole('button', { name: 'Leave it' }).click();
  await expect(last(page).locator('.notice-do')).toHaveCount(0);
  await expect(last(page)).toContainText(`1 person did not get it: ${lena}.`);
  await page.reload();
  await openRow(page, 'ravi');
  await expect(last(page)).toContainText(`1 person did not get it: ${lena}.`);
  await expect(last(page).locator('.notice-do')).toHaveCount(0);
});
