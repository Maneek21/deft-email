/** Email at hand like an app: new mail while no page is open, addresses that are pressed in other programs, and how it is installed. */
import type { Page } from '@playwright/test';
import type { FakeMailbox } from '../../../server/providers/fake/index.ts';
import { Assistant } from '../../help/agent.ts';
import { BEA, expect, IVO, OSCAR, test, until, type Way } from './hands.ts';
import { ready, Told } from './told.ts';

// The small browser of the other tests shows no notices.
test.use({ channel: 'chromium', permissions: ['notifications'] });

const group = (way: Way, name: string) => way.page.getByRole('group', { name, exact: true });
/** One of several choices in the settings. */
const pick = (way: Way, of: string, name: string) => way.press(way.hand === 'keys' ? group(way, of).getByRole('radio', { name }) : group(way, of).getByText(name, { exact: true }));
const CLOSED = 'Tell me also while Email is closed';
const devices = (way: Way) => way.one.store.db.prepare('SELECT name, says, which, quiet FROM push_devices ORDER BY made_at').all() as { name: string; says: string; which: string; quiet: string | null }[];
/** The settings, as soon as the page is ready for keys. */
const settings = async (way: Way) => { await expect(way.page.locator('.row[data-row]').first()).toBeVisible(); await way.page.waitForTimeout(300); await way.settings(); };
const switchOn = async (way: Way) => { await settings(way); await pick(way, CLOSED, 'Yes'); await expect(group(way, 'What it says')).toBeVisible(); };
/** No page of Email is open any more. */
const leave = async (way: Way) => { await way.page.goto(`${way.url}/app/icon-192.png`); await until(() => !way.one.deps.events.hears(way.one.store.db.prepare('SELECT id FROM sessions').pluck().all() as string[]), 'its stream is still open'); };
/** Read in another mail program. */
const elsewhere = (way: Way, messageId: string) => { const box = way.maya.box as FakeMailbox; box.elsewhere(box.mails().find((one) => one.messageId === messageId)!.ref, { unread: false }); };
const shut = async (way: Way) => { if (way.hand === 'keys') await way.page.keyboard.press('Escape'); else await way.press(way.button(way.touch ? 'Back to your mail' : 'Close the settings')); };
/** A window that the browser opens. The hand goes on in it. */
const window_ = async (way: Way, path: string): Promise<Way> => { const page = await way.page.context().newPage(); await page.goto(way.url + path); return way.in(page); };

