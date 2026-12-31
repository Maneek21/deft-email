/**
 * Only on a check branch: a team's server is brought to a new version as the guide says it, word for word, with data in it and somebody at work, and back again. DEFT_FOLDER=<Deft's compose files> EMAIL_FOLDER=<mail in Email's clone> node test/beside/update.ts
 * The clone comes from a copy of the project on this machine, where the new version has its tag already.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect as plain, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { connectMailbox, signUp } from './people.ts';
import { EMAIL, MAIL, PEOPLE, sleep, Town, until } from './town.ts';

const HERE = process.env.EMAIL_FOLDER!, SAME = process.env.SAME_FORM === '1', NOW = (JSON.parse(readFileSync(join(MAIL, 'package.json'), 'utf8')) as { version: string }).version;
const OUT = join(MAIL, 'test-results/update'), began = Date.now(), expect = plain.configure({ timeout: 15_000 });
rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT, { recursive: true });
const town = new Town(), found: { step: string; ok: boolean; why?: string }[] = [], seconds = () => String(Math.round((Date.now() - began) / 1000)).padStart(5);
let page: Page, context: BrowserContext;
const step = async (name: string, work: () => Promise<void>, end = false): Promise<void> => {
  let why: string | undefined;
  try { await work(); } catch (error) { why = String((error as Error).stack ?? error).replace(/\u001b\[\d+m/g, '').slice(0, 1800); }
  if (page) { await sleep(500); await page.screenshot({ path: join(OUT, `${String(found.length + 1).padStart(2, '0')}-${why ? 'FAILED-' : ''}${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}.png`) }).catch(() => {}); }
  found.push({ step: name, ok: !why, ...(why ? { why } : {}) });
  console.log(`${why ? 'NOT SO' : 'ok    '} ${seconds()} s  ${name}${why ? `\n${why}` : ''}`);
  if (why && end) throw new Error(`the way ends here: ${name}`);
};

// ── The guide ───────────────────────────────────────────────────
const guide = [...readFileSync(join(MAIL, 'README.md'), 'utf8').matchAll(/^( *)```sh\n([\s\S]*?)^ *```/gm)].map(([, , text]) => text!.split('\n').map((line) => line.trim()).join('\n').trim());
const says = (words: string) => { const all = guide.filter((one) => one.includes(words)); if (all.length !== 1) throw new Error(`the guide has ${all.length} commands with: ${words}`); return all[0]!; };
const KEEP = says('No new backup was put aside'), TAKE = says('git fetch origin tag mail-v'), BACK = says('git checkout mail-v0.0.0'), BRING = says('/backups/before-2026-01-31-100000/');
const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(DEFT|COMPOSE)_/.test(name)));
/** Types it into the shell of the server, in the folder where the guide says. */
const types = (command: string) => { console.log(command.split('\n').map((line) => `         $ ${line.slice(0, 150)}`).join('\n')); const { status, stdout, stderr } = spawnSync('bash', ['-c', command], { cwd: HERE, env: clean, encoding: 'utf8', maxBuffer: 50_000_000 }), said = `${stdout}${stderr}`; writeFileSync(join(OUT, 'shell.log'), `$ ${command}\n${said}\n\n`, { flag: 'a' }); return { status, said }; };
const does = (command: string) => { const { status, said } = types(command); if (status !== 0) throw new Error(`it ended with ${status}:\n${said.slice(-2500)}`); return said; };
/** The same while she goes on at her page. */
const beside = (command: string) => new Promise<{ status: number | null; said: string }>((done) => { const it = spawn('bash', ['-c', command], { cwd: HERE, env: clean }); let said = ''; for (const pipe of [it.stdout, it.stderr]) pipe.on('data', (part) => { said += String(part); }); it.once('close', (status) => { writeFileSync(join(OUT, 'shell.log'), `$ ${command}\n${said}\n\n`, { flag: 'a' }); done({ status, said }); }); });
const dotenv = () => writeFileSync(join(HERE, '.env'), Object.entries({ ...town.settings, TEST_CA: join(town.dir, 'ca.crt') }).map(([name, value]) => `${name}=${value}\n`).join(''));

