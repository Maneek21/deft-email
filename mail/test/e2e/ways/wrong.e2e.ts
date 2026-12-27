/** What goes wrong in a day of mail, and what a person sees and can do then. */
import { BEA, expect, IVO, MAYA, OSCAR, outgoing, test, until, type Way } from './hands.ts';

const PAPER = 'Paper samples for the spring book', LUNCH = 'Lunch on Thursday', RE = `Re: ${PAPER}`;
const says = (way: Way) => way.last.locator('.notice');
/** An answer to the paper samples, with these words. */
async function answer(way: Way, text: string): Promise<void> { await way.open(PAPER); await way.write('reply'); await way.say(text); await way.saved(); }
const state = (way: Way, wanted: string, subject = RE) => until(() => outgoing(way, subject)?.state === wanted, `it is not ${wanted} but ${outgoing(way, subject)?.state}`);

test('refused for one of three people: it is said who, and only that one gets it once more', async ({ way }) => {
  way.maya.box.behaviour.people[IVO.email] = 'refused';
  way.maya.box.deliver({ from: BEA, to: [{ name: 'Maya Lindqvist', email: MAYA }, OSCAR, IVO], subject: 'Who comes on Friday?', text: 'I count four of us.', messageId: 'friday-1@made-up.example' });
  await way.open('Who comes on Friday?');
  await way.write('all');
  await way.say('I come too.');
  await way.saved();
  await way.send();
  await way.gone(1);
  await state(way, 'partly', 'Re: Who comes on Friday?');
  await expect(says(way)).toContainText(`${IVO.email} did not get it. Everyone else has it.`);
  await expect(says(way).getByRole('list', { name: 'Who got it' })).toContainText('There is no such mailbox.');
  expect(way.went.map((one) => one.to.sort())).toEqual([[BEA.email, OSCAR.email]]);
  // Ivo has made room. Nobody else hears of it again.
  delete way.maya.box.behaviour.people[IVO.email];
  await way.press(says(way).getByRole('button', { name: 'Send to them again' }));
  await way.gone(2);
  expect(way.went[1]!.to).toEqual([IVO.email]);
  await expect(says(way)).toHaveCount(0);
  await expect(way.page.locator('.message', { hasText: 'did not get it' })).toHaveCount(0);
});

test('nobody knows whether it went: it is never sent by itself, and goes again only when the person says so twice', async ({ way }) => {
  const { behaviour } = way.maya.box;
  behaviour.loseSendAnswer = true; behaviour.noSentCopy = true;
  await answer(way, 'Number 14, please.');
  await way.send();
  await way.gone(1);
  await state(way, 'unsure');
  await expect(says(way)).toContainText('Nobody can say whether this was sent.');
  behaviour.loseSendAnswer = false; behaviour.noSentCopy = false;
  way.later(3_600_000);
  await way.page.waitForTimeout(300);
  expect(way.went).toHaveLength(1);
  await way.press(says(way).getByRole('button', { name: 'Back to a draft' }));
  await expect(way.editor).toHaveText('Number 14, please.');
  await expect(way.stop).toContainText('This may have gone out already. Look in Sent before you send it.');
  await way.send();
  await expect(way.stop.getByRole('button', { name: 'Send anyway' })).toBeFocused();
  await way.page.waitForTimeout(200);
  expect(way.went).toHaveLength(1);
  await way.press(way.stop.getByRole('button', { name: 'Send anyway' }));
  await way.gone(2);
  await state(way, 'accepted');
});

test('nobody knows whether it went, and the person has found it: it asks nothing any more', async ({ way }) => {
  way.maya.box.behaviour.loseSendAnswer = true; way.maya.box.behaviour.noSentCopy = true;
  await answer(way, 'Number 14, please.');
  await way.send();
  await way.gone(1);
  await state(way, 'unsure');
  await way.press(says(way).getByRole('button', { name: 'It was sent' }));
  await expect(says(way)).toHaveCount(0);
  await way.load();
  await way.open(PAPER);
  await expect(way.last).toContainText('');
  await expect(says(way)).toHaveCount(0);
  expect(way.went).toHaveLength(1);
});

test('a mail that is too big is said while it is written, and goes without its large file', async ({ way }) => {
  way.maya.box.behaviour.largest = 1024 * 1024;
  way.one.store.changeMailbox(way.maya.id, { largest: 1024 * 1024 });
  await way.load();
  await answer(way, 'Here is the plan, attached.');
  await way.page.getByLabel('Files to attach').setInputFiles([{ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(2 * 1024 * 1024, 7) }, { name: 'small.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 small') }]);
  await expect(way.stop).toContainText(/This mail is too big: .* takes 1 MB at the most\./);
  await expect(way.composer.locator('.up-going')).toHaveCount(0);
  await way.send();
  await expect(way.stop.getByRole('button', { name: 'Send anyway' })).toHaveCount(0);
  expect(outgoing(way, RE)).toBeUndefined();
  await way.press(way.button('Remove plan.pdf', way.composer));
  await expect(way.stop).toHaveCount(0);
  await way.saved();
  await way.send();
  await way.gone(1);
  expect(way.wire()).toContain('small.pdf');
  expect(way.wire()).not.toContain('plan.pdf');
});