test('it is switched on in the settings, and a mail that comes while no page is open is told once. Pressing the notice opens it', async ({ way }) => {
  const told = await Told.in(way);
  await way.page.reload();
  await ready(way.page);
  await switchOn(way);
  // At the beginning it says only that there is mail, and only when it needs the person.
  expect(devices(way)).toMatchObject([{ says: 'that', which: 'needs', quiet: null }]);
  await pick(way, 'What it says', 'Who and what about');
  await pick(way, 'Which mail', 'All in the inbox');
  await until(() => { const [one] = devices(way); return one?.says === 'who' && one.which === 'all'; });
  await expect(group(way, 'Devices that hear of new mail')).toContainText('This device');
  await leave(way);
  way.maya.box.deliver({ from: BEA, subject: 'The grey paper is here', text: 'All of it, this morning.', messageId: 'grey@made-up.example' });
  await told.shows({ title: 'Bea Oduya', body: 'The grey paper is here' });
  await told.nothingMore(1);
  const path = await told.press('Bea Oduya');
  expect(path).toMatch(/^\/t\//);
  const next = await window_(way, path!);
  await expect(next.page.locator('.thread')).toHaveAttribute('aria-label', /The grey paper is here/);
  await expect(next.words('All of it, this morning.')).toBeVisible();
  await until(() => !way.at('grey@made-up.example').unread, 'it was not read');
  await told.shows();
});

test('in the window that is open already the thread opens beside what was there, and several mails at once lead to the list', async ({ way }) => {
  const told = await Told.in(way);
  await way.page.reload();
  await ready(way.page);
  await switchOn(way);
  await pick(way, 'What it says', 'Who and what about');
  await pick(way, 'Which mail', 'All in the inbox');
  await until(() => devices(way)[0]?.which === 'all');
  await shut(way);
  // The person looks at another tab.
  const other = await way.page.context().newPage();
  await told.behind(other);
  way.maya.box.deliver({ from: OSCAR, subject: 'One more proof', text: 'With the new blue.', messageId: 'blue@made-up.example' });
  await told.shows({ title: 'Oscar Lind', body: 'One more proof' });
  await told.nothingMore(1);
  expect(await told.press('Oscar Lind')).toBeNull();
  await expect(way.page.locator('.thread')).toHaveAttribute('aria-label', /One more proof/);
  await expect(way.words('With the new blue.')).toBeVisible();
  await told.behind(other);
  way.maya.box.deliver({ from: BEA, subject: 'First', messageId: 'first@made-up.example' }); way.maya.box.deliver({ from: IVO, subject: 'The other one', messageId: 'second@made-up.example' });
  await told.shows({ title: '2 new threads' });
  expect(await told.press('2 new threads')).toBeNull();
  await expect(way.page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible();
  await expect(way.row('The other one')).toBeVisible();
  await other.close();
});

test('a new mail that an assistant wants sent leads to the drafts, in the window that is open and in a new one', async ({ way }) => {
  const told = await Told.in(way);
  await way.page.reload();
  await ready(way.page);
  await switchOn(way);
  await pick(way, 'What it says', 'Who and what about');
  await until(() => devices(way)[0]?.says === 'who');
  await shut(way);
  const { address, key } = (await way.caller.ask('newAgent', { in: { name: 'Helper', mailboxes: [way.maya.id], may: ['draft'] } })).body as { address: string; key: string }, agent = new Assistant(address.replace(/\/mcp$/, ''), key);
  const asks = async (subject: string) => { const { draft } = await agent.must('write_draft', { key: crypto.randomUUID(), kind: 'new', mailbox: way.maya.id, to: ['bea@lanternbooks.example'], subject, text: 'Here it is.' }); await agent.must('ask_to_send', { draft, note: `About ${subject}.` }); };
  const other = await way.page.context().newPage();
  await told.behind(other);
  await asks('The list for March');
  await told.shows({ title: 'Helper asks you to send a mail', body: 'The list for March' });
  expect(await told.press('Helper asks you to send a mail')).toBeNull();
  await expect(way.page.locator('.row').first()).toContainText('Helper asks: About The list for March.');
  await other.close();
  await leave(way);
  await asks('The list for April');
  await told.shows({ title: 'Helper asks you to send a mail', body: 'The list for April' });
  const path = await told.press('Helper asks you to send a mail');
  expect(path).toBe('/#/drafts');
  await expect((await window_(way, path!)).page.locator('.row').first()).toContainText('Helper asks: About The list for April.');
});

test('the notice of a new mail that an assistant wants sent goes when the person has dealt with it in the page', async ({ way }) => {
  const told = await Told.in(way);
  await way.page.reload();
  await ready(way.page);
  await switchOn(way);
  await pick(way, 'What it says', 'Who and what about');
  await until(() => devices(way)[0]?.says === 'who');
  await shut(way);
  const { address, key } = (await way.caller.ask('newAgent', { in: { name: 'Helper', mailboxes: [way.maya.id], may: ['draft'] } })).body as { address: string; key: string }, agent = new Assistant(address.replace(/\/mcp$/, ''), key);
  const asks = async (subject: string) => { const { draft } = await agent.must('write_draft', { key: crypto.randomUUID(), kind: 'new', mailbox: way.maya.id, to: ['bea@lanternbooks.example'], subject, text: 'Here it is.' }); await agent.must('ask_to_send', { draft, note: `About ${subject}.` }); return draft as string; };
  // Somebody looks at another tab, so it is said, and the page is open behind it.
  const other = await way.page.context().newPage();
  await told.behind(other);
  const march = await asks('The list for March');
  await told.shows({ title: 'Helper asks you to send a mail', body: 'The list for March' });
  await asks('The list for April');
  // Two of the same moment have no order.
  await expect.poll(async () => (await told.notices()).map((it) => it.body).sort()).toEqual(['The list for April', 'The list for March']);
  await way.caller.ask('notNow', { params: { id: march } });
  // The one that still waits stays.
  await told.shows({ body: 'The list for April' });
  await other.close();
});

test('several new mails lead to the list of all mailboxes, and a window in which something was begun stays with all of its words', async ({ way }) => {
  const told = await Told.in(way), { page } = way;
  await page.reload();
  await ready(page);
  await switchOn(way);
  await pick(way, 'What it says', 'Who and what about');
  await pick(way, 'Which mail', 'All in the inbox');
  await until(() => devices(way)[0]?.which === 'all');
  await shut(way);
  // Only the other mailbox is on the screen.
  const { mailboxes } = (await way.caller.ask('me')).body as { mailboxes: { id: string }[] }, n = String(mailboxes.findIndex((one) => one.id === way.hello.id) + 2);
  await page.keyboard.press(n);
  const both = async (a: string, b: string) => { way.maya.box.deliver({ from: BEA, subject: a, text: 'Hello.' }); way.maya.box.deliver({ from: IVO, subject: b, text: 'Hello.' }); await told.shows({ title: '2 new threads' }); }, other = await page.context().newPage();
  await told.behind(other);
  await both('First', 'The other one');
  await expect(way.row('The other one')).toHaveCount(0);
  expect(await told.press('2 new threads')).toBeNull();
  await expect(way.row('The other one')).toBeVisible();
  // A task is being written.
  await page.bringToFront();
  await way.open('The other one');
  if (way.hand === 'keys') await page.keyboard.press('t'); else await way.press(way.touch ? page.getByRole('navigation', { name: 'This thread' }).getByRole('button', { name: 'Task' }) : way.button('Make a task', page.locator('.thread-bar')));
  await way.fill(page.locator('#task-title'), 'Ask Ivo for the plan');
  await told.behind(other);
  await both('Third', 'Fourth');
  expect(await told.press('2 new threads')).toBeNull();
  await expect(way.toasts).toContainText('Mail waits for you in the inbox.');
  await expect(page.locator('#task-title')).toHaveValue('Ask Ivo for the plan');
  await page.bringToFront();
  // The keyboard stays in a window until that is closed.
  if (way.hand !== 'keys') { await way.press(way.button('Open', way.toasts)); await way.press(way.button('Throw it away')); await expect(page.locator('#task-title')).toHaveCount(0); await expect(way.row('Fourth')).toBeVisible(); }
  await other.close();
});

test('a saved reply that is being written stays when a notice is pressed', async ({ way }) => {
  const told = await Told.in(way), { page } = way, text = page.getByRole('textbox', { name: 'Text', exact: true });
  await page.reload();
  await ready(page);
  await switchOn(way);
  await pick(way, 'What it says', 'Who and what about');
  await pick(way, 'Which mail', 'All in the inbox');
  await until(() => devices(way)[0]?.which === 'all');
  await way.press(way.button('New saved reply'));
  if (way.hand === 'keys') await way.reach(text); else await way.press(text);
  await page.keyboard.type('We are open from nine');
  const other = await page.context().newPage();
  await told.behind(other);
  way.maya.box.deliver({ from: OSCAR, subject: 'One more proof', text: 'With the new blue.' });
  await told.shows({ title: 'Oscar Lind', body: 'One more proof' });
  expect(await told.press('Oscar Lind')).toBeNull();
  await expect(way.toasts).toContainText('Mail waits for you in the inbox.');
  await expect(text).toContainText('We are open from nine');
  await other.close();
});

for (const what of ['Signature', 'Name in the menu']) test(`what is typed and not saved stays when a notice is pressed, and a message leads to the mail: ${what}`, async ({ way }) => {
  const told = await Told.in(way), { page } = way;
  await page.reload();
  await ready(page);
  await switchOn(way);
  await pick(way, 'What it says', 'Who and what about');
  await pick(way, 'Which mail', 'All in the inbox');
  await until(() => devices(way)[0]?.which === 'all');
  const box = page.locator('.set-box').first(), words = box.getByRole('textbox', { name: what }), typed = () => words.evaluate((one) => (one as HTMLInputElement).value ?? one.textContent);
  await way.press(box.getByRole('button').first());
  await words.focus();
  await page.keyboard.type('Maya, until five');
  const other = await page.context().newPage();
  await told.behind(other);
  way.maya.box.deliver({ from: OSCAR, subject: 'One more proof', text: 'With the new blue.' });
  await told.shows({ title: 'Oscar Lind', body: 'One more proof' });
  expect(await told.press('Oscar Lind')).toBeNull();
  await expect(way.toasts).toContainText('Mail waits for you in the inbox.');
  expect(await typed()).toContain('Maya, until five');
  await page.bringToFront();
  await way.press(way.button('Open', way.toasts));
  await way.press(way.button('Throw it away'));
  await expect(page.locator('.thread')).toHaveAttribute('aria-label', /One more proof/);
  await other.close();
});

test('the last mailbox goes, its notice goes too, and when another one comes this device hears of its mail as before', async ({ way }) => {
  const told = await Told.in(way), { page } = way;
  await page.reload();
  await ready(page);
  await switchOn(way);
  await pick(way, 'Which mail', 'All in the inbox');
  await until(() => devices(way)[0]?.which === 'all');
  await shut(way);
  // The page is open, and nobody looks at it.
  const other = await page.context().newPage();
  await told.behind(other);
  way.maya.box.deliver({ from: BEA, subject: 'Before it goes' });
  await told.shows({ title: 'New mail' });
  // The page may be fetching the text of that mail while its mailbox goes.
  way.watch.quietly(/^POST \/api\/threads\/read 404$/);
  for (const { id } of ((await way.caller.ask('me')).body as { mailboxes: { id: string }[] }).mailboxes) expect((await way.caller.ask('removeMailbox', { params: { id }, in: { sure: 'yes' } })).status).toBe(200);
  await until(() => devices(way).length === 0, 'the device is still there');
  await expect(page.getByRole('heading', { name: 'Bring in your mail' })).toBeVisible();
  await told.shows();
  await other.close();
  const { box, id } = way.one.connect('u_maya', 'maya@papermill.example');
  await way.one.live(id);
  await until(() => devices(way)[0]?.which === 'all', 'the device did not come back');
  await leave(way);
  box.deliver({ from: OSCAR, subject: 'To the new address' });
  await told.shows({ title: 'New mail' });
  // The server had thrown its address away, so it has asked for another one.
  expect(told.browsers.slice(0, 2).map(({ got }) => got.length)).toEqual([1, 1]);
});

test('whoever looks at the page gets no notice, and reading a mail anywhere takes its notice away', async ({ way, browser }) => {
  const told = await Told.in(way);
  await way.caller.ask('settings', { in: { notify: 'all' } });
  await way.page.reload();
  await ready(way.page);
  await switchOn(way);
  await pick(way, 'Which mail', 'All in the inbox');
  await until(() => devices(way)[0]?.which === 'all');
  await shut(way);
  await way.page.bringToFront();
  way.maya.box.deliver({ from: OSCAR, subject: 'Seen at once', messageId: 'seen@made-up.example' });
  await expect(way.row('Seen at once')).toBeVisible();
  await until(() => told.got.length === 1);
  await told.nothingMore(1);
  await told.shows();
  elsewhere(way, 'seen@made-up.example');
  await until(() => way.one.store.mail(way.maya.id).counts('inbox') && !way.one.store.mail(way.maya.id).list({ list: 'inbox', limit: 9 }).find((row) => row.subject === 'Seen at once')?.unread);
  // Not looked at: it stands there until it is read in another mail program. The page says nothing beside it, although its own choice is to tell of everything.
  await way.page.evaluate(() => { const own: string[] = []; Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); Object.assign(window, { own, Notification: new Proxy(Notification, { construct: (_, [title]) => { own.push(title as string); return {}; } }) }); });
  const other = await way.page.context().newPage();
  // A window of ours where somebody has to sign in first shows no mail, so it does not count.
  await other.addInitScript(() => { sessionStorage.setItem('deft-email:for', JSON.stringify({ person: 'somebody', workspace: 'else', back: false, went: true })); });
  await other.goto(`${way.url}/for`);
  await expect(other.getByRole('heading', { name: 'Sign in to Email' })).toBeVisible();
  await told.behind(other);
  way.maya.box.deliver({ from: OSCAR, subject: 'Read elsewhere', messageId: 'else@made-up.example' });
  await told.shows({ title: 'New mail', body: 'Open Email to read it.' });
  expect(await way.page.evaluate(() => (window as unknown as { own: string[] }).own)).toEqual([]);
  elsewhere(way, 'else@made-up.example');
  await told.shows();
  // Pressed while only that window is there: it stays where it is, and the mail opens in a new one.
  await leave(way);
  way.maya.box.deliver({ from: OSCAR, subject: 'Pressed beside it', messageId: 'beside@made-up.example' });
  await told.shows({ title: 'New mail' });
  expect(await told.press('New mail')).toMatch(/^\/t\//);
  elsewhere(way, 'beside@made-up.example');
  await until(() => !way.one.store.mail(way.maya.id).list({ list: 'inbox', limit: 9 }).find((row) => row.subject === 'Pressed beside it')?.unread);
  // The same with no page open: then the server says so.
  await other.close();
  way.maya.box.deliver({ from: OSCAR, subject: 'Read on the way', messageId: 'way@made-up.example' });
  await told.shows({ title: 'New mail' });
  const there = await browser.newContext(), page = await there.newPage(), session = (await way.one.signIn('u_maya', way.one.page())).session;
  await page.addInitScript((kept) => { if (window === top) localStorage.setItem('deft-email:session', kept); }, JSON.stringify({ session, until: Date.now() + 90 * 86_400_000, who: null, name: '' }));
  await page.goto(way.url);
  await page.locator('.row[data-row]', { hasText: 'Read on the way' }).locator('[data-main]').click();
  await told.shows();
  await page.goto('about:blank'); await there.close();
});

test('a thread that comes back by itself is told too, and its notice stands until somebody has it before them', async ({ way }) => {
  const told = await Told.in(way), DAY = 86_400_000, subject = 'Colours of the walls';
  await way.page.reload();
  await ready(way.page);
  await switchOn(way);
  await pick(way, 'What it says', 'Who and what about');
  await until(() => devices(way)[0]?.says === 'who');
  await shut(way);
  // It was read long ago, and it needs nobody.
  const at = `${way.url}/t/${await way.row(subject).getAttribute('data-row')}`;
  await way.open(subject);
  await way.menu('Snooze');
  await way.choose(/^Tomorrow/);
  await expect(way.toasts).toContainText('Undo');
  await expect(way.row(subject)).toHaveCount(0);
  // The row goes at once, and the press reaches the server a moment later.
  await until(() => way.one.store.db.prepare('SELECT 1 FROM snoozes').get(), 'the server has not heard of it');
  await leave(way);
  await told.nothingMore(0);
  way.later(2 * DAY);
  await told.shows({ title: 'Bea Oduya', body: subject });
  await told.nothingMore(1);
  // A page that has it open and that nobody looks at leaves it where it is. The browser of the tests shows every page, so the page is told that nobody sees it.
  await way.page.addInitScript(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' }); });
  await way.page.goto(at);
  await expect(way.page.locator('.mail-frame').first()).toBeAttached();
  // On a phone the thread lies over the list.
  if (!way.touch) await expect(way.row(subject)).toBeVisible();
  // Longer than it takes until the page looks at what stands there.
  await ready(way.page);
  await way.page.waitForTimeout(4000);
  await told.shows({ title: 'Bea Oduya' });
  await way.page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
  await told.shows();
});

test('a person sees their devices and can end each one. Signing out ends this one, and takes away what stands on its screen', async ({ way }) => {
  const told = await Told.in(way), far = await way.one.signIn('u_maya', way.one.page()), iphone = told.service.browser('Safari on iPhone');
  await far.ask('addDevice', { in: { name: iphone.name, endpoint: iphone.endpoint, keys: iphone.keys, clears: false, says: 'who', which: 'all', quiet: { from: '22:00', to: '07:00', zone: 'Europe/Berlin' } } });
  await way.page.reload();
  await ready(way.page);
  await switchOn(way);
  await pick(way, 'Which mail', 'All in the inbox');
  const list = group(way, 'Devices that hear of new mail');
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('listitem').first()).toContainText('Who and what about, for everything in the inbox, quiet from 10:00 PM to 7:00 AM');
  await way.press(way.button('End it on Safari on iPhone'));
  await expect(way.toasts).toContainText('Safari on iPhone hears of new mail no more.');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  expect((await far.ask('devices')).body.devices.map((one: { here: boolean }) => one.here)).toEqual([false]);
  await shut(way);
  const other = await way.page.context().newPage();
  await told.behind(other);
  way.maya.box.deliver({ from: BEA, subject: 'Before the end', messageId: 'end@made-up.example' });
  await told.shows({ title: 'New mail' });
  await way.page.bringToFront(); await other.close();
  // Out, through the menu of the person. What the page still asked in that moment is refused, and rightly.
  way.watch.quietly(/^GET .* 401$/);
  if (way.touch) { await way.press(way.button('Places')); await way.press(way.page.getByRole('dialog').getByRole('button', { name: 'More options' })); } else await way.press(way.button(/more options/));
  await way.choose('Sign out');
  await way.press(way.button('Sign out', way.page.getByRole('dialog')));
  await expect(way.page.getByRole('heading', { name: 'You are signed out' })).toBeVisible();
  expect(devices(way)).toEqual([]);
  way.caller.session = far.session;
  await told.shows();
  way.maya.box.deliver({ from: BEA, subject: 'After the end', messageId: 'after@made-up.example' });
  await told.nothingMore(1);
  expect(await way.page.evaluate(() => [localStorage.getItem('test push'), localStorage.getItem('deft-email:notices')])).toEqual([null, null]);
  // She comes back, and it stays off until she chooses it again.
  await way.press(way.button('Sign in with Deft'));
  await way.allow();
  await expect(way.row('After the end')).toBeVisible();
  await settings(way);
  await expect(group(way, CLOSED).getByRole('radio', { name: 'No' })).toBeChecked();
});

test('a sign-in that ran out and is made again brings it back as it was. One that was ended on another device stays off', async ({ way }) => {
  const told = await Told.in(way);
  await way.page.reload();
  await ready(way.page);
  await switchOn(way);
  await pick(way, 'What it says', 'Who and what about');
  await pick(way, 'Quiet hours', 'Every day');
  await until(() => devices(way)[0]?.quiet, 'no quiet hours');
  const from = way.page.getByLabel('From', { exact: true });
  if (way.hand === 'mouse') await from.click({ position: { x: 16, y: 16 } }); else if (way.touch) await from.tap({ position: { x: 16, y: 16 } }); else await way.reach(from);
  await way.page.keyboard.type('1130P');
  await way.page.keyboard.press('Enter');
  await until(() => devices(way)[0]?.quiet === JSON.stringify({ from: '23:30', to: '07:00', zone: 'Europe/Berlin' }), 'the hours were not kept');
  await expect.poll(() => way.page.evaluate(() => localStorage.getItem('deft-email:notices'))).toContain('23:30');
  // As if she had chosen them in India and has come home since.
  way.one.store.db.prepare('UPDATE push_devices SET quiet = ?').run(JSON.stringify({ from: '23:30', to: '07:00', zone: 'Asia/Kolkata' }));
  await way.page.reload();
  await until(() => devices(way)[0]?.quiet === JSON.stringify({ from: '23:30', to: '07:00', zone: 'Europe/Berlin' }), 'the hours go by the clock of the other place');
  way.one.store.db.prepare('UPDATE sessions SET until = 1').run();
  way.watch.quietly(/401$/);
  await way.page.reload();
  await expect(way.button('Sign in with Deft')).toBeVisible();
  await until(() => way.one.store.db.prepare('SELECT count(*) FROM push_devices').pluck().get() === 0 || (way.one.deps.inside.emit('said'), false), 'the address is still here');
  await way.press(way.button('Sign in with Deft'));
  await way.allow();
  await until(() => devices(way).length === 1, 'it did not come back');
  expect(devices(way)).toMatchObject([{ says: 'who', which: 'needs', quiet: JSON.stringify({ from: '23:30', to: '07:00', zone: 'Europe/Berlin' }) }]);
  // Ended elsewhere.
  const far = await way.one.signIn('u_maya', way.one.page()), { devices: all } = (await far.ask('devices')).body;
  await far.ask('dropDevice', { params: { id: all[0].id } });
  // What the caller of this test asks for at the end goes with the session that is good now.
  way.caller.session = far.session;
  way.watch.quietly(/POST .*devices 409$/);
  await way.page.reload();
  await expect.poll(() => way.page.evaluate(() => localStorage.getItem('deft-email:notices')), { timeout: 15_000 }).toBeNull();
  expect([devices(way), told.got]).toEqual([[], []]);
  // The same, and its browser has got another address before the page was open again.
  await switchOn(way);
  const { devices: now } = (await far.ask('devices')).body;
  await far.ask('dropDevice', { params: { id: now[0].id } });
  await way.page.evaluate((address) => { localStorage.setItem('test push address', address); }, told.service.browser().endpoint);
  await way.page.reload();
  await expect.poll(() => way.page.evaluate(() => [localStorage.getItem('deft-email:notices'), localStorage.getItem('test push')]), { timeout: 15_000 }).toEqual([null, null]);
  expect(devices(way)).toEqual([]);
});

test('a page that opens when the sign-in is over takes away what still stands on the screen of the device, and the number on the icon. The choice comes back with the person', async ({ way }) => {
  await way.page.context().addInitScript(() => { Object.assign(navigator, { setAppBadge: async (n: number) => { localStorage.setItem('test badge', String(n)); }, clearAppBadge: async () => { localStorage.setItem('test badge', 'none'); } }); });
  const told = await Told.in(way);
  await way.page.reload();
  await ready(way.page);
  await switchOn(way);
  await pick(way, 'What it says', 'Who and what about');
  await pick(way, 'Which mail', 'All in the inbox');
  await until(() => devices(way)[0]?.which === 'all');
  // The page knows it too: it hears of it a moment after the server.
  await expect.poll(() => way.page.evaluate(() => (JSON.parse(localStorage.getItem('deft-email:notices') ?? '{}') as { which?: string }).which)).toBe('all');
  await leave(way);
  way.maya.box.deliver({ from: BEA, subject: 'Between us', messageId: 'between@made-up.example' });
  await told.shows({ title: 'Bea Oduya', body: 'Between us' });
  // Nobody was here for longer than a sign-in lasts, and the browser knows that by itself.
  way.one.store.db.prepare('UPDATE sessions SET until = 1').run();
  await way.page.evaluate(() => { const key = 'deft-email:session'; localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), until: 1 })); });
  await way.page.goto(way.url);
  await expect(way.button('Sign in with Deft')).toBeVisible();
  await told.shows();
  await expect.poll(() => way.page.evaluate(() => [localStorage.getItem('test badge'), localStorage.getItem('test push')])).toEqual(['none', null]);
  await way.press(way.button('Sign in with Deft'));
  await way.allow();
  await expect(way.row('Between us')).toBeVisible();
  await expect.poll(() => way.page.evaluate(() => { const one = JSON.parse(localStorage.getItem('deft-email:notices') ?? '{}') as { which?: string; again?: true }; return [one.which, one.again]; }), { timeout: 15_000 }).toEqual(['all', undefined]);
  expect(devices(way)).toMatchObject([{ which: 'all' }]);
  way.caller.session = (await way.one.signIn('u_maya', way.one.page())).session;
});

