/** Two people and one mailbox, with the real server and a small Deft: what one of them shares, the other sees at once, and loses at once. */
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { rig, type Rig } from '../help/server.ts';
import { signIn } from './journey.ts';
import { expect, isPhone, test as base } from './site.ts';

const bea = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' }, SUBJECT = 'Paper samples for the spring book', SECRET = 'The walrus price is 0815.';
type World = { one: Rig; url: string; id: string; hanne: Page };
const test = base.extend<{ world: World }>({
  world: async ({ site, browser, page }, use, info) => {
    const port = 5650 + info.parallelIndex, url = `http://localhost:${port}`, one = await rig({ page: site, config: { port, url } });
    for (const person of ['u_maya', 'u_hanne']) await one.signIn(person);
    const { id, box } = one.connect('u_maya', 'maya@studio.example'), hers = one.connect('u_hanne', 'hanne@studio.example');
    box.deliver({ from: bea, subject: SUBJECT, text: 'Hi Maya,\n\nCould you ask the mill for a cooler grey? I need it by Friday.\n\nBea', messageId: 'team-1@made-up.example', at: Date.now() - 3_600_000 });
    hers.box.deliver({ subject: 'A mail for Hanne', text: 'Only for her.' });
    await one.live(id); await one.live(hers.id);
    const others: BrowserContext = await browser.newContext({ viewport: page.viewportSize(), hasTouch: isPhone(page), isMobile: isPhone(page) }), hanne = await others.newPage();
    await use({ one, url, id, hanne });
    for (const tab of [page, hanne]) await tab.goto('about:blank');
    await others.close();
    await one.stop();
  },
});
const row = (page: Page, subject: string): Locator => page.locator('.row[data-row]', { hasText: subject });
const toasts = (page: Page) => page.getByRole('region', { name: 'What just happened' });
const open = async (page: Page, subject: string) => { await row(page, subject).locator('[data-main]').click(); await expect(page.locator('.mail-frame').first()).toBeAttached(); };
const details = async (page: Page) => { if (isPhone(page)) await page.getByRole('button', { name: 'Show details' }).click(); };
const back = async (page: Page) => { if (isPhone(page)) await page.goBack(); };
const settings = async (page: Page) => {
  if (isPhone(page)) { if (await page.getByRole('button', { name: 'Back to the list' }).count()) await page.getByRole('button', { name: 'Back to the list' }).click(); await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('button', { name: 'More options' }).click(); } else await page.getByRole('button', { name: /more options/ }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
};
const list = (page: Page) => page.getByRole('dialog', { name: /^Who uses/ });
/** Maya lets Hanne in, with this right. */
const share = async (page: Page, right: string) => {
  await settings(page);
  await page.getByRole('button', { name: 'Share it', exact: true }).click();
  await expect(list(page)).toContainText('They never see the notes you wrote before.');
  await page.getByLabel('Add somebody of your workspace').fill('hanne');
  await list(page).getByRole('button', { name: /^Hanne/ }).click();
  await page.getByLabel(/^What Hanne .* may do$/).selectOption({ label: right });
  await page.getByRole('button', { name: /^Share it with Hanne/ }).click();
  await expect(list(page).getByRole('status').filter({ hasText: 'sees this mailbox now.' })).toBeVisible();
};

test('who is let in sees the mailbox in an open page at once, but not the notes from before, and loses it at once when taken out', async ({ page, world, quiet }) => {
  const { url, id, hanne } = world;
  quiet(page);
  // What her page has asked about the open thread, or for texts to keep, a moment before she is taken out is answered with 404. After it has heard, it asks for nothing of it.
  quiet(hanne, new RegExp(`status of 404 .* ${url}/api/threads/(read|${id}\\.[^/]+(/(links|notes|panel))?)$`));
  await signIn(page, url, 'Maya');
  await open(page, SUBJECT);
  await details(page);
  await page.getByRole('textbox', { name: 'Private note' }).fill(SECRET);
  await page.keyboard.press('Enter');
  await expect(page.locator('.note-text')).toHaveText(SECRET);
  await back(page);
  await signIn(hanne, url, 'Hanne');
  await expect(row(hanne, 'A mail for Hanne')).toBeVisible();
  await expect(row(hanne, SUBJECT)).toHaveCount(0);

  await share(page, 'Read and sort');
  await expect(row(hanne, SUBJECT)).toBeVisible();
  await open(hanne, SUBJECT);
  await details(hanne);
  await expect(hanne.getByRole('region', { name: 'Private notes' })).toContainText('Team only');
  await expect(hanne.locator('.note-text')).toHaveCount(0);
  // What is written from now on is for both.
  await hanne.getByRole('textbox', { name: 'Private note for the team' }).fill('Shall I call the mill?');
  await hanne.keyboard.press('Enter');
  await expect(hanne.locator('.note-text')).toHaveText('Shall I call the mill?');
  await expect(hanne.getByRole('region', { name: 'Private notes' })).not.toContainText('Saving');
  await back(hanne);
  // She may sort, and not send.
  await expect(hanne.getByRole('button', { name: 'Archive', exact: true }).first()).toBeVisible();
  await expect(hanne.getByRole('button', { name: 'Reply', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: /^Take Hanne/ }).click();
  await expect(toasts(hanne)).toContainText('You do not see Maya Lindqvist any more.');
  await expect(row(hanne, SUBJECT)).toHaveCount(0);
  await expect(hanne.getByText(SUBJECT)).toHaveCount(0);
  await expect(hanne.locator('.mail-frame')).toHaveCount(0);

  // Alone again: a new colleague would see the note from that time, and it says so.
  await expect(list(page)).toContainText('They also see the note that others could read then, but never those that only you see.');
  // For Maya both notes are there, and hers from before carries the lock once somebody else is in again.
  await toasts(page).getByRole('button', { name: /^Undo/ }).click();
  await expect(row(hanne, SUBJECT)).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await open(page, SUBJECT);
  await details(page);
  await expect(page.locator('.note', { hasText: SECRET }).getByRole('img', { name: 'Only you see it' })).toBeVisible();
  await expect(page.locator('.note', { hasText: 'Shall I call' }).getByRole('img', { name: 'Only you see it' })).toHaveCount(0);
});

test('a colleague sees the task once Deft has shown it to them, and who is writing an answer', async ({ page, world, quiet }) => {
  const { one, url, id, hanne } = world;
  quiet(page); quiet(hanne);
  one.share(id, 'u_hanne', 'reply');
  await signIn(page, url, 'Maya'); await signIn(hanne, url, 'Hanne');
  await open(page, SUBJECT); await open(hanne, SUBJECT);
  await expect(hanne.locator('.links a.chip')).toHaveCount(0);
  if (isPhone(page)) await page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Task' }).click(); else await page.keyboard.press('t');
  await page.locator('#task-title').fill('Ask the mill');
  await page.keyboard.press('Enter');
  await expect(page.locator('.links a.chip')).toHaveText('Ask the mill');
  await expect(hanne.locator('.links a.chip')).toHaveText('Ask the mill');
  // Asked with her own sign-in.
  expect(one.deft.calls.some((call) => call.what === 'task_get' && call.user === 'u_hanne')).toBe(true);
  await hanne.getByRole('button', { name: 'Reply', exact: true }).click();
  await hanne.getByRole('textbox', { name: 'Message' }).pressSequentially('I call them.');
  await expect(page.getByText(/^Hanne.* is writing a reply/)).toBeVisible();
});

test('what was written stays when Deft is asked for one more permission, and two pages keep two places', async ({ page, world, quiet }) => {
  const { one, url } = world, phone = isPhone(page);
  quiet(page);
  await signIn(page, url, 'Maya');
  await expect(row(page, SUBJECT)).toBeVisible();
  const other = await page.context().newPage();
  quiet(other);
  await other.goto(url);
  await open(page, SUBJECT); await open(other, SUBJECT);
  const event = async (tab: Page, title: string) => {
    const card = tab.getByRole('dialog', { name: 'New event' });
    await tab.getByRole('button', { name: 'More', exact: true }).last().click(); await tab.getByRole('menuitem', { name: 'Make an event' }).click();
    await card.locator('#event-title').fill(title);
    await card.getByRole('button', { name: 'Allow in Deft' }).click();
    await expect(tab.getByRole('heading', { name: 'Email wants to connect' })).toBeVisible();
  };
  if (!phone) { await page.getByRole('button', { name: 'Reply', exact: true }).click(); await page.getByRole('textbox', { name: 'Message' }).pressSequentially('I ask them today.'); }
  await event(page, 'From the first page'); await event(other, 'From the second page');
  // The second is answered first.
  for (const [tab, title] of [[other, 'From the second page'], [page, 'From the first page']] as const) {
    await tab.getByRole('button', { name: /Allow as Maya/ }).click();
    await expect(tab.getByRole('dialog', { name: 'New event' }).locator('#event-title')).toHaveValue(title);
  }
  await page.getByRole('dialog', { name: 'New event' }).getByRole('button', { name: /^Save/ }).click();
  await expect(toasts(page)).toContainText('The event is in your calendar.');
  if (!phone) await expect(page.getByRole('textbox', { name: 'Message' })).toContainText('I ask them today.');
  expect(one.deft.events.map((it) => it.title)).toEqual(['From the first page']);
  await other.goto('about:blank');
});
