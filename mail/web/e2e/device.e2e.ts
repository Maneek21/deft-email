/** This device in the settings, on made-up browsers: what is chosen, what goes wrong, and what is said where it cannot be done. */
import { expect } from '@playwright/test';
import { atDevice, browserIs, CLOSED, others, pick, switchOn } from './device-states.ts';
import { asked, openSettings, toasts } from './hand.ts';
import { isPhone, lines, open, put, settled, standInOnly, test, turn } from './page.ts';

test.beforeEach(({ page }) => standInOnly(page, 'a made-up browser and its push service'));

test('nothing is asked of the browser before the person says yes, and what they choose counts at once', async ({ page }) => {
  await open(page);
  await browserIs(page);
  await atDevice(page);
  await settled(page);
  expect((await asked(page, /devices/)).filter((one) => !one.line.startsWith('GET /api/me/devices'))).toEqual([]);
  expect(await page.evaluate(() => Notification.permission)).toBe('default');
  await switchOn(page);
  await expect(page.getByRole('group', { name: 'What it says' }).getByRole('radio', { name: 'Only that there is mail' })).toBeChecked();
  await expect(page.getByRole('group', { name: 'Which mail' }).getByRole('radio', { name: 'What needs me' })).toBeChecked();
  await expect(page.getByRole('group', { name: 'Quiet hours' }).getByRole('radio', { name: 'None' })).toBeChecked();
  await pick(page, 'What it says', 'Who and what about');
  await pick(page, 'Which mail', 'All in the inbox');
  await pick(page, 'Quiet hours', 'Every day');
  await page.getByLabel('To', { exact: true }).fill('06:30');
  // A time counts when it is left, and the other field takes the keyboard.
  await page.getByLabel('From', { exact: true }).focus();
  await expect(page.getByRole('listitem').filter({ hasText: 'This device' })).toContainText('Who and what about, for everything in the inbox, quiet from 10:00 PM to 6:30 AM');
  expect((await asked(page, /(POST|PATCH) .*devices/)).map((one) => one.body)).toMatchObject([{ says: 'that', which: 'needs', quiet: null, endpoint: 'https://push.example/this' }, { says: 'who' }, { which: 'all' }, { quiet: { from: '22:00', to: '07:00', zone: 'Europe/Berlin' } }, { quiet: { from: '22:00', to: '06:30', zone: 'Europe/Berlin' } }]);
  // The choice for open pages says that this one counts here.
  await expect(page.getByText('On this device the choice under “This device” counts.')).toBeVisible();
  await pick(page, CLOSED, 'No');
  await expect(page.getByRole('group', { name: 'What it says' })).toHaveCount(0);
  await expect(page.getByText('On this device the choice under “This device” counts.')).toHaveCount(0);
  expect(await page.evaluate(() => [window.standIn.devices.length, localStorage.getItem('deft-email:notices')])).toEqual([0, null]);
});

test('whoever says no to their browser has nothing switched on, and is told where that can be changed', async ({ page }) => {
  await open(page);
  await browserIs(page, { answers: 'denied' });
  await atDevice(page);
  await pick(page, CLOSED, 'Yes');
  await expect(page.getByRole('group', { name: CLOSED })).toContainText('Your browser does not allow it. Change that beside the address of this page.');
  expect(await asked(page, /POST .*devices/)).toEqual([]);
});

test('without a line nothing changes, and it says so', async ({ page }) => {
  await open(page);
  await browserIs(page);
  await atDevice(page);
  await switchOn(page);
  await turn(page, 'offline', true);
  await pick(page, 'What it says', 'Who and what about');
  await expect(page.getByRole('alert')).toContainText('Email could not be reached.');
  await expect(page.getByRole('group', { name: 'What it says' }).getByRole('radio', { name: 'Only that there is mail' })).toBeChecked();
  await turn(page, 'offline', false);
  await pick(page, 'What it says', 'Who and what about');
  await expect(page.getByRole('group', { name: 'What it says' }).getByRole('radio', { name: 'Who and what about' })).toBeChecked();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await put(page, { refuseNext: { text: 'Not just now.', fix: 'Try it in a minute.', of: 'dropDevice' } });
  await pick(page, CLOSED, 'No');
  await expect(page.getByRole('alert')).toContainText('Not just now. Try it in a minute.');
  await expect(page.getByRole('group', { name: CLOSED }).getByRole('radio', { name: 'Yes' })).toBeChecked();
});