test('an address that is pressed in another program opens a new mail with everything filled in, and nothing is sent', async ({ way }) => {
  await way.page.addInitScript(() => { Object.defineProperty(navigator, 'registerProtocolHandler', { value: (scheme: string, url: string) => { localStorage.setItem('test handler', `${scheme} ${url}`); } }); });
  await way.page.reload();
  await settings(way);
  // Only when the person says so.
  expect(await way.page.evaluate(() => localStorage.getItem('test handler'))).toBeNull();
  await way.press(way.button('Open them in Email'));
  await expect(way.page.getByText('Your browser asks you once whether you agree.')).toBeVisible();
  const said = await way.page.evaluate(() => localStorage.getItem('test handler'));
  expect(said).toBe(`mailto ${way.url}/#mailto=%s`);
  const address = 'mailto:Bea%20Oduya%3Cbea@lanternbooks.example%3E,ivo@coastline.example?cc=oscar@harbourprint.example&bcc=hanne@studio.example&subject=The%20grey%20paper%20%26%20more&body=Hi%20Bea,%0D%0A%0D%0A1%20%2B%201%20=%20%3Cb%3E2%3C/b%3E', next = await window_(way, said!.slice(`mailto ${way.url}`.length).replace('%s', encodeURIComponent(address)));
  const filled = async (page: Page) => {
    await expect(page.getByRole('textbox', { name: 'Subject' })).toHaveValue('The grey paper & more');
    await expect(page.locator('.to-chip')).toHaveText(['Bea Oduya', IVO.email, OSCAR.email, 'hanne@studio.example'].map((name) => new RegExp(name.replace(/\./g, '\\.'))));
    await expect(page.getByRole('textbox', { name: 'Message' })).toContainText('Hi Bea,');
    await expect(page.getByRole('textbox', { name: 'Message' })).toContainText('1 + 1 = <b>2</b>');
  };
  await filled(next.page);
  // It is not in the address any more, so that no second one is made with the next load.
  expect(new URL(next.page.url()).hash).toBe('');
  await next.saved();
  await next.page.reload();
  await expect(next.page.locator('.row[data-row]').first()).toBeVisible();
  expect((await way.caller.ask('drafts')).body.drafts.map((one: { subject: string }) => one.subject)).toEqual(['The grey paper & more']);
  // Some systems give it to the window that is open already.
  await next.page.evaluate((said) => { location.hash = `mailto=${said}`; }, encodeURIComponent('mailto:ivo@coastline.example?subject=One%20more'));
  await expect(next.page.getByRole('textbox', { name: 'Subject' })).toHaveValue('One more');
  expect(new URL(next.page.url()).hash).toBe('');
  await next.saved();
  await next.page.reload();
  await expect(next.page.locator('.row[data-row]').first()).toBeVisible();
  await next.page.waitForTimeout(500);
  expect((await way.caller.ask('drafts')).body.drafts.map((one: { subject: string }) => one.subject).sort()).toEqual(['One more', 'The grey paper & more']);
  expect(way.went).toEqual([]);
  await next.page.close();
});
test.describe('somebody who is not signed in', () => {
  test.use({ begin: { signedIn: false } });
  test('presses an address, signs in with Deft, and finds the new mail there', async ({ way }) => {
    await way.page.goto(`${way.url}/#mailto=${encodeURIComponent('mailto:bea@lanternbooks.example?subject=Hello')}`);
    await way.press(way.button('Sign in with Deft'));
    await way.allow();
    await expect(way.page.getByRole('textbox', { name: 'Subject' })).toHaveValue('Hello');
    expect(way.went).toEqual([]);
  });
});