// ── What she does ───────────────────────────────────────────────
const row = (subject: string): Locator => page.locator('.row[data-row]', { hasText: subject }), editor = () => page.locator('[data-editor]').last(), saved = () => expect(page.getByText(/^Saved \d/).first()).toBeVisible();
const home = async () => { await page.goto('about:blank'); await page.goto(EMAIL).catch((error: Error) => { if (!error.message.includes('ERR_NETWORK_CHANGED')) throw error; return page.goto(EMAIL); }); await expect(row(PROOF)).toBeVisible({ timeout: 60_000 }); };
const openMail = async (subject: string) => { await home(); await row(subject).locator('[data-main]').click(); await expect(page.locator('.mail-frame').first()).toBeAttached(); };
const signIn = async () => { await page.getByRole('button', { name: 'Sign in with Deft' }).click(); await page.getByRole('button', { name: 'Allow access' }).click(); await page.waitForURL((url) => url.origin === EMAIL); };
const address = () => /https:\S+\/#\/door\/\S+/.exec(town.email('logs', '--no-log-prefix', 'email').split('\n').findLast((line) => line.includes('/#/door/')) ?? '')?.[0] ?? null;
const SUBJECT = 'Paper samples for the spring book', PROOF = 'Proof of the cover', NOTE = 'Ask for the number of the order first.', TYPED = 'Hi Bea, the grey is too warm, and', AWAY = ' this I typed while Email was away.', bea = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' };
/** The answer that she began: after a load the thread shows a button for it, and the editor comes when she presses it. */
const goOn = async () => { const button = page.getByRole('button', { name: /^Go on/ }).first(); await expect(button.or(editor()).first()).toBeVisible({ timeout: 20_000 }); if (await button.isVisible()) await button.click(); await expect(editor()).toBeVisible(); };
/** What she wrote and what she did, looked at in the pages. `more`: what was typed while Email was away has to be there too. */
const looks = async (more: boolean) => {
  await openMail(SUBJECT); await goOn();
  await expect(editor()).toContainText(TYPED);
  if (more) await expect(editor()).toContainText(AWAY.trim());
  await openMail(PROOF);
  await expect(page.locator('.rail')).toContainText(NOTE);
  await home();
  await page.keyboard.press('g'); await page.keyboard.press('d');
  await expect(row('Prices for Bea')).toBeVisible();
  await row('Prices for Bea').locator('[data-main]').click();
  await expect(page.getByRole('textbox', { name: 'Subject' })).toHaveValue('Prices for Bea');
  await expect(editor()).toContainText('Here are the prices of the mill.');
  await expect(page.getByText('Prices.csv').first()).toBeVisible();
};
const running = () => town.email('exec', '-T', 'email', 'node', '-p', 'JSON.parse(require("fs").readFileSync("package.json","utf8")).version').trim().split('\n').at(-1);

