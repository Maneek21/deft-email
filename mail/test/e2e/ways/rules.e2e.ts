/** Rules and the automatic reply, walked on the real server with each hand, and read where the mail lies at its provider. */
import type { FakeMailbox } from '../../../server/providers/fake/index.ts';
import { BEA, expect, HELLO, IVO, OSCAR, test, until, type Way } from './hands.ts';

const ALWAYS = 'Always do this with such mail', WORKSHOP = 'A question about your workshop', FILE = 'workshop-1@made-up.example';
const says = (way: Way) => way.page.locator('.rule-says'), line = (way: Way) => way.page.locator('.ruled'), kept = (way: Way) => way.page.locator('.kept-rule > p:first-child');
const fromMenu = async (way: Way, subject: string) => { await way.open(subject); await way.more(ALWAYS); await expect(says(way)).toBeVisible(); };
/** Presses the button that does it, and the window is gone. */
const always = async (way: Way) => { await way.press(way.button('Always do this')); await expect(says(way)).toHaveCount(0); };
const outOfOffice = async (way: Way) => {
  await way.list();
  if (way.hand === 'keys') { await way.page.keyboard.press('Control+k'); await expect(way.page.getByRole('combobox', { name: 'Search commands and mail' })).toBeFocused(); await way.page.keyboard.type('out of off'); await way.page.keyboard.press('Enter'); }
  else { if (way.touch) { await way.press(way.button('Places')); await way.press(way.page.getByRole('dialog').getByRole('button', { name: 'More options' })); } else await way.press(way.button(/more options/)); await way.choose('Out of office'); }
  await expect(way.page.getByRole('dialog', { name: 'Out of office' })).toBeVisible();
};

test('a rule for a folder: what lies in the inbox goes there, the next mail never stands in the inbox, and what is put back stays', async ({ way }) => {
  await fromMenu(way, WORKSHOP);
  await expect(says(way)).toHaveText('Mail from Ivo Marsh leaves the inbox.');
  await way.press(way.button('Do more with it')); await way.choose('Put it into a folder'); await way.choose('Clients');
  await expect(says(way)).toHaveText('Mail from Ivo Marsh goes to the folder Clients and leaves the inbox.');
  await expect(way.page.locator('.rule-fits')).toContainText('1 mail of the last three months fits');
  await way.press(way.page.getByRole('checkbox', { name: 'Do the same with the one that lies in the inbox now' }));
  await always(way);
  await expect(way.toasts).toContainText('1 mail filed, and new mail like this from now on.');
  await until(() => way.at(FILE).labels.join().toLowerCase() === 'clients', 'the mail did not come into its folder');
  // Now the server is alone with it.
  way.hello.box.deliver({ from: IVO, to: [{ name: '', email: HELLO }], subject: 'And one more question', text: 'Is there coffee?', messageId: 'coffee-1@made-up.example' });
  await until(() => way.at('coffee-1@made-up.example').labels.length === 1, 'the new mail did not come into its folder');
  await way.list();
  await expect(way.row('And one more question')).toHaveCount(0);
  await way.goTo('Clients');
  await way.open('And one more question');
  await expect(line(way)).toContainText('A rule took this out of the inbox and put it into the folder Clients.');
  await way.press(way.button('Put it back'));
  await expect(way.toasts).toContainText('Back in the inbox. No rule takes it away again.');
  await way.lies('coffee-1@made-up.example', 'inbox');
  way.later(120_000);
  await way.goTo('Inbox');
  await expect(way.row('And one more question')).toBeVisible();
  expect(way.at('coffee-1@made-up.example').place).toBe('inbox');
});