test('without a line Email opens at a press on its icon, and the mail that was here is read', async ({ way }) => {
  way.maya.box.deliver({ from: BEA, subject: 'For the train', text: 'Read it on the way.' });
  await way.open('For the train');
  await expect(way.words('Read it on the way.')).toBeVisible();
  await ready(way.page);
  const context = way.page.context();
  await way.page.close();
  await context.setOffline(true);
  const next = await window_(way, '/');
  await next.open('For the train');
  await expect(next.words('Read it on the way.')).toBeVisible();
  await context.setOffline(false);
});

test('the settings say how Email is installed on this very device, and nothing comes up by itself', async ({ way }) => {
  await settings(way);
  const part = group(way, 'Email as an app');
  await expect(part).toContainText('With an icon and a window of its own.');
  await expect(part.getByRole('button')).toHaveCount(0);
  // The browser says that it could. An offer that was turned down is over.
  await way.page.evaluate(() => { window.dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => {}, userChoice: Promise.resolve({ outcome: 'dismissed' }) })); });
  await way.press(part.getByRole('button', { name: 'Install Email' }));
  await expect(part.getByRole('button')).toHaveCount(0);
  // One press is enough.
  const kept = await way.page.evaluate(() => { const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => { localStorage.setItem('test install', 'asked'); }, userChoice: Promise.resolve({ outcome: 'accepted' }) }); return window.dispatchEvent(event); });
  expect(kept).toBe(false);
  expect(await way.page.evaluate(() => localStorage.getItem('test install'))).toBeNull();
  await way.press(part.getByRole('button', { name: 'Install Email' }));
  await expect(part.getByRole('button')).toHaveCount(0);
  expect(await way.page.evaluate(() => localStorage.getItem('test install'))).toBe('asked');
  await shut(way);
});

