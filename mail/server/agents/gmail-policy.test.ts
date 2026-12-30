/** Server-wide guardrail for Google Workspace AI Tools terms: DEFT_EMAIL_GMAIL_API_AGENTS=off hides and blocks Gmail OAuth mailboxes from MCP agents while keeping IMAP/human access intact. */
import { afterEach, expect, test } from 'vitest';
import { Assistant } from '../../test/help/agent.ts';
import { rig, type Rig } from '../../test/help/server.ts';
import { newMail } from '../../test/help/store.ts';

let one: Rig | undefined;
afterEach(async () => { await one?.stop(); one = undefined; });

test('DEFT_EMAIL_GMAIL_API_AGENTS=off blocks new keys and hides existing Gmail OAuth access from /mcp', async () => {
  one = await rig({ config: { gmailApiAgents: false } });
  const maya = await one.signIn('u_maya');
  const { id: gmailBox } = one.connect('u_maya', 'maya@gmail.example');
  const { id: imapBox } = one.connect('u_maya', 'maya@studio.example');
  // Flip the first mailbox row to Gmail OAuth kind to simulate a Google OAuth connection.
  one.store.db.prepare("UPDATE mailboxes SET kind = 'gmail' WHERE id = ?").run(gmailBox);

  one.store.mail(gmailBox).put([newMail({ ref: 'g1', messageId: 'g1@gmail.example', at: 1000, subject: 'Google private' })]);
  one.store.mail(imapBox).put([newMail({ ref: 'i1', messageId: 'i1@studio.example', at: 1000, subject: 'Studio allowed' })]);
  const gmailThread = one.store.mail(gmailBox).byRef('g1')!.thread;
  const imapThread = one.store.mail(imapBox).byRef('i1')!.thread;

  // Creating a new agent key that includes a Gmail OAuth mailbox is refused.
  const refused = await maya.ask('newAgent', { in: { name: 'Blocked', mailboxes: [gmailBox], may: ['read'] } });
  expect(refused.status).toBe(403);
  expect(refused.body.error.code).toBe('gmail-agents-off');

  // An existing agent key that had both mailboxes sees only the non-Gmail mailbox.
  const agent = new Assistant(one.running.url, one.agent('u_maya', ['read'], [gmailBox, imapBox]).key);
  const listed = await agent.must('mailboxes');
  expect(listed.mailboxes.map((box: { mailbox: string }) => box.mailbox)).toEqual([imapBox]);

  const threads = await agent.must('list_threads', { where: 'all' });
  expect(threads.threads.map((t: { thread: string }) => t.thread)).toEqual([imapThread]);

  const readGmail = await agent.does('read_thread', { thread: gmailThread });
  expect(readGmail.ok).toBe(false);
  expect(readGmail.text).toMatch(/^This is not here\./);

  // Human access to the Gmail OAuth mailbox stays intact.
  expect((await maya.ask('thread', { params: { id: gmailThread } })).status).toBe(200);
});
