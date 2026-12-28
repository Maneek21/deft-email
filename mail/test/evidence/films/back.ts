import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { timeOf } from '../../../server/store/backup.ts';
import { restore } from '../../../server/store/restore.ts';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { enter, kept, PHONE, until, world } from '../world.ts';

const MOVE = 'Can we move Thursday to 14:00?', GREY = 'Cooler grey, 120 g', FIRST = 'Hello Ines, 14:00 is fine.', MORE = ' I can come to you.', LAST = ' Shall I bring the samples?';
test('taking back', ({ browser }) => make(new Film('11-taking-back', 'Taking back', browser), async (film) => {
  const backups = mkdtempSync(join(tmpdir(), 'copies-')), it = await world(5911, { backups });
  try {
    const page = await enter(browser, it.url, 'Maya', PHONE), hand = new Hand(page, true), subjects = () => page.locator('.row[data-row] .row-subject').allTextContents();
    /** The words of every draft the server has. */
    const drafts = () => it.one.store.db.prepare('SELECT body FROM drafts WHERE sent_at IS NULL').pluck().all() as string[];
    /** The server stops, and comes back from the newest copy there is. */
    const fromCopy = (line: Promise<void> = Promise.resolve()) => {
      const { data, key, keyFile } = it.one.config, newest = readdirSync(backups).filter((name) => timeOf(name) !== null).sort().at(-1)!;
      return it.one.restart(async () => { await line; restore({ data, key, keyFile }, join(backups, newest), () => {}, it.one.now()); });
    };
    const askedToSignIn = () => expect(page.getByRole('heading', { name: 'Welcome back, Maya' })).toBeVisible({ timeout: 25_000 });
    /** Signs in with Deft and opens the newest draft. */
    const signsIn = async () => {
      await hand.press(hand.button('Sign in with Deft'));
      await hand.press(page.getByRole('button', { name: /Allow as Maya/ }));
      await page.waitForURL((now) => now.origin === new URL(it.url).origin && !now.search);
      await expect(hand.rows.first().or(hand.composer)).toBeVisible({ timeout: 25_000 });
      for (const name of ['Close, keep as draft', 'Back to the list']) if (await hand.button(name).count()) await hand.press(hand.button(name).first());
      await hand.goTo('Drafts');
      await hand.press(hand.rows.first().locator('[data-main]'));
    };
    const warns = () => expect(hand.composer).toContainText('This may have gone out already.');
    film.hear(page);
    await expect(hand.row(MOVE)).toBeVisible();
    await kept(page, 8);
    await film.open(hand);
    let before: string[] = [];
    await film.step('Search', async (see) => {
      await hand.press(hand.button('Search'));
      await hand.type('grey');
      await see('the hits are there', async () => { await expect(page.locator('.search-line')).toContainText(/\d+ threads? found/); await expect(page.locator('.search-line')).toHaveAttribute('aria-busy', 'false'); await expect(hand.row(GREY)).toBeVisible(); });
      before = await subjects();
    }, 'hits');
    await film.step('She deletes one of the hits', async (see) => {
      await hand.open(GREY);
      await hand.more('Delete');
      await see('it has gone from the hits', async () => { await expect(hand.toasts).toContainText('moved to the bin'); await expect(hand.rows.first()).toBeVisible(); await expect(hand.row(GREY)).toHaveCount(0); });
    }, 'hit-deleted');
    await film.step('Undo', async (see) => {
      await hand.undo();
      await see('it is back at once', () => expect(hand.row(GREY)).toBeVisible({ timeout: 1000 }));
      await see('it stands in its old place', async () => expect(await subjects()).toEqual(before));
    }, 'hit-back');
    await it.one.deps.backup.run();
    const second = await page.context().newPage();
    await film.step('An answer', async (see) => {
      await hand.press(hand.button('Close search'));
      await hand.open(MOVE);
      await hand.answer();
      await hand.say(FIRST);
      await hand.saved();
      await see('the server has it', () => drafts().length === 1 && drafts()[0]!.includes(FIRST));
    }, 'answer-begun');
    await film.step('Thrown away', async (see) => {
      await hand.press(hand.button('Delete this draft', hand.composer));
      await see('it has gone, with a way back', async () => { await expect(hand.composer).toHaveCount(0); await expect(hand.toasts).toContainText('Draft deleted.'); });
    }, 'answer-thrown-away');
    await film.step('Undo', async (see) => {
      await hand.undo();
      await see('it is a draft again, with every word', () => expect(hand.editor).toHaveText(FIRST));
      await hand.saved();
    }, 'answer-back');
    // Another window of the same browser, with the answer as it is now.
    await second.goto(it.url);
    await expect(second.locator('.row[data-row]').first()).toBeVisible();
    let back = () => {}, started = Promise.resolve();
    await film.step('The server stops, and she writes on', async (see) => {
      started = fromCopy(new Promise<void>((go) => { back = go; }));
      await hand.press(hand.editor);
      await page.keyboard.press('ControlOrMeta+End');
      await hand.type(MORE);
      await see('every word is kept on this device', async () => { await expect(hand.editor).toHaveText(FIRST + MORE); await expect(page.locator('.saved').first()).toHaveText('Saved on this device'); });
    }, 'server-stopped');
    await film.step('It comes back from a copy without this answer', async (see) => {
      back();
      await started;
      await see('every session has ended with it, so she is asked to sign in', askedToSignIn);
      await see('the server does not know her answer any more', () => !drafts().length);
    }, 'server-from-a-copy');
    await film.step('She signs in, and her answer is there', async (see) => {
      await signsIn();
      await see('with every word, also the last ones', () => expect(hand.editor).toHaveText(FIRST + MORE));
      await see('and with a warning, because nobody knows what became of it', warns);
      await see('the server has it again, once', () => until(() => drafts().length === 1 && drafts()[0]!.includes(MORE.trim()), 'it does not have it', 20_000));
    }, 'answer-after-the-copy');
    await film.step('The other window had the older words', async (see) => {
      await page.waitForTimeout(3000);
      await see('they did not take the place of the last ones', async () => { await expect(hand.editor).toHaveText(FIRST + MORE); expect(drafts().length).toBe(1); expect(drafts()[0]).toContain(MORE.trim()); });
    }, 'answer-stays');
    // This copy has the answer, as it is now.
    await it.one.deps.backup.run();
    await film.step('A copy is made, and she adds a line', async (see) => {
      await hand.press(hand.editor);
      await page.keyboard.press('ControlOrMeta+End');
      await hand.type(LAST);
      await hand.saved();
      await see('the server has it', () => until(() => drafts().some((one) => one.includes(LAST.trim())), 'it does not have it', 20_000));
    }, 'line-added');
    await film.step('The server comes back from that copy', async (see) => {
      await fromCopy();
      await see('she is asked to sign in', askedToSignIn);
      await see('the server has only the answer without that line', () => drafts().length === 1 && drafts()[0]!.includes(MORE.trim()) && !drafts()[0]!.includes(LAST.trim()));
    }, 'copy-with-older-words');
    await film.step('She signs in, and that line is there too', async (see) => {
      await signsIn();
      await see('with every word she wrote', () => expect(hand.editor).toHaveText(FIRST + MORE + LAST));
      await see('and with the warning', warns);
      await see('the server has it again', () => until(() => drafts().some((one) => one.includes(LAST.trim())), 'it does not have it', 20_000));
    }, 'newest-words-stay');
    await film.finish();
    await page.context().close();
  } finally { await it.close(); rmSync(backups, { recursive: true, force: true }); }
}));
