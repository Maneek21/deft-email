/** The agents of a person: in the settings, in the window that makes a key, and where one asks for a mail to be sent. */
import { expect, type Page } from '@playwright/test';
import { goTo, openSettings } from './hand.ts';
import { isPhone, openRow, row, turn } from './page.ts';
import type { State } from './states.ts';

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
export const NOTE = 'Says yes to Friday. Please look at the second line.';
/** An agent has written an answer in this thread and asks for it to be sent. */
export const asked = (page: Page, thread = 'proof') => turn(page, 'draftBy', thread, 'Claude Code', 'Dear Mr. Kessler,\n\nFriday noon is fine.\nPlease print 400 copies.\n\nInes', NOTE);
/** The part of the settings, at the top of the page. */
export const atAgents = async (page: Page) => { await openSettings(page); await page.locator('#set-agents').evaluate((el) => { const body = el.closest('.settings-body')!; body.scrollTop += el.getBoundingClientRect().top - body.getBoundingClientRect().top - 12; }); };
export const adding = async (page: Page) => { await atAgents(page); await button(page, 'Add an agent').click(); const window_ = page.getByRole('dialog', { name: 'Add an agent' }); await expect(window_).toBeVisible(); return window_; };
const withKey = async (page: Page, name: string) => { const form = await adding(page); await form.getByLabel('Name').fill(name); await form.getByRole('checkbox').first().check(); await form.getByRole('checkbox', { name: 'Write drafts' }).check(); await form.getByRole('button', { name: 'Make a key' }).click(); await expect(page.getByRole('dialog', { name: `The key of ${name}` })).toBeVisible(); };
/** The first mailbox is connected over the page of Google. */
export const google = async (page: Page) => { await page.evaluate(() => { const at = window.standIn as unknown as { boxes: { id: string }[]; tell: (event: unknown) => void; box: (id: string) => object }; const real = at.box.bind(at); at.box = (id) => ({ ...real(id), ...(id === 'ines' ? { kind: 'gmail' } : {}) }); at.tell({ is: 'mailbox', mailbox: at.box('ines') }); }); };

export const AGENT_STATES: State[] = [
  { name: 'a01-agents-none', go: atAgents },
  { name: 'a02-agents', go: async (page) => { await turn(page, 'agentsHere'); await atAgents(page); await expect(page.getByRole('list', { name: 'Agents with a key' }).getByRole('listitem')).toHaveCount(2); await expect(page.getByText('What agents did')).toBeVisible(); } },
  { name: 'a03-agents-did', go: async (page) => { await turn(page, 'agentsHere'); await atAgents(page); await page.locator('.agent-log').evaluate((el) => el.scrollIntoView({ block: 'start' })); await expect(page.locator('.agent-log')).toContainText('and 1 more'); } },
  { name: 'a04-agent-ends', go: async (page) => { await turn(page, 'agentsHere'); await atAgents(page); await button(page, 'End the key of Claude Code').click(); await expect(page.getByText('End the key of Claude Code?')).toBeVisible(); } },
  { name: 'a05-agent-add', go: async (page) => { await adding(page); } },
  { name: 'a06-agent-add-google', go: async (page) => { await google(page); const form = await adding(page); await expect(form.getByText('From 1 February 2027')).toBeVisible(); } },
  { name: 'a07-agent-add-missing', go: async (page) => { const form = await adding(page); await form.getByRole('button', { name: 'Make a key' }).click(); await expect(form.getByRole('alert')).toHaveText('Give it a name.'); } },
  { name: 'a08-key-claude-code', go: (page) => withKey(page, 'Claude Code') },
  { name: 'a09-key-codex', go: (page) => withKey(page, 'Codex') },
  { name: 'a10-key-cursor', go: (page) => withKey(page, 'Cursor') },
  { name: 'a11-key-another', go: async (page) => { await withKey(page, 'My helper'); await page.getByText('Another', { exact: true }).click(); await expect(page.getByRole('group', { name: 'Address', exact: true })).toBeVisible(); await button(page, 'Done').click(); await expect(page.getByRole('alert')).toContainText('You have not copied the key.'); } },
  { name: 'a12-asks-in-list', go: async (page) => { await asked(page); await expect(row(page, 'proof')).toContainText('Claude Code asks: Says yes to Friday'); } },
  { name: 'a13-asks-in-thread', go: async (page) => { await asked(page); await openRow(page, 'proof'); await expect(page.getByRole('group', { name: 'Claude Code asks you' })).toBeVisible(); } },
  { name: 'a14-asks-in-draft', go: async (page) => { await asked(page); await openRow(page, 'proof'); await button(page, 'Read the draft').click(); await expect(page.locator('.defty-draft')).toContainText('Claude Code asks you to send this.'); } },
  { name: 'a15-asks-in-drafts', go: async (page) => { await turn(page, 'draftBy', null, 'Claude Code', 'Dear Felix,\n\nhere is the list.', 'The list you wanted by Friday.', 'The list for March'); await goTo(page, 'Drafts'); await expect(page.locator('.row').first()).toContainText('Claude Code asks: The list you wanted'); } },
  { name: 'a16-asks-counted', go: async (page) => { await asked(page); await turn(page, 'draftBy', null, 'Codex', 'Hello', 'A short hello.', 'Hello'); if (isPhone(page)) await button(page, 'Places').click(); else await button(page, /places and mailboxes/).click(); await expect(page.getByRole('dialog').getByRole('button', { name: /^Drafts 2 to send/ })).toBeVisible(); } },
];