test('one press takes back the rule and what it did with the inbox', async ({ way }) => {
  await fromMenu(way, 'Colours of the walls');
  await expect(says(way)).toHaveText('Mail from Bea Oduya leaves the inbox.');
  await way.press(way.page.getByRole('checkbox', { name: 'Do the same with the 2 that lie in the inbox now' }));
  await always(way);
  await way.lies('paper-1@made-up.example', 'archive'); await way.lies('walls-1@made-up.example', 'archive');
  await way.undo();
  await way.lies('paper-1@made-up.example', 'inbox'); await way.lies('walls-1@made-up.example', 'inbox');
  way.maya.box.deliver({ from: BEA, subject: 'One more colour', text: 'What about green?', messageId: 'green-1@made-up.example' });
  await way.list();
  await expect(way.row('One more colour')).toBeVisible();
  expect(way.at('green-1@made-up.example').place).toBe('inbox');
});

test('the third time it is offered, and in the settings the rule is switched off, sorted and removed', async ({ way }) => {
  way.maya.box.deliver({ from: OSCAR, subject: 'Invoice 2042', text: 'And the one for November.', messageId: 'invoice-2@made-up.example' });
  await expect(way.row('Invoice 2042')).toBeVisible();
  for (const [subject, id] of [['Proof of the cover', 'proof-1'], ['Invoice 2041', 'invoice-1'], ['Invoice 2042', 'invoice-2']] as const) { await way.open(subject); await way.act('archive'); await way.lies(`${id}@made-up.example`, 'archive'); }
  const question = way.toasts.locator('.toast', { hasText: 'Always do this with mail from Oscar Lind?' });
  await way.press(question.getByRole('button', { name: 'Always' }));
  await expect(says(way)).toHaveText('Mail from Oscar Lind leaves the inbox.');
  await always(way);
  await way.list();
  await fromMenu(way, 'Lunch on Thursday'); await always(way);
  await way.settings();
  await expect(kept(way)).toHaveText(['Mail from Ivo Marsh leaves the inbox.', 'Mail from Oscar Lind leaves the inbox.']);
  await way.press(way.button('Move this rule down').first());
  await expect(kept(way)).toHaveText(['Mail from Oscar Lind leaves the inbox.', 'Mail from Ivo Marsh leaves the inbox.']);
  await way.press(way.button('Switch off').first());
  await expect(way.page.locator('.kept-rule').first()).toContainText('Off.');
  await way.press(way.button('Remove this rule').last());
  await expect(kept(way)).toHaveText(['Mail from Oscar Lind leaves the inbox.']);
  // It is off, so this one stays.
  way.maya.box.deliver({ from: OSCAR, subject: 'Invoice 2043', text: 'December.', messageId: 'invoice-3@made-up.example' });
  await way.press(way.button(way.touch ? 'Back to your mail' : 'Close the settings'));
  await expect(way.row('Invoice 2043')).toBeVisible();
});

test('out of office: set in one window, seen over the list, ended with one press. Where the provider has no way for it, the window says where', async ({ way }) => {
  await outOfOffice(way);
  const dialog = way.page.getByRole('dialog', { name: 'Out of office' });
  if (way.house) { await expect(dialog).toContainText(/The automatic reply of .+ is set at .+, and not here\./); await way.press(way.button('Close', dialog).last()); await expect(dialog).toHaveCount(0); return; }
  await way.fill(way.page.getByRole('textbox', { name: 'Your words' }), 'Back on Monday.');
  await way.press(way.button('Switch it on'));
  await expect(dialog).toHaveCount(0);
  const over = way.page.locator('.away-line');
  await expect(over).toContainText('answers by itself until');
  const there = way.maya.box as FakeMailbox;
  expect(there.away).toMatchObject({ on: true, text: 'Back on Monday.', who: 'everybody' });
  // With the keys it is one step back from the first thread.
  if (way.hand === 'keys') { await way.page.keyboard.press('j'); await way.page.keyboard.press('Escape'); }
  await way.press(over.getByRole('button'));
  await expect(over).toHaveCount(0);
  expect(there.away).toMatchObject({ on: false, text: 'Back on Monday.' });
  await expect(way.toasts).toContainText('not answer by itself any more.');
  await expect(way.toasts).not.toContainText('answers by itself until');
  await way.undo();
  await expect(over).toBeVisible();
  expect(there.away.on).toBe(true);
});
