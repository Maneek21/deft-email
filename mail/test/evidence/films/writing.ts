import { expect, test, type Locator } from '@playwright/test';
import { Film, make } from '../film.ts';
import { Hand } from '../hand.ts';
import { BEA, cover, IVO, MAYA, OSCAR, pdf } from '../letters.ts';
import { showMail } from '../window.ts';
import { beforeMinute, enter, until, world } from '../world.ts';

const PAPER = 'Paper samples for the spring book', COVER = 'The cover: which of the two?', MOVE = 'Can we move Thursday to 14:00?', PRESS = { name: 'Maya at the press', email: 'press@studio.example' }, LATER = 'The prints are ready';
test('writing', ({ browser }) => make(new Film('3-writing', 'Writing', browser), async (film) => {
  const it = await world(5903);
  try {
    await it.ask('addSendAs', { params: { id: it.id.studio }, in: { address: PRESS } });
    const page = await enter(browser, it.url, 'Maya'), hand = new Hand(page), other = await page.context().newPage();
    /** Mail that truly lies with these people, by its subject. */
    const lies = (email: string, subject: string) => it.house.lies(email).filter((one) => /^Subject: (.*?)\r?$/m.exec(Buffer.from(one.raw).toString('latin1'))?.[1] === subject);
    const out = (subject: string) => it.row<{ state: string; goes_at: number }>('SELECT state, goes_at FROM outgoing WHERE subject = ? ORDER BY made_at DESC, rowid DESC LIMIT 1', subject);
    const to = (name: string): Locator => hand.composer.locator('.to-chip', { hasText: name });
    film.hear(page);
    await expect(hand.row(PAPER)).toBeVisible();
    // The one that is sent later goes at a full minute. So the film begins at a moment that leaves little to wait for.
    await beforeMinute(6);
    await film.open(hand);
    await film.step('Reply', async (see) => {
      await hand.open(PAPER);
      await hand.answer();
      await hand.say('Hi Bea,', '', 'For 1,200 copies one book costs a little less. The list is on its way.', '', 'Maya');
      await hand.saved();
      await see('the answer goes to Bea, and every word is saved', async () => { await expect(hand.composer).toContainText('to Bea Oduya'); await expect(hand.editor).toContainText('one book costs a little less'); });
    }, 'reply');
    await film.step('Send it', async (see) => {
      await hand.send();
      await see('it stands in the thread, and can still be taken back', async () => { await expect(hand.toasts).toContainText(/Sending in \d s/); await expect(hand.messages.last()).toContainText('Goes out in a moment'); });
    }, 'sent-with-time-to-undo');
    await film.step('Reply to all', async (see) => {
      await hand.open(COVER);
      await hand.answer(true);
      await hand.say('Hi all,', '', 'We take the warm one. The prices are attached.', '');
      await hand.saved();
      await see('all three are in it', async () => { for (const { name } of [BEA, IVO, OSCAR]) await expect(hand.composer).toContainText(name.split(' ')[0]!); });
    }, 'reply-to-all');
    await film.step('Attach a file', async (see) => {
      const chooser = page.waitForEvent('filechooser');
      await hand.press(hand.button('Attach files', hand.composer));
      await (await chooser).setFiles([{ name: 'Prices for 1200.pdf', mimeType: 'application/pdf', buffer: pdf('Studio', 'Prices for the spring book', '1,200 copies, 120 g uncoated, number 14') }]);
      await see('the file is in the mail', async () => { await expect(hand.files).toContainText('Prices for 1200.pdf'); await expect(hand.composer.locator('.up-going')).toHaveCount(0); });
    }, 'a-file');
    await film.step('Put a picture in the text', async (see) => {
      const chooser = page.waitForEvent('filechooser');
      await hand.press(hand.button('Picture in the text', hand.composer));
      await (await chooser).setFiles([{ name: 'cover.png', mimeType: 'image/png', buffer: cover() }]);
      await expect(hand.composer.locator('.up-going')).toHaveCount(0);
      await see('the picture stands between the words', () => expect(hand.editor.locator('img')).toBeVisible());
      await hand.editor.locator('img').scrollIntoViewIfNeeded();
      await hand.saved();
    }, 'a-picture-in-the-text');
    await film.step('Send it to all three', async (see) => {
      await hand.send();
      await see('it is on its way', () => expect(hand.messages.last()).toContainText('Goes out in a moment'));
    });
    let at = 0;
    await film.step('Write from another address', async (see) => {
      await hand.press(hand.button('New message'));
      await hand.type(`${BEA.email},`);
      await expect(to('Bea')).toBeVisible();
      await page.getByLabel('From', { exact: true }).selectOption({ label: PRESS.email });
      await hand.fill(page.getByLabel('Subject'), LATER);
      await hand.press(hand.editor);
      await hand.say('Hello Bea, the prints are ready. You can fetch them today.');
      await hand.saved();
      await see(`it goes out from ${PRESS.email}`, () => expect(page.getByLabel('From', { exact: true })).toHaveValue(new RegExp(`${PRESS.email}$`)));
    }, 'another-address');
    await film.step('Send it later', async (see) => {
      await hand.press(hand.button('Send later', hand.composer));
      at = Math.ceil((Date.now() + 10_000) / 60_000) * 60_000;
      await page.getByLabel('Another time').fill(it.field(at));
      await hand.press(page.locator('.menu .pick-time').getByRole('button'));
      await see('it waits for its minute', () => expect(hand.toasts).toContainText(/Goes out today, \d+:\d\d AM\./));
      await hand.goTo('Scheduled');
      await see('it stands in Scheduled', () => expect(page.locator('.row', { hasText: LATER })).toBeVisible());
      await see('the server keeps it until then', () => out(LATER)?.state === 'scheduled' && out(LATER)?.goes_at === at);
    }, 'send-later');
    await film.step('Take a send back', async (see) => {
      await hand.goTo('Inbox');
      await hand.open(MOVE);
      await hand.answer();
      await hand.say('Hello Ines, eleven is better.');
      await hand.saved();
      await hand.send();
      await expect(hand.toasts).toContainText(/Sending in \d s/);
      await hand.undo();
      await see('it is a draft again, with every word', () => expect(hand.editor).toHaveText('Hello Ines, eleven is better.'));
      await see('it has not left', () => out(`Re: ${MOVE}`)?.state === 'held' && !it.house.went().some((one) => one.to.includes('ines@northwind.example')));
    }, 'taken-back');
    await film.step('The same mail in the mailbox of Bea', async (see) => {
      const [there] = await until(() => { const all = lies(BEA.email, `Re: ${COVER}`); return all.length && all; }, 'it did not come to Bea', 20_000);
      await showMail(other, `The mailbox ${BEA.email}`, there!.raw);
      await film.front(other);
      await see('the words, the file and the picture are in it, and the three it went to', async () => {
        for (const words of ['We take the warm one.', 'Prices for 1200.pdf', IVO.email, OSCAR.email]) await expect(other.getByText(words).first()).toBeVisible();
        await expect(other.getByAltText('cover.png')).toBeVisible();
      });
      await see('Bea and Ivo have it once each, and the mail server of Oscar took it once', () => lies(BEA.email, `Re: ${COVER}`).length === 1 && lies(IVO.email, `Re: ${COVER}`).length === 1 && it.house.went().filter((one) => one.to.includes(OSCAR.email)).length === 1);
      await see('the first answer is there too', () => lies(BEA.email, `Re: ${PAPER}`).length === 1);
    }, 'the-same-mail-at-bea');
    await film.step('The one for later has gone at its minute', async (see) => {
      const [there] = await until(() => { const all = lies(BEA.email, LATER); return all.length && all; }, 'it did not go', Math.max(1000, at - Date.now() + 20_000));
      await showMail(other, `The mailbox ${BEA.email}`, there!.raw);
      await see('it came to Bea', () => expect(other.getByText('You can fetch them today.')).toBeVisible());
      await see('her mail server took it at its minute, and not before', () => { const took = Date.parse(/^Received:[^;]*;\s*([^\r\n]+)/m.exec(Buffer.from(there!.raw).toString('latin1'))![1]!); return took >= at && took < at + 30_000; });
      await see('it comes from the other address', () => expect(other.getByText(`${PRESS.name} <${PRESS.email}>`)).toBeVisible());
      await see('the mail that was taken back never left', () => !it.house.went().some((one) => one.to.includes('ines@northwind.example')));
    }, 'sent-later-at-bea');
    await film.finish();
    await page.context().close();
  } finally { await it.close(); }
}));
