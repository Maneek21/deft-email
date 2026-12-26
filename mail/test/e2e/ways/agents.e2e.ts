/** A person lets an assistant in, and it works for them: walked on the real server, with an assistant that speaks to its address like any other program. */
import { randomUUID as uuid } from 'node:crypto';
import { Assistant } from '../../help/agent.ts';
import { expect, MAYA, test, type Way } from './hands.ts';

const PAPER = 'Paper samples for the spring book', PROOF = 'Proof of the cover', RIGHTS = ['Read', 'Sort and file', 'Write drafts'];
const agents = (way: Way) => way.page.getByRole('region', { name: 'Agents' }).or(way.page.locator('section[aria-labelledby="set-agents"]')).first(), log = (way: Way) => way.page.locator('.agent-log');
/** Out of the settings, with the key as it stands there to be copied. */
async function letIn(way: Way, name: string, rights = RIGHTS): Promise<Assistant> {
  // As in a browser of a person, who presses Copy: the key is with them then, and the window closes.
  await way.page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await way.settings();
  await way.press(way.button('Add an agent', agents(way)));
  const form = way.page.getByRole('dialog', { name: 'Add an agent' }), box = (label: string) => form.getByRole('checkbox', { name: new RegExp(`^${label}`) });
  await expect(form).toContainText('An agent never sends.');
  await way.fill(form.getByLabel('Name'), name);
  // Nothing is given away before she says so.
  const boxes = form.getByRole('group', { name: 'Mailboxes' }).getByRole('checkbox');
  await expect(boxes).toHaveCount(2);
  for (const one of await boxes.all()) await expect(one).not.toBeChecked();
  await way.press(boxes.first());
  for (const right of RIGHTS) if (rights.includes(right) !== await box(right).isChecked()) await way.press(box(right));
  await way.press(way.button('Make a key', form));
  const key = way.page.getByRole('dialog', { name: `The key of ${name}` });
  await expect(key).toContainText('It is shown only now.');
  const line = (await key.locator('pre').innerText()).trim();
  await way.press(key.getByRole('button', { name: /^Copy: / }));
  await way.press(way.button('Done', key));
  await expect(key).toHaveCount(0);
  await expect(agents(way)).toContainText(name);
  await leave(way);
  // Whichever program it is for, both stand in it.
  return new Assistant(/https?:\/\/[^\s"]+(?=\/mcp)/.exec(line)![0], /Bearer (ea_[\w-]+)/.exec(line)![1]!);
}
/** Out of the settings, back to the mail. */
async function leave(way: Way): Promise<void> { if (way.hand === 'keys') await way.page.keyboard.press('Escape'); else await way.press(way.button(way.touch ? 'Back to your mail' : 'Close the settings')); await expect(way.page.getByRole('heading', { name: 'Settings', level: 1 })).toHaveCount(0); }
/** It answers the newest mail of a thread and asks for that to be sent. */
async function drafts(agent: Assistant, subject: string, text: string, note: string) {
  const [{ thread }] = (await agent.must('search', { query: `subject:"${subject}"` })).threads, read = await agent.must('read_thread', { thread }), draft = await agent.must('write_draft', { key: uuid(), kind: 'reply', mailbox: read.mailbox, mail: read.mails_newest_first[0].mail, text });
  await agent.must('ask_to_send', { draft: draft.draft, note });
  return { thread: thread as string, draft: draft.draft as string };
}

test('she lets an assistant in, it drafts and asks, she reads and changes and sends it, and ends its key', async ({ way }) => {
  const agent = await letIn(way, 'Claude Code');
  await drafts(agent, PAPER, 'Hello Bea,\n\nthe cooler one, please.\n\nMaya', 'Takes the cooler grey.');
  // On top of all, with its line.
  await expect(way.page.locator('.row').first()).toContainText(PAPER);
  await expect(way.page.locator('.row').first()).toContainText('Claude Code asks: Takes the cooler grey.');
  await way.open(PAPER);
  const asks = way.page.getByRole('group', { name: 'Claude Code asks you' });
  await expect(asks).toContainText('Takes the cooler grey.');
  await way.press(way.button('Read the draft', asks));
  await expect(way.composer).toContainText('Written by Claude Code. Read it before you send it. Claude Code asks you to send this. “Takes the cooler grey.”');
  await expect(way.editor).toContainText('the cooler one, please.');
  await way.say('See you on Monday.');
  await way.saved();
  await expect(way.composer).toContainText('Written by Claude Code, changed by you.');
  expect(way.went).toHaveLength(0);
  await way.send();
  await way.gone(1);
  expect(way.wire()).toContain('the cooler one, please.');
  expect(way.wire()).toContain('See you on Monday.');
  await expect(way.page.getByText('asks: Takes the cooler grey.')).toHaveCount(0);

  await way.settings();
  await expect(log(way)).toContainText('Claude Code asked you to send a draft in');
  await expect(log(way)).toContainText('Claude Code read');
  expect(await agent.tools()).toHaveLength(12);
  await way.press(way.button('End the key of Claude Code'));
  await way.press(way.button('End it'));
  await expect(way.button('End the key of Claude Code')).toHaveCount(0);
  expect((await agent.say('tools/list')).status).toBe(401);
});

test('a new mail stands on top of the drafts and is counted by itself. "Not now" keeps the draft', async ({ way }) => {
  const agent = await letIn(way, 'Codex', ['Write drafts']);
  const { mailboxes: [{ mailbox }] } = await agent.must('mailboxes'), draft = await agent.must('write_draft', { key: uuid(), kind: 'new', mailbox, to: ['Bea Oduya <bea@lanternbooks.example>'], subject: 'The list for March', text: 'Hello Bea,\n\nhere it is.' });
  await agent.must('ask_to_send', { draft: draft.draft, note: 'The list she wanted.' });
  await way.goTo('Drafts');
  const first = way.page.locator('.row').first();
  await expect(first).toContainText('Codex asks: The list she wanted.');
  if (!way.touch) await expect(way.page.getByRole('button', { name: 'Drafts, 1 to send' })).toBeVisible();
  await way.openWritten('The list for March');
  await way.press(way.button('Not now', way.composer));
  await expect(way.toasts).toContainText('It is not sent. The draft stays.');
  await expect(first).toContainText('The list for March');
  await expect(first).not.toContainText('Codex asks');
  expect((await agent.must('change_draft', { draft: draft.draft, revision: draft.revision, text: 'Hello Bea,\n\nhere it is, with the prices.' })).changed_by_person).toBe(false);
  expect(way.went).toHaveLength(0);
});

test('what it filed stands in the settings, and she takes it back there', async ({ way }) => {
  const agent = await letIn(way, 'Helper', ['Read', 'Sort and file']);
  const { threads: [{ thread, version }] } = await agent.must('search', { query: `subject:"${PROOF}"` });
  await agent.must('file_threads', { threads: [{ thread, version }], do: 'archive' });
  await expect(way.row(PROOF)).toHaveCount(0);
  await way.settings();
  const line = log(way).getByRole('listitem').filter({ hasText: `Helper archived ${PROOF}` });
  await way.press(line.getByRole('button', { name: 'Undo' }));
  await expect(line).toContainText('Undone');
  await way.press(line.getByRole('button', { name: PROOF }));
  await expect(way.page.locator('.thread')).toHaveAttribute('aria-label', PROOF);
  await way.list();
  await expect(way.row(PROOF)).toHaveCount(1);
  expect(MAYA).toBe(way.maya.box.options.email);
});
