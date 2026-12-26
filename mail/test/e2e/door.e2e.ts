/** A new server that others can open belongs to nobody: one address, with a code, opens it for a workspace. */
import { rig, type Rig } from '../help/server.ts';
import { expect, test } from './site.ts';

let one: Rig;
test.afterEach(async () => { await one?.stop(); });

test('an owner opens the address from the log. The code leaves the address at once, and no other server hears of it', async ({ page, site, quiet }, info) => {
  const port = 5700 + info.parallelIndex, url = `http://localhost:${port}`;
  one = await rig({ page: site, config: { port, url, host: '0.0.0.0' } });
  quiet(page, /status of 40[13]/);
  const line = () => one.lines.findLast((it) => it.includes('/#/door/'))!, address = () => /http\S+$/.exec(line())![0], code = address().split('/').at(-1)!, sent: string[] = [];
  page.on('request', (request) => sent.push(`${request.url()} ${request.headers().referer ?? ''} ${new URL(request.url()).port === String(port) ? '' : request.postData() ?? ''}`));

  // Without it one comes to the same page as everywhere, and is told what is missing.
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Your mail, next to your work' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign in with Deft' }).click();
  await page.getByRole('button', { name: /Allow as Hanne/ }).click();
  await expect(page.getByRole('alert')).toContainText('This Email does not know yet which workspace it belongs to. Whoever runs this server opens the address that stands in its log');

  // Pasted into the tab in which Email is open already.
  await page.evaluate((to) => { (globalThis as unknown as { location: { href: string } }).location.href = to; }, address());
  await expect(page.getByRole('heading', { name: 'Open Email for your workspace' })).toBeVisible();
  await expect(page).toHaveURL(`${url}/`);
  if (process.env.PICTURES) await page.screenshot({ path: 'test-results/door/open.png' });
  // A member can do nothing with it, and it is still good for the owner after that.
  await page.getByRole('button', { name: 'Sign in with Deft' }).click();
  await page.getByRole('button', { name: /Allow as Maya/ }).click();
  await expect(page.getByRole('alert')).toContainText('Only an owner or admin of your workspace can open this Email for it.');
  await page.getByRole('button', { name: 'Sign in with Deft' }).click();
  await page.getByRole('button', { name: /Allow as Hanne/ }).click();
  await expect(page.getByLabel('Email address')).toBeVisible();
  expect(await page.evaluate(() => (globalThis as unknown as { sessionStorage: { length: number } }).sessionStorage.length)).toBe(0);
  expect(sent.filter((it) => it.includes(code))).toEqual([]);

  // The same address once more is an address like any other.
  await page.goto('about:blank');
  await page.goto(address());
  await expect(page.getByLabel('Email address')).toBeVisible();
  await page.goto('about:blank');
});

test('an address that ran out says how to get a new one', async ({ page, site, quiet }, info) => {
  const port = 5700 + info.parallelIndex, url = `http://localhost:${port}`;
  one = await rig({ page: site, config: { port, url, host: '0.0.0.0' } });
  quiet(page, /status of 403/);
  one.clock.ahead += 61 * 60_000;
  await page.goto(/http\S+$/.exec(one.lines.find((it) => it.includes('/#/door/'))!)![0]);
  await page.getByRole('button', { name: 'Sign in with Deft' }).click();
  await expect(page.getByRole('alert')).toHaveText('This address has run out, or it was used already. Whoever runs this server starts it again. Then a new address stands in its log.');
  await page.goto('about:blank');
});
