/** The way of somebody who starts Email on their own computer, from the published download, with a whole Deft of its published release: DEFT_IMAGE=… DEFT_FOLDER=… node test/beside/own.ts */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect as plain, type Page } from '@playwright/test';
import { Computer, type Started } from '../../scripts/test/computer.ts';
import { connectMailbox, signUp } from './people.ts';
import { DEFT, MAIL, PEOPLE, sleep, Town, until } from './town.ts';

const OUT = join(MAIL, 'test-results/own'), expect = plain.configure({ timeout: 20_000 }), began = Date.now(), town = new Town();
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
const found: { step: string; ok: boolean; why?: string }[] = [];
const step = async (name: string, page: Page | null, work: () => Promise<void>, needed = false) => {
  let why: string | undefined;
  try { await work(); } catch (error) { why = String((error as Error).stack ?? error).replace(/\u001b\[\d+m/g, '').slice(0, 2500); }
  if (page) { await sleep(700); await page.screenshot({ path: join(OUT, `${String(found.length + 1).padStart(2, '0')}-${why ? 'FAILED-' : ''}${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}.png`) }).catch(() => {}); }
  found.push({ step: name, ok: !why, ...(why ? { why } : {}) });
  console.log(`${why ? 'NOT SO' : 'ok    '} ${Math.round((Date.now() - began) / 1000)} s  ${name}${why ? `\n${why}` : ''}`);
  if (why && needed) throw new Error(`the way ends here: ${name}`);
};
const TAG = 'mail-v0.1.1', SUBJECT = 'Paper samples for the spring book', bea = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' };
let one: Started | null = null, two: Started | null = null;
try {
  await town.begin();
  const box = town.house.box(PEOPLE.hanne, { folders: ['Sent', 'Archive'], sent: true });
  for (let i = 0; i < 20; i++) box.deliver({ from: { name: 'Lantern Books', email: 'news@lanternbooks.example' }, subject: `Notes from the shop, number ${20 - i}`, text: `What came in this week, part ${20 - i}.`, at: Date.now() - (i + 1) * 86_400_000, unread: false });
  box.deliver({ from: bea, subject: SUBJECT, text: 'Hi Hanne,\n\nCould you ask the mill for a cooler grey? I need it by Friday.\n\nBea', messageId: 'own-1@made-up.example', at: Date.now() - 3_600_000 });
  // On this computer the Deft is found by its name, as everywhere.
  appendFileSync('/etc/hosts', `\n127.0.0.1 ${new URL(DEFT).hostname} mail.example\n`);

  await step('Deft starts from its published image', null, () => town.startDeft(), true);
  const context = await town.browser.newContext({ viewport: { width: 1440, height: 960 } }), deft = await context.newPage(), page = await context.newPage();
  context.setDefaultTimeout(20_000);
  page.on('pageerror', (error) => console.log(`     the page: ${String(error).slice(0, 300)}`));
  page.on('response', (answer) => { if (/127\.0\.0\.1:\d+\/api/.test(answer.url()) && answer.status() >= 400) void answer.text().then((text) => console.log(`     ${answer.status()} from ${new URL(answer.url()).pathname}: ${text.slice(0, 200)}`), () => {}); });
  await step('Hanne signs up in Deft', deft, async () => { await signUp(deft, 'Hanne Vik', 'hanne@studio.example', 'Studio'); await deft.getByText('Skip for now').click(); await deft.waitForURL(/dashboard|welcome/); }, true);

  let mail = '';
  const world = { path: town.dir, env: { NODE_EXTRA_CA_CERTS: join(town.dir, 'ca.crt'), DEFT_EMAIL_PRIVATE_HOSTS: 'mail.example', BROWSER: 'none' } } as never, hers = new Computer(world, 'Hanne Vik');
  await step(`She downloads ${TAG} from GitHub and unpacks it`, null, async () => {
    const zip = join(town.dir, 'email.zip'), to = join(town.dir, 'Documents'); mkdirSync(to);
    execFileSync('curl', ['-sfL', '--max-time', '60', '-o', zip, `https://github.com/Maneek21/deft-email/archive/refs/tags/${TAG}.zip`]);
    execFileSync('unzip', ['-q', zip, '-d', to]);
    mail = join(to, `deft-email-${TAG}`, 'mail');
  }, true);
  let base = '';
  await step('She starts it, and it asks for her Deft', page, async () => {
    one = hers.start(mail);
    await page.goto((await one.shows(/open this one yourself: (\S+)/, 60_000))[1]!);
    await expect(page.getByRole('heading', { name: 'Where is your Deft?' })).toBeVisible();
  }, true);
  await step('She types the address as she sees it in the browser', page, async () => { await page.getByLabel('Address of your Deft').fill(`${DEFT}/dashboard`); await page.getByRole('button', { name: 'Continue' }).click(); await expect(page.getByRole('heading', { name: 'Your mail opens here in a moment' })).toBeVisible(); }, true);
  await step('It gets itself ready, and the page goes on by itself', page, async () => { base = (await one!.shows(/Open Email here: (http:\/\/127\.0\.0\.1:\d+)/, 8 * 60_000))[1]!; await page.waitForURL((url) => url.origin === base); await expect(page.getByRole('button', { name: 'Sign in with Deft' })).toBeVisible(); expect(one!.said()).toContain('This is version 0.1.1'); }, true);
  await step('Deft asks her whether Email may act for her', page, async () => { await page.getByRole('button', { name: 'Sign in with Deft' }).click(); await expect(page.getByText('Connect Deft to Email?')).toBeVisible(); await expect(page.getByRole('button', { name: 'Allow access' })).toBeVisible(); }, true);
  await step('She allows it, and is back on her own computer', page, async () => { await page.getByRole('button', { name: 'Allow access' }).click(); await page.waitForURL((url) => url.origin === base); await expect(page.getByLabel('Email address')).toBeVisible(); }, true);
  const row = (subject: string) => page.locator('.row[data-row]', { hasText: subject }), open = async () => { await page.goto(base); await row(SUBJECT).locator('[data-main]').click(); await expect(page.locator('.mail-frame').first()).toBeAttached(); };
  await step('She connects a mailbox, and the list fills', page, async () => { await connectMailbox(page, PEOPLE.hanne, town.house.password); await expect(row(SUBJECT)).toBeVisible({ timeout: 40_000 }); }, true);
  await step('The window leads her to the page about her key', null, async () => { await one!.shows(/it is about your key: (\S+)/); });
  await step('She reads the mail', page, async () => { await open(); await expect(page.locator('.mail-frame').last().contentFrame().getByText('Could you ask the mill')).toBeVisible(); });
  await step('A project in Deft, then a task from the mail', page, async () => {
    await deft.goto(`${DEFT}/tasks`);
    await deft.getByTitle('Create project').click(); await deft.getByPlaceholder('e.g. Mobile App').fill('Website'); await deft.getByRole('dialog').getByRole('button', { name: 'Create project' }).click(); await deft.waitForURL(/project=/);
    await open(); await page.keyboard.press('t');
    await page.locator('#task-title').fill('Ask the mill for a cooler grey'); await page.getByRole('button', { name: 'Create task' }).click();
    await expect(page.getByRole('region', { name: 'What just happened' })).toContainText('The task is in Deft.');
  });
  await step('The task stands in Deft', deft, async () => { const link = await until(() => page.locator('.links a.chip').filter({ hasText: 'Ask the mill' }).first().getAttribute('href').catch(() => null), 'no link to the task'); expect(link).toContain(DEFT); await deft.goto(link!); await expect(deft.getByText('Ask the mill for a cooler grey').first()).toBeVisible(); });
  await step('She begins a reply, closes the tab, and has it again in a new one', page, async () => {
    await open(); await page.getByRole('button', { name: 'Reply', exact: true }).click(); await page.keyboard.type('Hi Bea, I ask them today.'); await expect(page.getByText(/^Saved \d/)).toBeVisible();
    const again = await context.newPage(); await again.goto(page.url()); await expect(again.locator('body')).toContainText('I ask them today.'); await again.close();
  });
  await step('She sends it, and it arrives', page, async () => {
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    const [went] = await until(() => (box.went.length ? box.went : null), 'the answer did not leave', 40_000);
    expect(went!.to).toEqual([bea.email]); expect(Buffer.from(went!.wire).toString('utf8')).toContain('I ask them today.');
  });
  await step('Typing q ends it, and after a new start she is still signed in', page, async () => {
    one!.type('q'); expect(await one!.ended).toBe(0);
    two = hers.start(mail); const now = (await two.shows(/Open Email here: (http:\/\/127\.0\.0\.1:\d+)/, 60_000))[1]!; expect(now).toBe(base);
    await page.goto(base); await expect(row(SUBJECT)).toBeVisible();
  });
  await step('A new mail comes in by itself', page, async () => { box.deliver({ from: bea, subject: 'One more thing', text: 'The mill says yes.' }); await expect(row('One more thing')).toBeVisible({ timeout: 60_000 }); });
} catch (error) { console.log(String((error as Error).stack ?? error).slice(0, 3000)); found.push({ step: 'the way goes to its end', ok: false }); }
finally {
  for (const [i, it] of [one, two].entries()) if (it) writeFileSync(join(OUT, `window-${i + 1}.txt`), (it as Started).said());
  if (two) { (two as Started).type('q'); await Promise.race([(two as Started).ended, sleep(20_000)]); }
  for (const it of [one, two]) (it as Started | null)?.process.kill();
  writeFileSync(join(OUT, 'found.json'), JSON.stringify(found, null, 1));
  await town.end();
}
const bad = found.filter((it) => !it.ok);
console.log(`${found.length - bad.length} of ${found.length} steps are as they should be`);
process.exit(bad.length ? 1 : 0);