/** What is done while nobody answers waits, is said, and is done once when somebody does. */
async function without(way: Way, words: string): Promise<void> {
  await expect(way.page.locator('.notice').filter({ hasText: words })).toBeVisible();
  await way.open(LUNCH);
  await way.act('archive');
  await expect(way.row(LUNCH)).toHaveCount(0);
  await way.open(PAPER);
  await expect(way.words('The grey one comes out a little warm.')).toBeVisible();
  await way.write('reply');
  await way.say('I answer from the train.');
  await expect(way.page.locator('.saved').first()).toHaveText('Saved on this device');
  await way.send();
  await expect(way.page.locator('.waits-line')).toContainText(/Your reply waits to go out\. It goes (when you are back online|when Email answers again)\./);
  expect(way.at('lunch-1@made-up.example').place).toBe('inbox');
}
async function after(way: Way): Promise<void> {
  await expect(way.page.locator('.notice')).toHaveCount(0, { timeout: 20_000 });
  await way.lies('lunch-1@made-up.example', 'archive');
  await expect(way.page.locator('.waits-line')).toHaveCount(0);
  await way.gone(1);
  await expect(way.page.locator('.message')).toHaveCount(2);
  expect(way.one.store.db.prepare("SELECT count(*) FROM actions WHERE what LIKE '%archive%'").pluck().get()).toBe(1);
}
/** The texts of the inbox lie on this device. */
const kept = (way: Way) => expect.poll(() => way.page.evaluate(async () => {
  const [one] = await indexedDB.databases(), db = await new Promise<IDBDatabase>((go) => { const ask = indexedDB.open(one!.name!); ask.onsuccess = () => go(ask.result); });
  const n = await new Promise<number>((go) => { const ask = db.transaction('threads').objectStore('threads').count(); ask.onsuccess = () => go(ask.result); });
  db.close();
  return n;
})).toBe(7);

test('the browser has no line: one reads, sorts and answers, and it goes out once when the line is back', async ({ way }) => {
  await kept(way);
  await way.page.context().setOffline(true);
  await without(way, 'You are offline.');
  await way.page.context().setOffline(false);
  await after(way);
});

test('the server is off: the same, also over a reload in between', async ({ way }) => {
  await kept(way);
  let back = () => {};
  const off = new Promise<void>((go) => { back = go; }), started = way.one.restart(() => off);
  await without(way, 'Email does not answer.');
  back();
  await started;
  await after(way);
});

test('new mail comes into the thread while one writes: it is shown, and nothing one writes moves', async ({ way }) => {
  await answer(way, 'Number 14 is');
  way.maya.box.deliver({ from: BEA, subject: RE, text: 'One more thing: the mill closes on Friday.', messageId: 'paper-2@made-up.example', answers: ['paper-1@made-up.example'] });
  await way.page.keyboard.type(' cooler');
  await expect(way.page.locator('.message')).toHaveCount(2);
  await expect(way.words('the mill closes on Friday')).toBeVisible();
  await expect(way.editor).toBeFocused();
  await way.page.keyboard.type(' than this one.');
  await expect(way.editor).toHaveText('Number 14 is cooler than this one.');
  await way.saved();
  await way.send();
  await way.gone(1);
  expect(way.wire()).toMatch(/^In-Reply-To: <paper-1@made-up.example>\r$/m);
  await expect(way.page.locator('.message')).toHaveCount(3);
});

test('Send is pressed without a line, and an answer comes meanwhile: the mail waits, and says why', async ({ way }) => {
  await answer(way, 'Shall I order number 14?');
  await way.page.context().setOffline(true);
  await expect(way.page.locator('.notice').filter({ hasText: 'You are offline.' }).or(way.composer).first()).toBeVisible();
  await way.send();
  await expect(way.page.locator('.waits-line')).toBeVisible();
  way.maya.box.deliver({ from: BEA, subject: RE, text: 'I have ordered number 14 myself.', messageId: 'paper-2@made-up.example', answers: ['paper-1@made-up.example'] });
  await until(() => way.one.store.mail(way.maya.id).byMessageId('paper-2@made-up.example').length, 'the mail did not come in');
  await way.page.context().setOffline(false);
  await state(way, 'on-hold');
  await expect(says(way)).toContainText('New mail came to this thread after you pressed Send. Read it first, then send yours.');
  way.later(60_000);
  await way.page.waitForTimeout(300);
  expect(way.went).toEqual([]);
  await way.press(says(way).getByRole('button', { name: 'Edit' }));
  await expect(way.editor).toHaveText('Shall I order number 14?');
  await way.press(way.button('Delete this draft', way.composer));
  await expect(way.toasts).toContainText('Draft deleted.');
});
