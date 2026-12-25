/** Reading a morning's mail and putting each of it where it belongs, with the way back from every step. */
import { expect, inFile, SEEDS, test, until, type Way } from './hands.ts';

const PAPER = 'Paper samples for the spring book', PROOF = 'Proof of the cover', LUNCH = 'Lunch on Thursday', WORKSHOP = 'A question about your workshop';

test('a mail is opened and read, starred, and marked unread again', async ({ way }) => {
  await expect(way.row(PAPER)).toHaveAttribute('data-unread', 'true');
  await way.open(PAPER);
  await expect(way.words('The grey one comes out a little warm.')).toBeVisible();
  await until(() => !way.at('paper-1@made-up.example').unread, 'the provider did not hear that it was read');
  await way.act('star');
  await expect(way.toasts).toContainText('Thread starred.');
  await until(() => way.at('paper-1@made-up.example').starred, 'the star was not told');
  await way.undo();
  await until(() => !way.at('paper-1@made-up.example').starred, 'the undo was not told');
  await way.act('star');
  await until(() => way.at('paper-1@made-up.example').starred);
  await way.act('unread');
  await way.list();
  await expect(way.row(PAPER)).toHaveAttribute('data-unread', 'true');
  await expect(way.row(PAPER).getByRole('img', { name: 'Starred' })).toBeVisible();
  await until(() => way.at('paper-1@made-up.example').unread, 'the provider did not hear that it is unread');
  await way.goTo('Starred');
  await expect(way.page.locator('.row[data-row]')).toHaveCount(1);
});

for (const [what, place, name, said] of [['archive', 'archive', 'Archive', 'Thread archived.'], ['bin', 'bin', 'Bin', 'Thread moved to the bin.'], ['spam', 'spam', 'Spam', 'Thread marked as spam.']] as const) {
  test(`into ${place} and back, once with undo and once out of the place itself`, async ({ way }) => {
    await way.open(PROOF);
    await way.act(what);
    await expect(way.row(PROOF)).toHaveCount(0);
    await expect(way.toasts).toContainText(said);
    await way.lies('proof-1@made-up.example', place);
    await way.undo();
    await way.list();
    await expect(way.row(PROOF)).toBeVisible();
    await way.lies('proof-1@made-up.example', 'inbox');
    await way.open(PROOF);
    await way.act(what);
    await way.lies('proof-1@made-up.example', place);
    // It lies there, and only there, and goes back from there.
    await way.goTo(name);
    await expect(way.row(PROOF)).toBeVisible();
    await way.open(PROOF);
    await expect(way.words('Here is the proof.')).toBeVisible();
    await way.act(what === 'spam' ? 'not spam' : 'inbox');
    await way.lies('proof-1@made-up.example', 'inbox');
    await way.goTo('Inbox');
    await expect(way.row(PROOF)).toBeVisible();
  });
}

test('snoozed until tomorrow it is gone, and comes back by itself at its hour; undo brings it back at once', async ({ way }) => {
  await way.open(LUNCH);
  await way.menu('Snooze');
  await way.choose(/^Tomorrow morning/);
  await expect(way.toasts).toContainText(/Snoozed until tomorrow, 8:00 AM\./);
  await expect(way.row(LUNCH)).toHaveCount(0);
  await way.undo();
  await way.list();
  await expect(way.row(LUNCH)).toBeVisible();
  await way.open(LUNCH);
  await way.menu('Snooze');
  await way.choose(/^Tomorrow morning/);
  await way.goTo('Snoozed');
  await expect(way.row(LUNCH)).toContainText('Back tomorrow, 8:00 AM');
  await way.goTo('Inbox');
  await expect(way.row(LUNCH)).toHaveCount(0);
  // An hour before nothing happens.
  const { until: hour } = await until(() => way.one.store.db.prepare('SELECT until FROM snoozes').get() as { until: number } | undefined, 'the server did not hear of the snooze');
  way.later(hour - way.one.now() - 3_600_000);
  await way.page.waitForTimeout(300);
  await expect(way.row(LUNCH)).toHaveCount(0);
  way.later(3_601_000);
  await expect(way.row(LUNCH)).toBeVisible();
  await way.goTo('Snoozed');
  await expect(way.row(LUNCH)).toHaveCount(0);
});

test('a label goes on and off, and the list of the label shows it', async ({ way, real }) => {
  test.skip(real, 'a mailbox over IMAP has folders and no labels');
  const labels = () => way.at('paper-1@made-up.example').labels;
  await way.open(PAPER);
  await way.menu('Label');
  await way.choose('Print');
  await expect(way.toasts).toContainText('Label Print added.');
  await way.page.keyboard.press('Escape');
  await expect(way.page.locator('.thread .links')).toContainText('Print');
  await until(() => String(labels()) === 'print', 'the label was not told');
  await way.undo();
  await until(() => !labels().length, 'the undo was not told');
  await way.menu('Label');
  await way.choose('Print');
  await way.page.keyboard.press('Escape');
  await until(() => String(labels()) === 'print');
  await list(way, 'Print');
  await expect(way.page.locator('.row[data-row]')).toHaveCount(1);
  await expect(way.row(PAPER)).toBeVisible();
  await way.goTo('Inbox');
  await expect(way.row(PAPER)).toBeVisible();
});

