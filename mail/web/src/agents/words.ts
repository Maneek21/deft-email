/** What the settings say about agents, in words and in lines to paste. No screen here. */
import type { Out } from '../data/routes.ts';

export type Agent = Out<'agents'>['agents'][number];
export type Did = Out<'agentLog'>['did'][number];
export type May = Agent['may'][number];

/** From the least to the most, with one sentence for each. */
export const RIGHTS: [May, string, string][] = [
  ['read', 'Read', 'It reads and searches all mail in these mailboxes, old and new.'],
  ['file', 'Sort and file', 'It archives, snoozes, stars and labels. You can undo that for an hour.'],
  ['draft', 'Write drafts', 'It writes drafts and asks you to send them. It reads your saved replies.'],
];
/** Whoever files has to see what there is. An agent that only drafts writes new mail and sees none. */
export function chosen(now: ReadonlySet<May>, one: May, on: boolean): Set<May> {
  const next = new Set(now);
  if (on) next.add(one); else next.delete(one);
  if (on && one === 'file') next.add('read');
  if (!on && one === 'read') next.delete('file');
  return next;
}
export const rightsOf = (may: May[]): string => { const all = RIGHTS.filter(([one]) => may.includes(one)).map(([one]) => ({ read: 'reads', file: 'sorts', draft: 'writes drafts' })[one]), said = all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0] ?? ''; return said.replace(/^./, (letter) => letter.toUpperCase()); };

/** What to paste for each program. The forms are those of its own guide. `where`: what is done with it. */
export type Way = { id: string; name: string; where: string; lines: { label: string; text: string }[]; guide: string | null };
export function waysOf(address: string, key: string): Way[] {
  return [
    { id: 'claude', name: 'Claude Code', where: 'Run this in a terminal.', lines: [{ label: 'Command', text: `claude mcp add --transport http --scope user email ${address} --header "Authorization: Bearer ${key}"` }], guide: 'https://code.claude.com/docs/en/mcp' },
    { id: 'codex', name: 'Codex', where: 'Put this at the end of the file ~/.codex/config.toml.', lines: [{ label: 'Lines', text: `[mcp_servers.email]\nurl = "${address}"\nhttp_headers = { Authorization = "Bearer ${key}" }` }], guide: 'https://developers.openai.com/codex/mcp' },
    { id: 'cursor', name: 'Cursor', where: 'Put this into the file ~/.cursor/mcp.json. If the file has servers already, add only the part “email”.', lines: [{ label: 'Lines', text: JSON.stringify({ mcpServers: { email: { url: address, headers: { Authorization: `Bearer ${key}` } } } }, null, 2) }], guide: 'https://cursor.com/docs/mcp' },
    { id: 'other', name: 'Another', where: 'For any program that speaks MCP over HTTP. The key goes into the header “Authorization”, behind the word “Bearer”.', lines: [{ label: 'Address', text: address }, { label: 'Key', text: key }], guide: null },
  ];
}
/** Whether only programs on this computer can find the server. */
export const onlyHere = (address: string): boolean => /^https?:\/\/(localhost|127(\.\d+){3}|\[::1\])(:\d+)?(\/|$)/.test(address);

// ── What they did ───────────────────────────────────────────────
/** `what` it did, and to how many threads at once. The names of the threads stand behind it. */
const DID: Record<Did['what'], string> = {
  list: 'looked through a list', search: 'searched your mail', read: 'read', 'read-file': 'read a file in', replies: 'read your saved replies', archive: 'archived', 'bring-back': 'brought back', snooze: 'snoozed', star: 'starred', unstar: 'took the star from', 'mark-read': 'marked as read', 'mark-unread': 'marked as unread',
  label: 'put a label on', unlabel: 'took a label from', group: 'moved to another group', undo: 'took back what it did to', draft: 'wrote a draft', 'change-draft': 'changed a draft', 'add-file': 'put a file into a draft', ask: 'asked you to send a draft',
};
const DRAFTED = new Set<Did['what']>(['draft', 'change-draft', 'add-file', 'ask']);
export const saysOf = ({ what, thread }: Pick<Did, 'what' | 'thread'>): string => `${DID[what]}${DRAFTED.has(what) && thread ? ' in' : ''}`;
/** What was done in one go is one line, however many threads it touched. */
export type Line = Did & { all: Did[] };
export function linesOf(did: Did[]): Line[] {
  const out: Line[] = [];
  for (const one of did) { const last = out.at(-1); if (last && one.action && last.action?.id === one.action.id && last.what === one.what) last.all.push(one); else out.push({ ...one, all: [one] }); }
  return out;
}

/** The terms of Google for programs that an assistant drives. They speak of Google's own API, which a mailbox of this kind uses. */
export const GOOGLE = 'https://workspace.google.com/terms/ai-tools/';
