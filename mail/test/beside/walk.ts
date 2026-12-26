/**
 * The way of a team that puts Email beside its Deft, walked in a browser through the true pages of both: DEFT_FOLDER=<the compose files of Deft> node test/beside/walk.ts
 * It needs root, Docker, Dovecot, Postfix, ffmpeg, certutil and a free 80, 443, 465 and 993. Pictures, the film and what was found go to test-results/beside.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect as plain, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { Film } from './film.ts';
import { DEFT, EMAIL, MAIL, PEOPLE, sleep, Town, until } from './town.ts';

const OUT = join(MAIL, 'test-results/beside'), began = Date.now(), MINUTE = 60_000, AWAY = Number(process.env.AWAY ?? 6) * MINUTE, PASSWORD = 'a made-up password 7';
const expect = plain.configure({ timeout: 15_000 });
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const town = new Town(), film = new Film(OUT), found: { step: string; ok: boolean; seconds: number; why?: string }[] = [];
const seconds = (since = began) => Math.round((Date.now() - since) / 1000);

type Person = { name: string; context: BrowserContext; page: Page };
let here: Page;
const person = async (name: string): Promise<Person> => {
  const context = await town.browser.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' }), page = await context.newPage();
  context.setDefaultTimeout(15_000);
  // A container that starts gives this machine one more network, and the browser breaks off what it is loading just then.
  const go = page.goto.bind(page);
  page.goto = (to, how) => go(to, how).catch((error: unknown) => { if (!/ERR_NETWORK_CHANGED/.test(String(error))) throw error; return go(to, how); });
  page.on('pageerror', (error) => console.log(`     the page of ${name}: ${String(error).slice(0, 300)}`));
  page.on('response', (answer) => { if (answer.url().startsWith(`${EMAIL}/api`) && answer.status() >= 400) void answer.text().then((text) => console.log(`     ${name} got ${answer.status()} from ${new URL(answer.url()).pathname}: ${text.slice(0, 200)}`), () => {}); });
  return { name, context, page };
};
/** One thing that is done, with what must be true after it. What fails is written down, with a picture, and the way goes on. */
const step = async (name: string, page: Page | null, work: () => Promise<void>): Promise<boolean> => {
  const at = Date.now(), n = String(found.length + 1).padStart(2, '0');
  let why: string | undefined;
  film.step(name);
  if (page) { here = page; await film.show(page); }
  try { await work(); } catch (error) { why = String((error as Error).stack ?? error).replace(/\u001b\[\d+m/g, '').slice(0, 1500); }
  if (page) { await sleep(700); await here.screenshot({ path: join(OUT, `${n}-${why ? 'FAILED-' : ''}${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60)}.png`) }).catch(() => {}); }
  found.push({ step: name, ok: !why, seconds: seconds(at), ...(why ? { why } : {}) });
  console.log(`${why ? 'NOT SO' : 'ok    '} ${String(seconds()).padStart(5)} s  ${name}${why ? `\n${why}` : ''}`);
  return !why;
};

// ── What a person does ──────────────────────────────────────────
const row = (page: Page, subject: string): Locator => page.locator('.row[data-row]', { hasText: subject });
const toast = (page: Page) => page.getByRole('region', { name: 'What just happened' });
const chips = (page: Page) => page.locator('.links a.chip');
const openMail = async (page: Page, subject: string) => { await page.goto(EMAIL); await row(page, subject).locator('[data-main]').click(); await expect(page.locator('.mail-frame').first()).toBeAttached(); };
const signUp = async (page: Page, name: string, email: string, workspace: string) => {
  const under = new Set<string>(), begun = (one: { url(): string }) => { under.add(one.url()); }, over = (one: { url(): string }) => { under.delete(one.url()); };
  page.on('request', begun).on('requestfinished', over).on('requestfailed', over);
  await page.goto(`${DEFT}/signup`);
  // Deft opens this form when it has asked itself whether there is a workspace. Now and then that never ends right after its start, and whoever loads the page again has it.
  if (!await expect(page.locator('#signup-name')).toBeEnabled().then(() => true, () => false)) { console.log(`     The form of Deft stays closed, and the page still waits for: ${[...under].join(' ') || 'nothing'}. It is loaded once more.`); await page.reload(); }
  page.off('request', begun).off('requestfinished', over).off('requestfailed', over);
  await page.locator('#signup-name').fill(name); await page.locator('#signup-email').fill(email); await page.locator('#signup-password').fill(PASSWORD); await page.locator('#signup-workspace').fill(workspace);
  await page.locator('button[type=submit]').click();
  await page.waitForURL(/setup-ai|welcome|dashboard/);
};
const allow = async (page: Page) => { await page.getByRole('button', { name: 'Allow access' }).click(); await page.waitForURL((url) => url.origin === EMAIL); };
const signIn = async (page: Page) => { await page.getByRole('button', { name: 'Sign in with Deft' }).click(); await allow(page); };
const invite = async (page: Page, email: string): Promise<string> => {
  await page.goto(`${DEFT}/settings/members`);
  await page.getByRole('button', { name: 'Invite teammate' }).click();
  await page.getByPlaceholder('name@company.com').fill(email);
  await page.getByRole('button', { name: 'Generate' }).click();
  return until(async () => [await page.locator('body').innerText(), ...await page.locator('input').evaluateAll((all) => all.map((one) => (one as unknown as { value: string }).value))].map((text) => /https:\S+\/invite\S+/.exec(text)?.[0]).find(Boolean), 'Deft shows no link for the invitation');
};
const join_ = async (page: Page, link: string, name: string) => {
  await page.goto(link);
  await page.locator('#invite-name').fill(name); await page.locator('#invite-password').fill(PASSWORD);
  await page.locator('button[type=submit]').click();
  // Deft shows somebody new around first.
  await page.getByRole('button', { name: "Let's go" }).click();
  await page.getByRole('button', { name: /^Skip/ }).first().click();
  await page.waitForURL(/dashboard/);
};
const connectMailbox = async (page: Page, email: string) => {
  await page.getByLabel('Email address').fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
  for (const [name, port] of [['Incoming', 993], ['Outgoing', 465]] as const) { const door = page.getByRole('group', { name: new RegExp(name) }); await door.getByLabel('Server').fill('mail.example'); await door.getByLabel('Port').fill(String(port)); }
  await page.getByLabel('Password', { exact: true }).fill(town.house.password);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
};
/** Whether a page of Deft shows these words to a person, once it has come to rest. */
const shows = async (who: Person, address: string, words: string): Promise<boolean> => { const page = await who.context.newPage(); try { await page.goto(address); return await page.getByText(words).first().waitFor({ timeout: 8000 }).then(() => true, () => false); } finally { await page.close(); } };
const address = () => /https:\S+\/#\/door\/\S+/.exec(town.email('logs', '--no-log-prefix', 'email').split('\n').findLast((line) => line.includes('/#/door/')) ?? '')?.[0] ?? null;

const SUBJECT = 'Paper samples for the spring book', PROOF = 'Proof of the cover', bea = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' };
const withFile = Buffer.from(['Message-ID: <beside-file@made-up.example>', 'From: Oscar Lind <oscar@harbourprint.example>', `To: ${PEOPLE.hanne}`, `Subject: ${PROOF}`, `Date: ${new Date(Date.now() - 7_200_000).toUTCString()}`, 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="b"', '',
  '--b', 'Content-Type: text/plain', '', 'Here is the proof, with the prices. Shall we talk on Monday at 11:00?', '--b', 'Content-Type: text/csv; name="Prices.csv"', 'Content-Disposition: attachment; filename="Prices.csv"', 'Content-Transfer-Encoding: base64', '', Buffer.from('paper,price\ngrey,12\n').toString('base64'), '--b--', ''].join('\r\n'));

const links: Record<'task' | 'mine' | 'team' | 'file' | 'event', string> = { task: '', mine: '', team: '', file: '', event: '' };
try {
  await town.begin();
  const box = town.house.box(PEOPLE.hanne, { folders: ['Sent', 'Archive'], sent: true }), hers = town.house.box(PEOPLE.maya, { folders: ['Sent'] });
  for (let i = 0; i < 40; i++) box.deliver({ from: { name: 'Lantern Books', email: 'news@lanternbooks.example' }, subject: `Notes from the shop, number ${40 - i}`, text: `What came in this week, part ${40 - i}.`, at: Date.now() - (i + 1) * 86_400_000, unread: false });
  box.deliver({ raw: withFile, at: Date.now() - 7_200_000 });
  box.deliver({ from: bea, subject: SUBJECT, text: 'Hi Hanne,\n\nCould you ask the mill for a cooler grey? I need it by Friday.\n\nBea', messageId: 'beside-1@made-up.example', at: Date.now() - 3_600_000 });
  hers.deliver({ from: bea, subject: 'A word for Maya', text: 'Only for you.' });
  const hanne = await person('Hanne'), maya = await person('Maya'), jonas = await person('Jonas');

  // ── Deft, then Email beside it ────────────────────────────────
  /** Without these there is no way to walk. */
  const first = async (name: string, work: () => Promise<void>) => { if (!await step(name, null, work)) throw new Error(`the way ends here: ${name}`); };
  await first('Deft starts from its published image', () => town.startDeft());
  await first('Email starts beside it with one file and two addresses', async () => {
    town.email('up', '-d', ...(process.env.MORE_COMPOSE ? ['--no-build'] : ['--build']), '--wait');
    await until(() => town.email('logs', 'email').includes(`Deft answers at ${DEFT}.`), 'the log does not say that Deft answers');
    if (!address()) throw new Error('there is no address in the log');
  });
  if (!await step('Hanne signs up in Deft', hanne.page, async () => { await signUp(hanne.page, 'Hanne Vik', 'hanne@studio.example', 'Studio'); await hanne.page.getByText('Skip for now').click(); await hanne.page.waitForURL(/dashboard|welcome/); })) throw new Error('nobody is there to go on');
  await step('Without the address from the log not even the owner gets in', hanne.page, async () => { await hanne.page.goto(EMAIL); await signIn(hanne.page); await expect(hanne.page.getByRole('alert')).toContainText('This Email does not know yet which workspace it belongs to.'); });
  await step('She opens the address from the log', hanne.page, async () => { await hanne.page.goto(address()!); await expect(hanne.page.getByRole('heading', { name: 'Open Email for your workspace' })).toBeVisible(); expect(hanne.page.url()).toBe(`${EMAIL}/`); });
  await step('Deft asks her whether Email may act for her', hanne.page, async () => { await hanne.page.getByRole('button', { name: 'Sign in with Deft' }).click(); await expect(hanne.page.getByRole('button', { name: 'Allow access' })).toBeVisible(); await expect(hanne.page.getByText('Connect Deft to Email?')).toBeVisible(); });
  await step('She says yes, and Email asks for her mailbox', hanne.page, async () => { await allow(hanne.page); await expect(hanne.page.getByLabel('Email address')).toBeVisible(); });
  await step('She connects it, and the list fills', hanne.page, async () => { await connectMailbox(hanne.page, PEOPLE.hanne); await expect(row(hanne.page, SUBJECT)).toBeVisible({ timeout: 30_000 }); await expect(row(hanne.page, 'Notes from the shop').first()).toBeAttached(); });

  // ── Mail, and what becomes of it in Deft ──────────────────────
  await step('She answers a mail, and it arrives', hanne.page, async () => {
    await openMail(hanne.page, SUBJECT);
    await hanne.page.getByRole('button', { name: 'Reply', exact: true }).click();
    await hanne.page.keyboard.type('Hi Bea,\n\nI ask them today.\n\nHanne');
    await expect(hanne.page.getByText(/^Saved \d/)).toBeVisible();
    await hanne.page.getByRole('button', { name: 'Send', exact: true }).click();
    const [mail] = await until(() => (box.went.length ? box.went : null), 'the answer did not leave', 40_000);
    expect(mail!.to).toEqual([bea.email]);
    expect(Buffer.from(mail!.wire).toString('utf8')).toContain('I ask them today.');
    await until(() => box.mails().some((one) => one.place === 'sent' && Buffer.from(one.raw).includes('I ask them today.')), 'there is no copy in Sent');
  });
  await step('A new workspace has no project, and the card for a task says so', hanne.page, async () => { await openMail(hanne.page, SUBJECT); await hanne.page.keyboard.press('t'); await expect(hanne.page.getByRole('dialog').getByRole('alert')).toContainText('there is none in Deft yet. Make one there, then come back.'); });
  await step('She makes one in Deft, and the card has it when she comes back', hanne.page, async () => {
    const [deft] = await Promise.all([hanne.context.waitForEvent('page'), hanne.page.getByRole('link', { name: 'Open Deft' }).click()]);
    await film.show(deft);
    // The one beside the list of projects. An empty page of tasks has one of the same name.
    await deft.getByTitle('Create project').click();
    await deft.getByPlaceholder('e.g. Mobile App').fill('Website');
    await deft.getByRole('dialog').getByRole('button', { name: 'Create project' }).click();
    await deft.waitForURL(/project=/);
    await deft.close();
    await film.show(hanne.page);
    await hanne.page.evaluate("dispatchEvent(new Event('focus'))");
    await expect(hanne.page.getByRole('button', { name: 'Create task' })).toBeEnabled();
  });
  const made = async (kind: keyof typeof links, title: string) => { links[kind] = await until(async () => (await chips(hanne.page).filter({ hasText: title }).first().getAttribute('href').catch(() => null)), `no link to it (${kind})`); };
  await step('A task from the mail stands in Deft', hanne.page, async () => { await hanne.page.locator('#task-title').fill('Ask the mill for a cooler grey'); await hanne.page.getByRole('button', { name: 'Create task' }).click(); await expect(toast(hanne.page)).toContainText('The task is in Deft.'); await made('task', 'Ask the mill'); });
  await step('A page for herself, and one for the team', hanne.page, async () => {
    for (const [kind, who, words] of [['mine', 'me', 'Only for my own eyes.'], ['team', 'team', 'The mill mixes it by Friday.']] as const) {
      await openMail(hanne.page, SUBJECT);
      await hanne.page.keyboard.press('Shift+S');
      const card = hanne.page.getByRole('dialog', { name: 'Save to Knowledge' });
      await card.getByLabel('Title').fill(kind === 'mine' ? 'My own notes on grey' : 'Grey for the team');
      await card.getByLabel('Who reads it').selectOption(who);
      await card.getByLabel('What to keep').fill(words);
      await card.getByRole('button', { name: /^Save/ }).click();
      await made(kind, kind === 'mine' ? 'My own notes' : 'Grey for the team');
    }
  });
  await step('A file goes to her drive, after a second yes in Deft', hanne.page, async () => {
    await openMail(hanne.page, PROOF);
    await hanne.page.getByRole('button', { name: /Prices/ }).first().click();
    const card = hanne.page.getByRole('dialog');
    await card.getByRole('button', { name: 'Save to Drive' }).click();
    await card.getByRole('button', { name: 'Allow in Deft' }).click();
    await allow(hanne.page);
    await card.getByRole('button', { name: 'Save to Drive' }).click();
    await expect(toast(hanne.page)).toContainText('Prices.csv is in your drive.', { timeout: 30_000 });
    await openMail(hanne.page, PROOF);
    await made('file', 'Prices.csv');
  });
  await step('An event goes to her calendar', hanne.page, async () => {
    await openMail(hanne.page, PROOF);
    await hanne.page.getByRole('button', { name: 'More', exact: true }).last().click();
    await hanne.page.getByRole('menuitem', { name: 'Make an event' }).click();
    const card = hanne.page.getByRole('dialog');
    await card.getByRole('button', { name: 'Allow in Deft' }).click();
    await allow(hanne.page);
    await card.getByRole('button', { name: /^Save/ }).click();
    await expect(toast(hanne.page)).toContainText('The event is in your calendar.');
    await made('event', PROOF);
  });

  // ── The others ────────────────────────────────────────────────
  await step('Maya is invited in Deft and signs in to Email as well', maya.page, async () => {
    const link = await invite(hanne.page, 'maya@studio.example');
    await join_(maya.page, link, 'Maya Lindqvist');
    await maya.page.goto(EMAIL);
    await signIn(maya.page);
    await connectMailbox(maya.page, PEOPLE.maya);
    await expect(row(maya.page, 'A word for Maya')).toBeVisible({ timeout: 30_000 });
    await expect(row(maya.page, SUBJECT)).toHaveCount(0);
  });
  await step('Jonas says no in Deft, and is told what he can do', jonas.page, async () => {
    const link = await invite(hanne.page, 'jonas@studio.example');
    await join_(jonas.page, link, 'Jonas Weber');
    await jonas.page.goto(EMAIL);
    await jonas.page.getByRole('button', { name: 'Sign in with Deft' }).click();
    await jonas.page.getByRole('button', { name: 'Cancel' }).click();
    await jonas.page.waitForURL((url) => url.origin === EMAIL);
    await expect(jonas.page.getByRole('alert')).toHaveText('Deft did not sign you in. Try again, or ask an admin of your workspace.');
  });
  const sees = async (what: string, who: Person, to: string, words: string, is: boolean) => { if (await shows(who, to, words) !== is) throw new Error(`${who.name} ${is ? 'does not see' : 'sees'} ${what} in Deft (${to})`); };
  await step('In Deft the right people see each of them', maya.page, async () => {
    await maya.page.goto(links.task);
    await expect(maya.page.getByText('Ask the mill for a cooler grey').first()).toBeVisible();
    await sleep(1500);
    // The rest is looked at in other tabs.
    await film.rest(async () => {
      for (const who of [hanne, maya]) await sees('the task', who, links.task, 'Ask the mill for a cooler grey', true);
      await sees('the page of the team', maya, links.team, 'The mill mixes it by Friday.', true);
      await sees('her own page', hanne, links.mine, 'Only for my own eyes.', true);
      await sees('the page of somebody else', maya, links.mine, 'Only for my own eyes.', false);
      await sees('her file', hanne, links.file, 'Prices.csv', true);
      await sees('the file of somebody else', maya, links.file, 'Prices.csv', false);
      await sees('her event', hanne, links.event, PROOF, true);
      await sees('the event of somebody else', maya, links.event, PROOF, false);
    });
  });
  await step('The way back from the task leads to the mail, for her alone', hanne.page, async () => {
    await hanne.page.goto(links.task);
    const back = await until(async () => /https:\/\/email\.team\.example\/t\/\S+/.exec(await hanne.page.locator('body').innerText())?.[0], 'the task has no way back to the mail');
    await hanne.page.goto(back);
    await expect(hanne.page.locator('.thread')).toContainText(SUBJECT);
    await maya.page.goto(back);
    here = maya.page;
    await expect(toast(maya.page)).toContainText('The mail in that address is not here.');
    await expect(maya.page.locator('body')).not.toContainText(SUBJECT);
  });

  await step('Maya is taken out in Deft, and her Email closes within five minutes', maya.page, async () => {
    await maya.page.goto(EMAIL);
    await expect(row(maya.page, 'A word for Maya')).toBeVisible();
    await hanne.page.goto(`${DEFT}/settings/members`);
    await hanne.page.getByRole('button', { name: /Maya Lindqvist/ }).click();
    await hanne.page.getByRole('button', { name: 'Remove', exact: true }).last().click();
    await hanne.page.getByTestId('remove-question').getByRole('button', { name: 'Confirm remove' }).click();
    const at = Date.now();
    const over = maya.page.getByRole('heading', { name: 'You cannot use Email here any more' });
    await film.rest(() => expect(over).toBeVisible({ timeout: 5 * MINUTE + 10_000 }));
    console.log(`       it took ${seconds(at)} seconds`);
    await expect(row(maya.page, 'A word for Maya')).toHaveCount(0);
  });

  // ── Stops, starts and a new image ─────────────────────────────
  // Chrome breaks off what it is loading when Docker makes or removes a network at that moment.
  const goesOn = async (page = hanne.page) => {
    await page.goto(EMAIL).catch((error: Error) => { if (!error.message.includes('ERR_NETWORK_CHANGED')) throw error; return page.goto(EMAIL); });
    await expect(row(page, SUBJECT)).toBeVisible({ timeout: 30_000 });
  };
  const arrives = async (subject: string, page = hanne.page) => { box.deliver({ from: bea, subject, text: 'Just to see.' }); await expect(row(page, subject)).toBeVisible({ timeout: 90_000 }); };
  await step('Both are stopped and started again, and she goes on where she was', hanne.page, async () => {
    await hanne.page.goto('about:blank');
    const at = Date.now();
    town.email('stop');
    console.log(`       Email stopped in ${seconds(at)} seconds`);
    town.deft('stop', '--timeout', '20');
    town.deft('start');
    town.email('start');
    await town.ready();
    await town.answers();
    await goesOn();
    await arrives('After the night');
  });
  await step('Email is stopped while a mail is just leaving: it goes, once, and she sees that it went', hanne.page, async () => {
    const before = box.went.length;
    await openMail(hanne.page, 'After the night');
    await hanne.page.getByRole('button', { name: 'Reply', exact: true }).click();
    await hanne.page.keyboard.type('This one is on its way.');
    await expect(hanne.page.getByText(/^Saved \d/)).toBeVisible();
    town.slow = 350;
    await hanne.page.getByRole('button', { name: 'Send', exact: true }).click();
    // The page says when it is truly leaving. Before that it could still be taken back.
    await expect(hanne.page.locator('.delivery .ring')).toBeVisible({ timeout: 40_000 });
    if (box.went.length > before) throw new Error('it had left before the stop, so this shows nothing');
    const at = Date.now();
    await town.beside('stop');
    console.log(`       Email stopped in ${seconds(at)} seconds`);
    town.slow = 0;
    town.email('start');
    await town.answers();
    if (box.went.length !== before + 1) throw new Error('the stop did not wait for the mail');
    await hanne.page.goto('about:blank');
    await openMail(hanne.page, 'After the night');
    await expect(hanne.page.locator('.mail-frame').last().contentFrame().getByText('This one is on its way.')).toBeVisible();
    // Nothing stands under it that waits, went wrong or is not known.
    await expect(hanne.page.locator('.delivery')).toHaveCount(0);
    await expect(hanne.page.locator('.notice.failed')).toHaveCount(0);
    await film.rest(() => sleep(20_000));
    expect(box.went.slice(before).map((one) => one.to)).toEqual([[bea.email]]);
  });
  await step(`Deft alone is away for ${AWAY / MINUTE} minutes: her mail can be read, and what she sends waits`, hanne.page, async () => {
    town.deft('stop', 'deft');
    await openMail(hanne.page, SUBJECT);
    await hanne.page.getByRole('button', { name: 'Reply', exact: true }).click();
    await hanne.page.keyboard.type('One more thing: it is number 14.');
    await sleep(4000);
    await hanne.page.screenshot({ path: join(OUT, 'deft-away-writing.png') });
    const before = box.went.length;
    await hanne.page.getByRole('button', { name: 'Send', exact: true }).click();
    await film.rest(() => sleep(AWAY));
    await hanne.page.screenshot({ path: join(OUT, 'deft-away-waiting.png') });
    expect(box.went.length).toBe(before);
    await expect(row(hanne.page, SUBJECT)).toBeVisible();
    town.deft('start', 'deft');
    await town.ready();
    await until(() => box.went.length > before, 'the mail did not leave when Deft was back', 3 * MINUTE);
    expect(Buffer.from(box.went.at(-1)!.wire).toString('utf8')).toContain('it is number 14');
    await arrives('Deft is back');
  });
  await step('The image is built anew over the same volumes', hanne.page, async () => {
    if (!process.env.MORE_COMPOSE) town.email('build', '--no-cache');
    town.email('up', '-d', '--force-recreate', '--no-build', '--wait');
    await goesOn();
    await arrives('From the new image');
  });

  // ── A new machine ─────────────────────────────────────────────
  await step('A backup comes back into empty volumes, with the copy of the key', hanne.page, async () => {
    await openMail(hanne.page, 'Deft is back');
    await hanne.page.getByPlaceholder('A note only you can see').fill('This note is only in the backup.');
    await hanne.page.keyboard.press('Enter');
    await expect(hanne.page.locator('.rail')).toContainText('This note is only in the backup.');
    const key = town.email('exec', '-T', 'email', 'cat', '/key/master.key').split('\n').find((line) => /^[A-Za-z0-9+/]{43}=$/.test(line))!, list = () => town.email('exec', '-T', 'email', 'ls', '/backups').split('\n').filter((name) => name.endsWith('.backup')), had = list().at(-1);
    await film.rest(() => until(() => list().at(-1) !== had, 'no new backup within six minutes', 6 * MINUTE));
    await hanne.page.goto('about:blank');
    // The backups lie on another disk. Here they are carried over to a new volume.
    const all = join(town.dir, 'backups');
    town.email('cp', 'email:/backups', all);
    town.email('down', '-v');
    execFileSync('chown', ['-R', '10001:10001', all]);
    town.settings.DEFT_EMAIL_BACKUPS = all;
    town.give(`${key}\n`, 'run', '--rm', '-T', 'email', 'sh', '-c', 'umask 077; cat > /key/new && test -s /key/new && mv /key/new /key/master.key');
    const said = town.email('run', '--rm', '-T', 'email', 'node', 'dist/server/store/restore.js');
    if (!/Restored from \/backups\/email-/.test(said)) throw new Error(`the restore says: ${said}`);
    town.email('up', '-d', '--no-build', '--wait');
    if (address()) throw new Error('the server asks for its workspace again');
    await hanne.page.goto(EMAIL);
    await signIn(hanne.page);
    await expect(row(hanne.page, 'Deft is back')).toBeVisible({ timeout: 60_000 });
    await row(hanne.page, 'Deft is back').locator('[data-main]').click();
    await expect(hanne.page.locator('.rail')).toContainText('This note is only in the backup.');
  });

  // ── The other way: no proxy yet, and Deft asked over Docker ───
  await step('Without a proxy: Email brings one, and asks Deft over the network of Docker', hanne.page, async () => {
    town.proxy(false);
    Object.assign(town.settings, { COMPOSE_PROFILES: 'caddy', COMPOSE_FILE: ['compose.yml', 'compose.same-machine.yml', 'test/beside/compose.test.yml', 'test/beside/compose.own-certificate.yml'].join(':') });
    town.email('up', '-d', '--no-build', '--wait');
    await until(() => town.email('logs', 'email').split('Email is ready').at(-1)!.includes(`Deft answers at ${DEFT}.`), 'the log does not say that Deft answers');
    // The pages of Deft need the proxy that is away now, and nothing here needs them. The certificate is one that no browser knows.
    const context = await town.browser.newContext({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block', ignoreHTTPSErrors: true, storageState: await hanne.context.storageState() }), page = here = await context.newPage();
    await film.show(page);
    await goesOn(page);
    await arrives('Without a proxy of our own', page);
  });
} catch (error) {
  found.push({ step: 'The whole way', ok: false, seconds: seconds(), why: String((error as Error).stack ?? error).slice(0, 2000) });
  console.error(error);
} finally {
  for (const [name, log] of [['email', () => town.email('logs', '--no-color')], ['deft', () => town.deft('logs', '--no-color', '--tail', '400', 'deft')]] as const) try { writeFileSync(join(OUT, `${name}.log`), log().replace(/(#\/door\/)\S+/g, '$1…')); } catch { /* it did not get that far */ }
  try { await film.save(join(OUT, 'the-way.webm')); } catch (error) { console.error(`there is no film: ${String(error).slice(0, 1500)}`); }
  await town.end();
  const failed = found.filter((one) => !one.ok);
  writeFileSync(join(OUT, 'found.json'), `${JSON.stringify(found, null, 2)}\n`);
  console.log(`${found.length - failed.length} steps are so, ${failed.length} are not, after ${seconds()} seconds.`);
  process.exit(failed.length ? 1 : 0);
}