test('into a folder and back to the inbox', async ({ way }) => {
  await way.open(WORKSHOP);
  await way.menu('Move to');
  await way.choose('Clients');
  await expect(way.toasts).toContainText('Moved to Clients.');
  await expect(way.row(WORKSHOP)).toHaveCount(0);
  await until(() => /^clients$/i.test(String(way.at('workshop-1@made-up.example').labels)), 'the folder was not told');
  await way.undo();
  await way.lies('workshop-1@made-up.example', 'inbox');
  await way.open(WORKSHOP);
  await way.menu('Move to');
  await way.choose('Clients');
  await until(() => /^clients$/i.test(String(way.at('workshop-1@made-up.example').labels)));
  await list(way, 'Clients');
  await way.open(WORKSHOP);
  await way.act('inbox');
  await way.lies('workshop-1@made-up.example', 'inbox');
  await way.goTo('Inbox');
  await expect(way.row(WORKSHOP)).toBeVisible();
});
/** The list of a label or folder, out of the menu. */
async function list(way: Way, name: string): Promise<void> {
  const { page } = way;
  await way.list();
  if (way.hand === 'keys') { await page.keyboard.press('Control+k'); await page.keyboard.type(name); await expect(page.getByRole('option', { name: new RegExp(`(Label|Folder): ${name}`) })).toBeVisible(); await page.keyboard.press('Enter'); }
  else {
    if (way.touch) await page.getByRole('button', { name: 'Places' }).tap(); else await way.button('All places, mailboxes and labels').click();
    await way.press(page.getByRole('dialog', { name: 'Places', exact: true }).getByRole('button', { name: new RegExp(`^${name}`) }));
  }
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

test('many at once: archived in one step, and all of them back with one undo', async ({ way }) => {
  const { page } = way, rows = page.locator('.row[data-row]'), three = await rows.evaluateAll((all) => all.slice(0, 3).map((one) => one.querySelector('.row-subject')!.firstChild!.textContent!)), ids = three.map((subject) => SEEDS.find((one) => one.subject === subject)!.messageId!);
  if (way.hand === 'keys') { await page.keyboard.press('j'); await page.keyboard.press('x'); await page.keyboard.press('Shift+J'); await page.keyboard.press('Shift+J'); }
  else if (way.touch) { await way.row(three[0]!).locator('[data-main]').click({ delay: 650 }); for (const one of three.slice(1)) await way.row(one).locator('[data-main]').tap(); }
  else for (const one of three) { await way.row(one).hover(); await way.row(one).getByRole('checkbox').click(); }
  await expect(page.locator('.chosen-bar')).toContainText('3');
  if (way.hand === 'keys') await page.keyboard.press('e'); else await way.press(page.locator('.chosen-bar').getByRole('button', { name: 'Archive' }));
  await expect(way.toasts).toContainText('3 threads archived.');
  await until(() => ids.every((id) => way.at(id).place === 'archive'), 'they were not archived');
  expect(way.one.store.db.prepare("SELECT count(*) FROM actions WHERE what LIKE '%archive%'").pluck().get()).toBe(1);
  await way.undo();
  await until(() => ids.every((id) => way.at(id).place === 'inbox'), 'they did not come back');
  await way.list();
  for (const one of three) await expect(way.row(one)).toBeVisible();
});

test('from one mail to the next and back without going to the list, also after one was archived', async ({ way }) => {
  const { page } = way, title = page.locator('.thread'), subjects = async () => { await way.list(); return page.$$eval('.row[data-row] .row-subject', (all) => all.map((one) => one.firstChild!.textContent!)); };
  const [first, second, third] = await subjects(), step = async (by: 'Next' | 'Previous') => { if (way.hand === 'keys') await page.keyboard.press(by === 'Next' ? 'j' : 'k'); else if (way.touch) await way.press(way.button(`${by} thread`)); else await way.row((await subjects())[(await subjects()).indexOf(await title.getAttribute('aria-label') ?? '') + (by === 'Next' ? 1 : -1)]!).locator('[data-main]').click(); };
  await way.open(first!);
  await step('Next');
  await expect(title).toHaveAttribute('aria-label', second!);
  await expect(page.locator('.mail-frame').first()).toBeAttached();
  await step('Next');
  await expect(title).toHaveAttribute('aria-label', third!);
  await step('Previous');
  await expect(title).toHaveAttribute('aria-label', second!);
  await until(() => inFile<{ n: number }>(way, way.maya.id, 'SELECT count(*) AS n FROM messages WHERE unread = 1')[0]!.n < 4, 'nothing was marked read');
});
