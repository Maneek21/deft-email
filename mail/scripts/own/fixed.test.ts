/** The letter u with the real start command and a stand-in for GitHub: which version it takes, what it says when there is none to take, and the way back by hand as README.md has it. Nothing here needs the internet. */
import { existsSync, readdirSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { Page } from '../../test/help/server.ts';
import { install, later, NOW, numbered, putTogether, root, signIn, until, type Computer } from '../test/computer.ts';
import { desk, OPEN } from '../test/desk.ts';
import { packed, standIn } from '../test/github.ts';
import { readSettings } from './settings.ts';

const at = desk(), NEXT = later(1), FORM = later(2);
/** Two versions of tomorrow: one like this one, and one that gives the data another form. */
let next: string, form: string, github: Awaited<ReturnType<typeof standIn>>;
const folders: Record<string, Buffer> = {};
beforeAll(async () => {
  github = await standIn();
  next = await putTogether(at.outside, { name: 'the next', change: numbered(NEXT) });
  form = await putTogether(at.outside, { name: 'another form', change: (put) => { numbered(FORM)(put); put('server/store/workspace.ts', /`\];\s*$/, "`, 'CREATE TABLE from_tomorrow (id TEXT) STRICT'];\n"); } });
  for (const [number, program] of [[NEXT, next], [FORM, form], [NOW, root]] as const) folders[number] = packed(at.outside.path, program, `mail-v${number}`);
}, 120_000);
afterAll(() => github.close());
beforeEach(() => { github.tags = {}; github.asked = []; github.instead = null; });

/** Nobody can put a version together without the internet, so it lies there already. */
const reaches = (it: Computer) => { Object.assign(it.env, github.env, { NODE_OPTIONS: `${it.env.NODE_OPTIONS}${github.env.NODE_OPTIONS}`, npm_config_registry: 'http://127.0.0.1:1/' }); return it; };
const versionAt = async (base: string) => (await (await signIn(base, 'u_hanne')).ask('server')).body.version as string;
const write = async (page: Page, mailbox: string, subject = 'Not finished yet') => { expect((await page.ask('newDraft', { in: { key: crypto.randomUUID(), mode: 'new', mailbox, to: [{ name: '', email: 'bea@lanternbooks.example' }], subject, html: '<p>Dear Bea,</p>' } })).status).toBe(200); };
const drafts = async (page: Page) => ((await page.ask('drafts')).body.drafts as { subject: string; html: string }[]).map((one) => `${one.subject}: ${one.html}`).sort();
const DRAFT = 'Not finished yet: <p>Dear Bea,</p>', LIST = 'api.github.com/repos/Maneek21/deft-email/git/matching-refs/tags/mail-v', FOLDER = 'codeload.github.com/Maneek21/deft-email/tar.gz/refs/tags/mail-v';
/** This version, started and in use, with a draft in it. */
const inUse = async (...programs: string[]) => {
  const it = reaches(await at.computer()), one = at.start(it), base = (await one.shows(OPEN))[1]!, { page, mailbox } = await at.connect(base);
  await write(page, mailbox);
  // Only now: a good start tidies away what is not in use.
  for (const program of programs) install(it, program);
  return { it, one, page, mailbox, base };
};
/** The program is taken away and the data stays: `x`, then 2. */
const programAway = async (it: Computer) => { const one = at.start(it, 'remove', '--keep-data'); await one.talk(['Type yes to go on', 'yes']); await one.shows('Your data is still here'); await one.read(); expect([existsSync(it.places.versions), existsSync(it.places.data)]).toEqual([false, true]); };

describe('to a newer version and back', () => {
  test('the draft and the sign-in are still there after the update, u finds nothing newer then, and the old folder brings the version before back, with everything', async () => {
    const { it, one, page, mailbox, base } = await inUse(next);
    expect(one.said()).toContain(`This is version ${NOW}.`);
    github.tags = { [`mail-v${NOW}`]: folders[NOW]!, [`mail-v${NEXT}`]: folders[NEXT]!, 'v1.9.0-preview.35': null };
    one.mark();
    one.type('u');
    await one.shows(`Fetching version ${NEXT}.`);
    await one.shows('The new version is in use.');
    await one.shows(`Open Email here: ${base} This is version ${NEXT}.`);
    expect(github.asked).toEqual([LIST, `${FOLDER}${NEXT}`]);
    // The same session, without a new sign-in.
    expect([(await page.ask('me')).status, await drafts(page), await versionAt(base)]).toEqual([200, [DRAFT], NEXT]);
    expect(readdirSync(it.places.before).filter((name) => name.startsWith('version-'))).toHaveLength(1);
    one.mark();
    one.type('u');
    await one.shows(`You have the newest version. It is ${NEXT}.`);
    expect([github.asked.length, github.asked.at(-1)]).toEqual([3, LIST]);
    await write(page, mailbox, 'Written later');
    await at.quit(one);

    // Back by hand. The old folder alone goes on with the newer version, so the program is taken away first.
    const still = at.start(it);
    await still.shows(`This is version ${NEXT}.`);
    await at.quit(still);
    await programAway(it);
    install(it, at.made);
    const back = at.start(it);
    await back.shows(`This is version ${NOW}.`);
    expect([(await page.ask('me')).status, await drafts(page), await versionAt(base)]).toEqual([200, [DRAFT, 'Written later: <p>Dear Bea,</p>'], NOW]);
  }, 180_000);
  test('the newer one gave the data another form: the older one says that it cannot read it and leaves it alone, and a backup from before the update brings it back. So does the copy that Email makes by itself', async () => {
    const { it, one, page, mailbox, base } = await inUse(form);
    await one.talk([/^/, 'b'], [/The newest: \d.*type its folder/, '']);
    const folder = join(it.places.backups, readdirSync(it.places.backups)[0]!), before = join(folder, readdirSync(folder).filter((name) => name.endsWith('.backup')).sort().at(-1)!);
    github.tags = { [`mail-v${FORM}`]: folders[FORM]! };
    one.type('u');
    await one.shows(`This is version ${FORM}.`);
    expect([(await page.ask('me')).status, await drafts(page)]).toEqual([200, [DRAFT]]);
    await write(page, mailbox, 'Written later');
    await at.quit(one);
    await programAway(it);
    install(it, at.made);
    const back = at.start(it);
    await back.shows('Your mail was last opened by a newer version of Email. Type u to fetch the newest version. Your data stays as it is.');
    await back.talk([/^/, 'r'], ['type its folder', before], ['Bring it back?', 'yes']);
    await back.shows('Your mail is back as it was on');
    await back.shows(`This is version ${NOW}.`);
    await signIn(base, 'u_maya', page);
    expect([await drafts(page), await versionAt(base)]).toEqual([[DRAFT], NOW]);
    // The one it made by itself lies in `before`, in a folder with the time of the update, and in that one with the name of the Deft.
    await write(page, (await page.ask('me')).body.mailboxes?.[0]?.id ?? mailbox, 'Written with the older one');
    const copies = join(it.places.before, readdirSync(it.places.before).find((name) => name.startsWith('version-'))!), copy = join(copies, readdirSync(copies)[0]!, 'workspace.db');
    back.mark();
    await back.talk([/^/, 'r'], ['type its folder', copy], ['Bring it back?', 'yes']);
    await back.shows('Your mail is back as it was on');
    await back.shows(OPEN);
    await signIn(base, 'u_maya', page);
    expect(await drafts(page)).toEqual([DRAFT]);
  }, 180_000);
});

test('nothing that u finds takes the place of this version unless it is a whole, newer one, and each time the window says why', async () => {
  const { it, one, page, base } = await inUse(), whole = folders[NEXT]!, { version, replaced } = readSettings(it.places), OLD = 'v1.9.0-preview.35', no = (to: ServerResponse, status: number, more: Record<string, string> = {}) => { to.writeHead(status, more).end('{"message":"no"}'); return true; };
  const [first, second, third] = NOW.split('.').map(Number) as [number, number, number], LOWER = third ? `${first}.${second}.${third - 1}` : second ? `${first}.${second - 1}.99` : '0.0.0';
  type Case = [string, string, () => void];
  const cases: Case[] = [
    ['no version yet', 'There is no version of Email to fetch yet.', () => {}],
    ['only the earlier app', 'There is no version of Email to fetch yet.', () => { github.tags = { [OLD]: whole, 'v9.9.9': whole }; }],
    ['the earlier app, whatever was asked', 'There is no version of Email to fetch yet.', () => { github.instead = (path, to) => { if (!path.startsWith('/repos')) return false; to.end(JSON.stringify([{ ref: `refs/tags/${OLD}` }, { ref: 'refs/heads/main' }])); return true; }; }],
    ['a lower one', `You have version ${NOW}, and the newest one to be had is ${LOWER}. That is an older one, so Email stays as it is.`, () => { github.tags = { [`mail-v${LOWER}`]: whole, [OLD]: whole }; }],
    ['the same one', `You have the newest version. It is ${NOW}.`, () => { github.tags = { [`mail-v${NOW}`]: whole, [`mail-v${LOWER}`]: whole }; }],
    ['a limit', 'GitHub was asked too often from this internet connection, and gives no answer for now. Try again in an hour. Email stays as it is.', () => { github.instead = (_, to) => no(to, 403, { 'x-ratelimit-remaining': '0' }); }],
    ['a limit at the folder', 'GitHub was asked too often from this internet connection', () => { github.tags = { [`mail-v${NEXT}`]: whole }; github.instead = (path, to) => !path.startsWith('/repos') && no(to, 429); }],
    ['GitHub is ill', 'The new version is not there right now. Try again later. Email stays as it is.', () => { github.instead = (_, to) => no(to, 500); }],
    ['the line is cut before an answer', 'The new version could not be fetched. Is this computer on the internet? Email stays as it is.', () => { github.instead = (_, to) => { to.destroy(); return true; }; }],
    ['a tag without a folder', 'The new version is not there right now.', () => { github.tags = { [`mail-v${NEXT}`]: null }; }],
    ['the line is cut in the middle', 'The new version could not be fetched.', () => { github.tags = { [`mail-v${NEXT}`]: whole }; github.instead = (path, to) => { if (path.startsWith('/repos')) return false; to.writeHead(200, { 'Content-Length': whole.length }).write(whole.subarray(0, 50_000), () => to.destroy()); return true; }; }],
    ['half of it', 'The new version could not be fetched whole. Try again later. Email stays as it is.', () => { github.tags = { [`mail-v${NEXT}`]: whole.subarray(0, whole.length / 2) }; }],
    ['something else', 'The new version could not be fetched whole.', () => { github.tags = { [`mail-v${NEXT}`]: Buffer.from('<html>Sign in</html>') }; }],
    ['another version under its name', 'What came in is no version of Email. Email stays as it is.', () => { github.tags = { [`mail-v${NEXT}`]: folders[FORM]! }; }],
  ];
  for (const [name, words, set] of cases) {
    github.tags = {}; github.asked = []; github.instead = null;
    set();
    one.mark();
    one.type('u');
    await one.shows(words).catch((error: Error) => { throw new Error(`${name}: ${error.message}`); });
    await until(() => !existsSync(it.places.fresh), `${name}: the folder that was fetched stays`);
    expect([name, github.asked.filter((path) => path !== LIST && path !== `${FOLDER}${NEXT}`), readSettings(it.places).version, (await page.ask('me')).status]).toEqual([name, [], version, 200]);
  }
  expect([await versionAt(base), await drafts(page), readSettings(it.places).replaced]).toEqual([NOW, [DRAFT], replaced]);
}, 180_000);

test('a place of one\'s own for new versions is asked and GitHub is not, and a lower version is not taken from there either', async () => {
  const { it, one, base } = await inUse();
  await at.quit(one);
  github.instead = (path, to) => { if (path !== '/mine') return false; to.end(folders[NEXT]!); return true; };
  Object.assign(it.env, { DEFT_EMAIL_UPDATE: `${github.env.GITHUB_IS}/here/mine` });
  const two = at.start(it);
  await two.shows(OPEN);
  install(it, next);
  two.type('u');
  await two.shows(`Looking for a new version at ${github.env.GITHUB_IS}/here/mine.`);
  await two.shows(`This is version ${NEXT}.`);
  github.instead = (_, to) => { to.end(folders[NOW]!); return true; };
  two.mark();
  two.type('u');
  await two.shows(`You have version ${NEXT}, and the newest one to be had is ${NOW}. That is an older one, so Email stays as it is.`);
  // What was fetched goes right after the window has said it.
  await until(() => !existsSync(it.places.fresh), 'the folder that was fetched stays');
  expect([await versionAt(base), github.asked]).toEqual([NEXT, ['here/mine', 'here/mine']]);
}, 180_000);