try {
  await town.begin();
  const box = town.house.box(PEOPLE.hanne, { folders: ['Sent', 'Archive'], sent: true });
  town.house.box(PEOPLE.maya, { folders: ['Sent'] });
  box.deliver({ from: { name: 'Oscar Lind', email: 'oscar@harbourprint.example' }, subject: PROOF, text: 'Here is the proof.', at: Date.now() - 7_200_000 });
  box.deliver({ from: bea, subject: SUBJECT, text: 'Hi Hanne,\n\nCould you ask the mill for a cooler grey?\n\nBea', messageId: 'update-1@made-up.example', at: Date.now() - 3_600_000 });
  const arrives = async (subject: string) => { box.deliver({ from: bea, subject, text: 'Just to see.' }); await expect(row(subject)).toBeVisible({ timeout: 90_000 }); };
  let was = '', kept = '';

  await step('A whole Deft 174 starts', () => town.startDeft(), true);
  await step('Email starts beside it in the version from before', async () => {
    dotenv();
    was = does('git describe --tags').trim();
    does('docker compose up -d --wait');
    await town.answers();
    // As the guide says it to somebody who changed something in .env. After it Docker Compose can take the version from before for the new one.
    does('echo "# changed" >> .env && docker compose up -d --wait');
    await town.answers();
    console.log(`         git describe says ${was}, and ${running()} runs`);
  }, true);
  context = await town.browser.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' }); page = await context.newPage(); context.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => console.log(`         the page: ${String(error).slice(0, 300)}`));
  await step('Hanne signs up in Deft, signs in to Email and connects her mailbox', async () => {
    await signUp(page, 'Hanne Vik', 'hanne@studio.example', 'Studio'); await page.getByText('Skip for now').click(); await page.waitForURL(/dashboard|welcome/);
    await page.goto(await until(address, 'there is no address in the log'));
    await signIn();
    await connectMailbox(page, PEOPLE.hanne, town.house.password);
    await expect(row(SUBJECT)).toBeVisible({ timeout: 30_000 });
  }, true);
  await step('She writes a note, and a new mail with a file that she does not send yet', async () => {
    await openMail(PROOF);
    await page.getByPlaceholder('A note only you can see').fill(NOTE); await page.keyboard.press('Enter');
    await expect(page.locator('.rail')).toContainText(NOTE);
    await home();
    await page.keyboard.press('c');
    await page.getByRole('combobox', { name: 'To' }).fill(bea.email); await page.keyboard.press('Enter');
    await page.getByRole('textbox', { name: 'Subject' }).fill('Prices for Bea');
    await editor().click(); await page.keyboard.type('Here are the prices of the mill.');
    await page.getByLabel('Files to attach').setInputFiles([{ name: 'Prices.csv', mimeType: 'text/csv', buffer: Buffer.from('paper,price\ngrey,12\n') }]);
    await expect(page.getByText('Prices.csv').first()).toBeVisible(); await sleep(2500); await saved();
  }, true);
  await step('She begins an answer', async () => { await openMail(SUBJECT); await page.getByRole('button', { name: 'Reply', exact: true }).click(); await page.keyboard.type(TYPED); await sleep(1500); await saved(); }, true);

  await step('Step 2 of the guide: a backup from right before is put aside', async () => { const said = does(KEEP); kept = /\/backups\/before-\S+\.backup/.exec(said)?.[0] ?? ''; if (!kept) throw new Error(`it says: ${said.slice(-800)}`); console.log(`         it says ${kept}`); await town.answers(); }, true);
  await step(`Step 3 of the guide: ${NOW} is taken, while she types`, async () => {
    // Her page stays open all the time. The proxy is away while the old one goes and the new one comes, so she types on without a line.
    await editor().click(); await page.keyboard.press('Control+End');
    town.proxy(false);
    await page.keyboard.type(AWAY, { delay: 30 });
    const { status, said } = await beside(TAKE);
    if (status !== 0) throw new Error(`it ended with ${status}:\n${said.slice(-2500)}`);
    await town.answers();
    town.proxy(true);
    if (running() !== NOW) throw new Error(`${running()} runs`);
    console.log(`         ${running()} runs`);
  }, true);
  await step('Her open page goes on: what she typed meanwhile is saved', async () => { await expect(editor()).toContainText(`${TYPED}${AWAY}`); await expect(page.getByText(/^Saved \d/).first()).toBeVisible({ timeout: 90_000 }); });
  await step('Loaded anew she is still signed in, and everything is there', () => looks(true));
  await step('New mail comes in', async () => { await home(); await arrives('After the update'); });
  await step('She sends the answer that she began before: it goes once, with all its words', async () => {
    await openMail(SUBJECT); await goOn();
    const before = box.went.length;
    await expect(editor()).toContainText(AWAY.trim());
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await until(() => box.went.length > before, 'it did not leave', 60_000); await sleep(5000);
    if (box.went.length !== before + 1) throw new Error(`it went ${box.went.length - before} times`);
    const words = Buffer.from(box.went.at(-1)!.wire).toString('utf8').replace(/=\r?\n/g, '').replace(/\s+/g, ' ');
    if (!words.includes('typed while Email was away')) throw new Error(`it says: ${words.slice(-900)}`);
  });

  if (SAME) await step(`Back to ${was}: it opens the data at once`, async () => { does(BACK.replace('mail-v0.0.0', was)); await town.answers(); await home(); await expect(row('After the update')).toBeVisible({ timeout: 60_000 }); await openMail(PROOF); await expect(page.locator('.rail')).toContainText(NOTE); });
  else {
    await step(`Back to ${was}, as the guide says it: it does not start, and says why`, async () => {
      const { status } = types(BACK.replace('mail-v0.0.0', was));
      if (status === 0) throw new Error('it started');
      const log = types('docker compose logs email').said;
      if (!log.includes('was written by a newer version of this server')) throw new Error(`the log says: ${log.slice(-1200)}`);
    });
    await step('The backup from step 2 is brought back, as the guide says it', async () => { const said = does(BRING.replace(/\/backups\/before-2026\S+\.backup/, kept)); if (!said.includes(`Restored from ${kept}`)) throw new Error(`it says: ${said.slice(-1200)}`); await town.answers(); }, true);
    await step('She signs in again, and everything is as it was in the backup', async () => { await page.goto('about:blank'); await page.goto(EMAIL); await signIn(); await expect(row(PROOF)).toBeVisible({ timeout: 90_000 }); await looks(false); });
    await step('New mail comes in with the old version', async () => { await home(); await arrives('With the old one again'); });
  }
  await step(`Once more to ${NOW}, as the guide says it`, async () => { kept = /\/backups\/before-\S+\.backup/.exec(does(KEEP))?.[0] ?? ''; does(TAKE); await town.answers(); if (running() !== NOW) throw new Error(`${running()} runs`); if (!kept) throw new Error('no backup was put aside'); });
  await step('And everything is there', async () => { if (SAME) { await openMail(PROOF); await expect(page.locator('.rail')).toContainText(NOTE); await home(); await arrives('At the end'); } else { await looks(false); await home(); await arrives('At the end'); } });
} catch (error) { console.error(error); if (!found.some((one) => !one.ok)) found.push({ step: 'The whole way', ok: false, why: String(error) }); } finally {
  try { writeFileSync(join(OUT, 'email.log'), town.email('logs', '--no-color').replace(/(#\/door\/)\S+/g, '$1…')); } catch { /* it did not get that far */ }
  writeFileSync(join(OUT, 'found.json'), JSON.stringify(found, null, 2));
  await town.end();
  const failed = found.filter((one) => !one.ok);
  console.log(`\n${found.length - failed.length} of ${found.length} steps are so.`);
  process.exit(failed.length ? 1 : 0);
}
