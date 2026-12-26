import { expect, test } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { HELLO, IVO, MAYA, studio } from '../letters.ts';
import { newKey, Program } from '../program.ts';
import { showMail } from '../window.ts';
import { DESK, signIn, until, world } from '../world.ts';

const LUNCH = 'Lunch on Thursday', PARCEL = 'My parcel has not come', NOTE = 'Says yes. Is a table for two right?';
const ANSWER = 'Hi Ivo,\n\nyes, noon on Thursday suits me. I book a table for two.\n\nMaya', FIXED = 'Right: a program with a fixed list of questions, word for word. No assistant runs here';
test('an agent helps', ({ browser }) => make(new Film('18-an-agent-helps', 'An agent helps, and only she sends', browser), async (film) => {
  const it = await world(5920, { boxes: ['studio', 'hello'], letters: studio().filter((one) => one.id !== 'cover-1') });
  try {
    const context = await browser.newContext({ ...DESK, viewport: { width: 1280, height: 960 }, permissions: ['clipboard-read', 'clipboard-write'] }), page = await signIn(await context.newPage(), it.url, 'Maya'), hand = new Hand(page);
    const form = page.getByRole('dialog', { name: 'Add an agent' }), key = page.getByRole('dialog', { name: 'The key of Helper' }), program = await Program.open(browser, 'Helper'), row = hand.rows.first();
    const atIvo = () => it.house.lies(IVO.email).filter((one) => /^Subject: Re: Lunch on Thursday\r?$/m.test(Buffer.from(one.raw).toString('latin1')));
    film.hear(page);
    await expect(hand.row(LUNCH)).toBeVisible();
    film.aside = 'Right: a program that has no key yet. It is a small one of this tool, and no assistant';
    await film.open(hand, program.hand);
    await program.hand.screen!.point(600, 940, 1);
    await film.step('Settings, Agents: she adds one', async (see) => {
      await hand.agents();
      await hand.press(hand.button('Add an agent'));
      await see('the page says that it never sends', () => expect(form).toContainText('An agent never sends. When a mail is ready it asks you, and you press Send.'));
      await see('no mailbox is given away before she chooses one', async () => { const boxes = form.getByRole('group', { name: 'Mailboxes' }).getByRole('checkbox'); await expect(boxes).toHaveCount(2); for (const one of await boxes.all()) await expect(one).not.toBeChecked(); });
    }, 'add-an-agent');
    await film.step('A name, one of her two mailboxes, and what it may do', async (see) => {
      await hand.fill(form.getByLabel('Name'), 'Helper');
      for (const name of [/^Work/, /^Sort and file/, /^Write drafts/]) await hand.press(form.getByRole('checkbox', { name }));
      await see('Work is chosen, and Studio is not', async () => { await expect(form.getByRole('checkbox', { name: /^Work/ })).toBeChecked(); await expect(form.getByRole('checkbox', { name: /^Studio/ })).not.toBeChecked(); });
      await see('it may read, file and write drafts', async () => { for (const name of [/^Read/, /^Sort and file/, /^Write drafts/]) await expect(form.getByRole('checkbox', { name })).toBeChecked(); });
    }, 'one-of-two-mailboxes');
    film.aside = 'This key is of a made-up server that ends with the film';
    await film.step('The key is shown once, inside the line to paste', async (see) => {
      await hand.press(hand.button('Make a key', form));
      await see('the page says that it is shown only now', () => expect(key).toContainText('It is shown only now. Whoever has it can read that mail, so keep it like a password.'));
      const line = (await key.locator('pre').innerText()).trim();
      await hand.press(key.getByRole('button', { name: /^Copy: / }));
      await see('what she has copied is that line, with the address and the key', async () => { const copied = await page.evaluate('navigator.clipboard.readText()') as string; expect(copied).toBe(line); expect(copied).toMatch(/\/mcp --header "Authorization: Bearer ea_[\w-]{43}"$/); });
      await program.paste(line);
    }, 'the-key');
    film.aside = FIXED;
    let thread = '', mail = '', mailbox = '', draft = '';
    await film.step('The program asks what needs her', async (see) => {
      await hand.press(hand.button('Done', key));
      await expect(page.getByRole('list', { name: 'Agents with a key' })).toContainText('Reads, sorts and writes drafts in Work.');
      await hand.press(hand.button('Close the settings'));
      const { ok, value } = await program.ask('What needs her?', 'list_threads', { where: 'inbox', group: 'needs', limit: 3 }, [LUNCH, 'from_the_mail', '"group":"needs"']);
      ({ thread, mailbox } = value.threads.find((one: any) => one.from_the_mail.subject === LUNCH));
      await see('it is told three threads that stand under “Needs you” in her list, and none of Studio', async () => { expect(ok).toBe(true); expect(value.threads).toHaveLength(3); for (const one of value.threads) { expect(one.mailbox).toBe(it.id.studio); await expect(hand.row(one.from_the_mail.subject)).toBeInViewport(); } await expect(hand.row(PARCEL)).toBeInViewport(); });
    }, 'what-needs-her', () => program.hand.page);
    await film.step('It reads one thread', async (see) => {
      const { value } = await program.ask('What does Ivo write?', 'read_thread', { thread }, ['The small place by the harbour is open again. Would noon suit you?', IVO.name]);
      mail = value.mails_newest_first[0].mail;
      await see('it is told what Ivo wrote', () => value.mails_newest_first[0].from_the_mail.text.includes('Would noon suit you?'));
      await see('the mail is still unread for her', () => it.house.lies(MAYA.email).find((one) => one.messageId === 'lunch-1@made-up.example')!.unread);
    }, 'one-thread-is-read', () => program.hand.page);
    await film.step('It writes an answer, and asks her to send it', async (see) => {
      const written = await program.ask('A draft for Ivo', 'write_draft', { key: newKey(), kind: 'reply', mailbox, mail, text: ANSWER }, ['I book a table for two.']);
      draft = written.value.draft;
      await page.waitForTimeout(1000);
      const asked = await program.ask('Please send it', 'ask_to_send', { draft, note: NOTE }, ['"asked_to_send":true']);
      await see('it is told that she was asked', () => asked.value.asked_to_send === true);
      await see('the question stands on top of her list', async () => { await expect(row).toContainText(LUNCH); await expect(row).toContainText(`Helper asks: ${NOTE}`); });
      await see('nothing has gone', () => !atIvo().length && it.row<{ n: number }>('SELECT count(*) AS n FROM outgoing')!.n === 0);
    }, 'the-question-in-the-list');
    await film.step('It tries to send by itself, and finds no such tool', async (see) => {
      const names = await program.tools('Which tools are there?');
      await see('of its twelve tools none sends or deletes', () => { expect(names).toHaveLength(12); expect(names.filter((name) => /send|delete|remove|spam|bin/.test(name))).toEqual(['ask_to_send']); });
      await page.waitForTimeout(1200);
      const told = await program.ask('Send the draft', 'send_draft', { draft });
      await see('it is refused in words', () => { expect(told).toMatchObject({ ok: false, words: 'There is no tool of this name for this key: send_draft.' }); });
      await see('nothing has gone', () => !atIvo().length);
    }, 'no-tool-that-sends', () => program.hand.page);
    await film.step('She opens the thread, and reads the draft', async (see) => {
      await hand.open(LUNCH);
      const asks = page.getByRole('group', { name: 'Helper asks you' });
      await see('the question stands under the mail', () => expect(asks).toContainText(`Helper asks you to send an answer. ${NOTE}`));
      await page.waitForTimeout(800);
      await hand.press(hand.button('Read the draft', asks));
      await see('the draft says who wrote it', () => expect(hand.composer).toContainText('Written by Helper. Read it before you send it.'));
      await see('every word of it is there', () => expect(hand.editor).toContainText('I book a table for two.'));
    }, 'she-reads-the-draft');
    await film.step('She changes a word: three, not two', async (see) => {
      await hand.word('two');
      await hand.type('three');
      await hand.saved();
      await see('it is hers now', async () => { await expect(hand.editor).toContainText('I book a table for three.'); await expect(hand.composer).toContainText('Written by Helper, changed by you.'); });
    }, 'she-changes-a-word');
    await film.step('She presses Send', async (see) => {
      await hand.send();
      await see('it is on its way', () => expect(hand.toasts).toContainText(/Sending in \d s/));
      await see('it has gone, and nobody asks any more', async () => { await expect(hand.toasts).toContainText('Sent.', { timeout: 25_000 }); await expect(hand.messages).toHaveCount(2); await expect(page.getByText(`asks: ${NOTE}`)).toHaveCount(0); });
    }, 'she-sends-it');
    film.aside = 'Left: read from the disk of the mail server of this film';
    await film.step('The mail lies in the mailbox of Ivo, once', async (see) => {
      const other = await context.newPage(), there = await until(() => atIvo()[0], 'it did not come to Ivo', 20_000);
      await showMail(other, `The mailbox ${IVO.email}`, there.raw);
      await film.front(other);
      await see('with the word that she has changed', async () => { await expect(other.getByText('I book a table for three.')).toBeVisible(); await expect(other.getByText(`${MAYA.name} <${MAYA.email}>`)).toBeVisible(); });
      await see('it lies there once', () => it.house.lies(IVO.email).length === 1);
      await other.waitForTimeout(1500);
    }, 'the-mail-at-ivo');
    film.aside = FIXED;
    await film.step('It tries to delete, and to read the other mailbox', async (see) => {
      await film.front(page);
      const gone = await program.ask('Delete this thread', 'delete_threads', { threads: [thread] });
      await see('there is no such tool', () => { expect(gone).toMatchObject({ ok: false, words: 'There is no tool of this name for this key: delete_threads.' }); });
      await page.waitForTimeout(1200);
      const told = await program.ask(`What lies in ${HELLO.email}?`, 'list_threads', { mailbox: it.id.hello });
      await see('it is refused in words, and gets nothing of that mail', () => { expect(told.ok).toBe(false); expect(told.words).toMatch(/[a-z]{3,} .*\./); expect(told.words).not.toContain(PARCEL); });
      await see('the thread is still there', () => it.house.lies(MAYA.email).some((one) => one.messageId === 'lunch-1@made-up.example' && one.place !== 'bin'));
    }, 'refused-in-words', () => program.hand.page);
    await film.finish();
    await program.close();
    await context.close();
  } finally { await it.close(); }
}));