test('the number of threads that need the person stands on the icon, also while no page is open', async ({ way }) => {
  await way.page.context().addInitScript(() => { Object.assign(navigator, { setAppBadge: async (n: number) => { localStorage.setItem('test badge', String(n)); }, clearAppBadge: async () => { localStorage.setItem('test badge', 'none'); } }); });
  const told = await Told.in(way), badge = () => way.page.evaluate(() => localStorage.getItem('test badge')), needs = () => [way.maya, way.hello].reduce((sum, { id }) => sum + way.one.store.mail(id).counts('inbox').needs.count, 0);
  way.maya.box.deliver({ from: BEA, subject: 'Can you look at this today?', text: 'Hi Maya,\n\ncould you please tell me by tonight whether the grey one is right?\n\nBea', messageId: 'today@made-up.example' });
  await until(() => way.one.store.mail(way.maya.id).list({ list: 'inbox', limit: 9 }).find((row) => row.subject === 'Can you look at this today?')?.group === 'needs', 'it needs nobody');
  await way.page.reload();
  await ready(way.page);
  await expect.poll(badge).toBe(String(needs()));
  await switchOn(way);
  await shut(way);
  const before = needs();
  await way.open('Can you look at this today?');
  await way.act('archive');
  await until(() => needs() === before - 1);
  await expect.poll(badge).toBe(before === 1 ? 'none' : String(before - 1));
  await leave(way);
  const worker = await told.worker();
  await worker.evaluate(() => { Object.defineProperty(navigator, 'setAppBadge', { value: async (n: number) => { Object.assign(self, { badge: n }); } }); });
  way.maya.box.deliver({ from: OSCAR, subject: 'Which blue?', text: 'Hi Maya,\n\nwhich blue shall I take? Please answer today.\n\nOscar', messageId: 'which@made-up.example' });
  await told.shows({ title: 'New mail' });
  expect(await worker.evaluate(() => (self as unknown as { badge: number }).badge)).toBe(needs());
});
