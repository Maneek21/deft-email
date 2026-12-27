/** Two people at two pages and one shared mailbox, with the real server and a made-up provider in both of its styles: whose is this thread? What one of them does the other sees at once, and no page is loaded anew. */
import type { Page } from '@playwright/test';
import type { FakeMailbox } from '../../server/providers/fake/index.ts';
import { rig, until, type Rig } from '../help/server.ts';
import { signIn } from './journey.ts';
import { expect, isPhone, test as base } from './site.ts';

const bea = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' }, SUBJECT = 'Paper samples for the spring book', OTHERS = ['Two proofs', 'The cover', 'An invoice'];
type World = { one: Rig; url: string; id: string; box: FakeMailbox; jonas: Page };
const test = base.extend<{ style: 'labels' | 'folders'; world: World }>({
  style: ['labels', { option: true }],
  world: async ({ site, browser, page, style }, use, info) => {
    const port = 5670 + info.parallelIndex, url = `http://localhost:${port}`, one = await rig({ page: site, config: { port, url } });
    for (const person of ['u_maya', 'u_jonas', 'u_hanne']) await one.signIn(person);
    const { id, box } = one.connect('u_maya', 'hello@studio.example', { style });
    one.store.changeMailbox(id, { name: 'Hello' });
    one.share(id, 'u_jonas', 'reply');
    [SUBJECT, ...OTHERS].forEach((subject, i) => box.deliver({ from: bea, subject, text: `Hi all,\n\nabout ${subject.toLowerCase()}.\n\nBea`, messageId: `whose-${i}@made-up.example`, at: Date.now() - (i + 1) * 3_600_000 }));
    await one.live(id);
    const others = await browser.newContext({ viewport: page.viewportSize(), hasTouch: isPhone(page), isMobile: isPhone(page) }), jonas = await others.newPage();
    // Both look at something else, and their browsers may show notices.
    for (const tab of [page, jonas]) await tab.addInitScript(() => { const told: string[] = [], page = globalThis as unknown as { document: { hasFocus: () => boolean } }; Object.assign(page, { told, Notification: class { static permission = 'granted'; static requestPermission = async () => 'granted'; onclick = null; constructor(title: string) { told.push(title); } close() {} } }); page.document.hasFocus = () => false; });
    await signIn(page, url, 'Maya'); await signIn(jonas, url, 'Jonas');
    for (const tab of [page, jonas]) await expect(row(tab, SUBJECT)).toBeVisible();
    await use({ one, url, id, box, jonas });
    for (const tab of [page, jonas]) await tab.goto('about:blank');
    await others.close();
    await one.stop();
  },
});
const row = (page: Page, subject: string) => page.locator('.row[data-row]', { hasText: subject }), chip = (page: Page) => page.locator('.thread .has-chip'), toasts = (page: Page) => page.getByRole('region', { name: 'What just happened' });
const open = async (page: Page, subject: string) => { await row(page, subject).locator('[data-main]').click(); await expect(page.locator('.mail-frame').first()).toBeAttached(); };
const back = async (page: Page) => { if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click(); };
/** The head of the open thread says who has it. */
const says = (page: Page, whose: string) => expect(chip(page)).toHaveAccessibleName(`${whose}, change`);
const giveTo = async (page: Page, name: string | RegExp) => { await chip(page).click(); await page.getByRole('option', { name }).click(); };
const told = (page: Page) => page.evaluate(() => (globalThis as unknown as { told: string[] }).told);
const goTo = async (page: Page, place: string) => { if (isPhone(page)) { await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${place}`) }).click(); } else await page.locator('.sidebar').getByRole('button', { name: new RegExp(`^${place}`) }).first().click(); };

for (const style of ['labels', 'folders'] as const) test.describe(`a mailbox with ${style}`, () => {
  test.use({ style });

  test('what one gives the other has at once, and when both press the later one counts for both', async ({ page, world: { one, id, jonas }, quiet }) => {
    quiet(page); quiet(jonas);
    await open(page, SUBJECT); await open(jonas, SUBJECT);
    for (const tab of [page, jonas]) await says(tab, 'Nobody has it');
    await giveTo(page, /^Jonas/);
    await says(page, 'Jonas has it'); await says(jonas, 'You have it');
    await expect(toasts(jonas)).toContainText(`Maya gave you: ${SUBJECT}`);
    await expect.poll(() => told(jonas)).toEqual([`Maya gave you: ${SUBJECT}`]);
    // Both open the window. The one who presses later does not know yet what the other did.
    await chip(page).click(); await chip(jonas).click();
    await Promise.all([page.getByRole('option', { name: /^Me/ }).click(), jonas.getByRole('option', { name: /^Nobody/ }).click()]);
    const thread = one.store.mail(id).list({ list: 'inbox', limit: 9 }).find((it) => it.subject === SUBJECT)!.id, last = () => one.store.db.prepare("SELECT p.person, a.what ->> 'person' AS to_ FROM actions a JOIN people p ON p.id = a.person WHERE a.what ->> 'do' = 'own' ORDER BY a.rowid").all() as { person: string; to_: string | null }[];
    await until(() => last().length === 3);
    const owner = last().at(-1)!.to_;
    expect(one.store.mail(id).row(thread)!.owner).toBe(owner);
    await says(page, owner === null ? 'Nobody has it' : 'You have it'); await says(jonas, owner === null ? 'Nobody has it' : 'Maya has it');
    // What one takes oneself is told to nobody.
    expect(await told(page)).toEqual([]);
  });

  test('who answers has it for both, from the moment the mail has truly gone', async ({ page, world: { one, id, box, jonas }, quiet }) => {
    quiet(page); quiet(jonas);
    await open(page, SUBJECT); await open(jonas, SUBJECT);
    await jonas.getByRole('button', { name: 'Reply', exact: true }).click();
    await jonas.getByRole('textbox', { name: 'Message' }).pressSequentially('The grey one, please.');
    await jonas.getByRole('button', { name: 'Send', exact: true }).click();
    // It waits, and Maya sees the answer. Nobody has the thread yet.
    await expect(page.getByText('Goes out in a moment').first()).toBeVisible();
    for (const tab of [page, jonas]) await says(tab, 'Nobody has it');
    one.clock.ahead += 11_000; one.deps.inside.emit('outgoing', id);
    await says(page, 'Jonas has it'); await says(jonas, 'You have it');
    expect(box.went).toHaveLength(1);
    await back(page);
    await expect(row(page, SUBJECT).locator('.row-has')).toHaveAccessibleName('Jonas has it');
  });

  test('several at once are one word to the other, and new mail in what they have is theirs alone to hear of', async ({ page, world: { id, one, box, jonas }, quiet }) => {
    quiet(page); quiet(jonas);
    one.store.db.prepare("UPDATE people SET settings = json_set(settings, '$.notify', 'all')").run();
    await page.reload(); await jonas.reload();
    await expect(row(page, OTHERS[0]!)).toBeVisible();
    await expect(row(jonas, OTHERS[0]!)).toBeVisible();
    await row(page, OTHERS[0]!).locator('input').dispatchEvent('click');
    for (const subject of OTHERS.slice(1)) await (isPhone(page) ? row(page, subject).locator('[data-main]').click() : row(page, subject).locator('[data-main]').click({ modifiers: ['ControlOrMeta'] }));
    await page.getByRole('button', { name: 'Give to', exact: true }).click();
    await page.getByRole('option', { name: /^Jonas/ }).click();
    await expect(toasts(page)).toContainText('Jonas has 3 threads now.');
    await expect(toasts(jonas)).toContainText('Maya gave you 3 threads.');
    await expect(jonas.locator('.toast')).toHaveCount(1);
    await expect.poll(() => told(jonas)).toEqual(['Maya gave you 3 threads']);
    box.deliver({ from: bea, subject: `Re: ${OTHERS[0]}`, text: 'One more thing.', messageId: 'whose-more@made-up.example', answers: ['whose-1@made-up.example'], at: Date.now(), unread: true });
    await expect.poll(() => told(jonas)).toEqual(['Maya gave you 3 threads', 'Bea Oduya']);
    box.deliver({ from: bea, subject: 'Something new', text: 'Hello.', messageId: 'whose-new@made-up.example', at: Date.now(), unread: true });
    await expect.poll(() => told(jonas)).toHaveLength(3);
    // What nobody has is told to both, as before.
    await expect.poll(() => told(page)).toEqual(['Bea Oduya']);
    await goTo(jonas, 'Given to me');
    for (const subject of OTHERS) await expect(row(jonas, subject)).toBeVisible();
    await expect(row(jonas, SUBJECT)).toHaveCount(0);
    expect(one.store.mail(id).list({ list: 'inbox', limit: 9 }).filter((it) => it.owner === 'u_jonas')).toHaveLength(3);
  });

  test('a rule gives what comes to a colleague, and when they are taken out it is nobody’s and the rule says so', async ({ page, world: { one, id, box, jonas }, quiet }) => {
    quiet(page); quiet(jonas, new RegExp(`status of 404 .*/api/threads/(read|${id}\\.[^/]+(/(links|notes|panel))?)$`));
    const item = (name: string | RegExp) => page.locator('.menu').getByRole('menuitem', { name }).or(page.locator('.menu').getByRole('button', { name })), button = (name: string) => page.getByRole('button', { name, exact: true });
    await open(page, SUBJECT);
    await button('More').last().click(); await item(/^Always do this/).click();
    await button('Do more with it').click(); await item('Give to').click(); await item(/^Jonas/).click();
    await page.locator('.rule-says').getByRole('button', { name: /^Where it stands/ }).click(); await item(/^Stands where it does/).click();
    await expect(page.locator('.rule-says')).toHaveText(/^Mail from Bea Oduya is given to Jonas .*\.$/);
    await button('Always do this').click();
    await expect(toasts(page)).toContainText('from now on');
    await back(page);
    box.deliver({ from: bea, subject: 'Something new', text: 'Hello.', messageId: 'whose-new@made-up.example', at: Date.now(), unread: true });
    await expect(row(page, 'Something new').locator('.row-has')).toHaveAccessibleName('Jonas has it');
    await expect(row(jonas, 'Something new').locator('.row-has')).toHaveAccessibleName('You have it');
    // What lay there before stays nobody's.
    await expect(row(page, OTHERS[0]!).locator('.row-has')).toHaveCount(0);
    const maya = await one.signIn('u_maya'), { list } = (await maya.ask('access', { params: { id } })).body;
    // Hanne comes in his place, so it is still a mailbox of several.
    expect((await maya.ask('setAccess', { params: { id }, in: { people: [{ id: 'u_hanne', may: 'reply' }], from: list } })).status).toBe(200);
    await expect(row(page, 'Something new').locator('.row-has')).toHaveCount(0);
    await expect(row(jonas, 'Something new')).toHaveCount(0);
    await goTo(page, 'Nobody has it');
    await expect(row(page, 'Something new')).toBeVisible();
    box.deliver({ from: bea, subject: 'And one more', text: 'Hello.', messageId: 'whose-last@made-up.example', at: Date.now(), unread: true });
    await expect(row(page, 'And one more')).toBeVisible();
    if (isPhone(page)) { await page.getByRole('button', { name: 'Places' }).click(); await page.getByRole('button', { name: 'More options' }).click(); } else await page.getByRole('button', { name: /more options/ }).click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
    await expect(page.locator('.kept-rule')).toContainText('may not answer in this mailbox any more, so this rule does nothing.');
  });
});