test('settings that were opened without a line say so at the first press, and nothing is said to be done that was not', async ({ page }) => {
  await open(page);
  await browserIs(page);
  await others(page);
  await atDevice(page);
  await switchOn(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toHaveCount(0);
  await turn(page, 'offline', true);
  await atDevice(page);
  const yes = page.getByRole('group', { name: CLOSED }).getByRole('radio', { name: 'Yes' }), items = page.getByRole('group', { name: 'Devices that hear of new mail' }).getByRole('listitem'), wrong = page.locator('.set-part .wrong');
  await expect(yes).toBeChecked();
  await pick(page, CLOSED, 'No');
  await expect(wrong).toContainText('Email could not be reached.');
  await expect(yes).toBeChecked();
  // The line is back, and the devices are there without a press.
  await turn(page, 'offline', false);
  await expect(items).toHaveCount(3);
  await pick(page, 'Which mail', 'All in the inbox');
  await expect(page.getByRole('group', { name: 'Which mail' }).getByRole('radio', { name: 'All in the inbox' })).toBeChecked();
  await turn(page, 'offline', true);
  await page.getByRole('button', { name: 'End it on Firefox on Linux' }).click();
  await expect(wrong).toContainText('Email could not be reached.');
  await expect(items).toHaveCount(3);
  await expect(toasts(page)).not.toContainText('hears of new mail no more');
});

test('with one mailbox on the screen the number on the icon counts all of them, also after the last change', async ({ page }) => {
  test.skip(isPhone(page));
  await page.addInitScript(() => { Object.assign(navigator, { setAppBadge: async (n: number) => { Object.assign(window, { badge: n }); }, clearAppBadge: async () => { Object.assign(window, { badge: 0 }); } }); });
  await open(page);
  const badge = () => page.evaluate(() => (window as unknown as { badge?: number }).badge ?? -1);
  await expect.poll(async () => { await page.clock.fastForward(1500); return badge(); }).toBeGreaterThan(1);
  const n = await badge();
  await expect(page.locator('.list-note')).toContainText('All mailboxes');
  await page.keyboard.press('2');
  await expect(page.locator('.list-note')).not.toContainText('All mailboxes');
  await page.clock.fastForward(1500);
  await expect.poll(async () => (await lines(page)).map((one) => one.line)).toContainEqual(expect.stringMatching(/^GET .*threads\?.*group=needs.*limit=1$/));
  await page.locator('.row[data-row]').first().locator('[data-main]').click();
  await page.keyboard.press('e');
  await expect(toasts(page)).toContainText('Thread archived.');
  await page.clock.fastForward(1500);
  expect(await badge()).toBe(n);
  await page.clock.fastForward(30_000);
  await expect.poll(badge).toBe(n - 1);
});

test('another device is ended from here, the keyboard stays there, and Escape leaves the settings', async ({ page }) => {
  await open(page);
  await browserIs(page);
  await others(page);
  await atDevice(page);
  const list = page.getByRole('group', { name: 'Devices that hear of new mail' });
  await expect(list.getByRole('listitem')).toHaveText([/Safari on iPhone.*Who and what about, for everything in the inbox/, /Firefox on Linux.*quiet from 8:00 PM to 8:00 AM/]);
  await list.getByRole('button', { name: 'End it on Firefox on Linux' }).press('Enter');
  await expect(toasts(page)).toContainText('Firefox on Linux hears of new mail no more.');
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.locator('.set-devices')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'Settings', level: 1 })).toHaveCount(0);
});

test('far down in the settings a press moves nothing but what it is for', async ({ page }) => {
  test.skip(isPhone(page));
  await open(page);
  await browserIs(page);
  await others(page);
  await openSettings(page);
  const at = () => page.evaluate(() => [document.querySelector('.app')!.getBoundingClientRect().top, document.querySelector('.settings-top')!.getBoundingClientRect().top]), before = await at();
  await switchOn(page);
  await pick(page, 'Quiet hours', 'Every day');
  expect(await at()).toEqual(before);
});

test('the bar of the window has the colour of the page, also when the page has other colours than the device', async ({ page }) => {
  await open(page);
  await openSettings(page);
  await page.clock.fastForward(5000);
  const colours = () => page.evaluate(() => { const { backgroundColor } = getComputedStyle(document.body); return [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].every((one) => one.content === backgroundColor) && backgroundColor; });
  await page.evaluate(() => { for (const one of ['light', 'dark']) document.head.append(Object.assign(document.createElement('meta'), { name: 'theme-color', media: `(prefers-color-scheme: ${one})` })); });
  await page.getByRole('radio', { name: 'Dark' }).check({ force: true });
  await expect.poll(colours).toBe(isPhone(page) ? 'rgb(15, 14, 13)' : 'rgb(4, 4, 3)');
  await page.getByRole('radio', { name: 'Light' }).check({ force: true });
  await expect.poll(colours).toBe(isPhone(page) ? 'rgb(251, 250, 247)' : 'rgb(236, 232, 224)');
});
