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

  // GET /api/agents surfaces the server policy flag to the UI.
  const policy = await maya.ask('agents');
  expect(policy.status).toBe(200);
  expect(policy.body.gmailApiAgents).toBe(false);

  // Creating a new agent key that includes a Gmail OAuth mailbox (alone or mixed with IMAP) is refused.
  for (const mailboxes of [[gmailBox], [gmailBox, imapBox]]) {
    const refused = await maya.ask('newAgent', { in: { name: 'Blocked', mailboxes, may: ['read'] } });
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('gmail-agents-off');
  }

  // An existing agent key that had both mailboxes sees only the non-Gmail mailbox across all MCP tools.
  const rawKey = one.agent('u_maya', ['read', 'file', 'draft'], [gmailBox, imapBox]).key;
  const agent = new Assistant(one.running.url, rawKey);
  const listed = await agent.must('mailboxes');
  expect(listed.mailboxes.map((box: { mailbox: string }) => box.mailbox)).toEqual([imapBox]);

  const threads = await agent.must('list_threads', { where: 'all' });
  expect(threads.threads.map((t: { thread: string }) => t.thread)).toEqual([imapThread]);

  const searched = await agent.must('search', { query: 'private' });
  expect(searched.threads).toEqual([]);
  expect((await agent.must('search', { query: 'Studio' })).threads.map((t: { thread: string }) => t.thread)).toEqual([imapThread]);

  const readGmail = await agent.does('read_thread', { thread: gmailThread });
  expect(readGmail.ok).toBe(false);
  expect(readGmail.text).toMatch(/^This is not here\./);

  const gmailMsg = one.store.mail(gmailBox).byRef('g1')!.id;
  expect((await agent.does('read_file', { mail: gmailMsg, file: 'f1' })).ok).toBe(false);

  // Filing and drafting refuse Gmail OAuth threads/mailboxes while succeeding on IMAP.
  const filedGmail = await agent.does('file_threads', { threads: [{ thread: gmailThread, version: 1 }], do: 'star' });
  expect(filedGmail.ok).toBe(false);
  expect(filedGmail.text).toMatch(/^This is not here\./);
  const filedImap = await agent.must('file_threads', { threads: [{ thread: imapThread, version: 1 }], do: 'star' });
  expect(filedImap.threads[0]).toMatchObject({ thread: imapThread, done: true });
  expect((await agent.must('undo', { action: filedImap.action })).threads[0]).toMatchObject({ thread: imapThread, done: true });

  const gmailDraft = await agent.does('write_draft', { key: crypto.randomUUID(), kind: 'new', mailbox: gmailBox, text: 'No' });
  expect(gmailDraft.ok).toBe(false);
  const imapDraft = await agent.must('write_draft', { key: crypto.randomUUID(), kind: 'new', mailbox: imapBox, text: 'Hello', to: ['a@b.example'], subject: 'Hi' });
  expect(imapDraft.key).toBeTruthy();
  expect((await agent.must('change_draft', { draft: imapDraft.draft, revision: imapDraft.revision, text: 'Updated' })).text).toBe('Updated');
  const withFile = await agent.must('add_file', { draft: imapDraft.draft, name: 'note.txt', text: 'ok' });
  expect(withFile.from_the_mail.files).toHaveLength(1);
  const asked = await agent.must('ask_to_send', { draft: imapDraft.draft, note: 'Ready\u200b to go' });
  expect(asked.asked_to_send).toBe(true);
  expect(asked.left_out.length).toBeGreaterThan(0);
  expect((await agent.must('saved_replies')).replies).toEqual([]);

  // Seed a Gmail draft owned by this agent key to verify change_draft/add_file/ask_to_send refuse it when policy is off.
  const agentRow = one.store.db.prepare('SELECT id, person FROM agents LIMIT 1').get() as { id: string; person: string };
  one.store.db.prepare("INSERT INTO drafts (id, key, person, mailbox, thread, body, revision, saved_at, started_at, agent, written_by, edited) VALUES ('d_gm', 'k_gm', ?, ?, ?, ?, 1, 1000, 1000, ?, 'Agent', 0)").run(agentRow.person, gmailBox, gmailThread, JSON.stringify({ mailbox: gmailBox, thread: gmailThread, mode: 'new', to: [{ name: '', email: 'x@y.example' }], cc: [], bcc: [], subject: 'Hi', html: '<div>Hi</div>', files: [] }), agentRow.id);
  expect((await agent.does('change_draft', { draft: 'd_gm', revision: 1, text: 'No' })).ok).toBe(false);
  expect((await agent.does('add_file', { draft: 'd_gm', name: 'a.txt', text: 'no' })).ok).toBe(false);
  expect((await agent.does('ask_to_send', { draft: 'd_gm', note: 'No' })).ok).toBe(false);

  // Direct REST calls with an ea_ key are refused altogether (401); agents may only enter via /mcp.
  const restGmail = await fetch(`${one.running.url}/api/threads/${encodeURIComponent(gmailThread)}`, { headers: { Authorization: `Bearer ${rawKey}` } });
  expect(restGmail.status).toBe(401);
  const restImap = await fetch(`${one.running.url}/api/threads/${encodeURIComponent(imapThread)}`, { headers: { Authorization: `Bearer ${rawKey}` } });
  expect(restImap.status).toBe(401);

  // Human access to the Gmail OAuth mailbox stays intact.
  expect((await maya.ask('thread', { params: { id: gmailThread } })).status).toBe(200);
});
