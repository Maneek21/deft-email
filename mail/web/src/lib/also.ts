/** What else people call the commands: the words of the programs that they come from. And the commands that Ctrl K offers only to somebody who looks for them. It comes with the windows. */
import type { Command } from './commands.ts';
import { framed, mail, sends, set, type SetPart } from './store.ts';

export const ALSO: Record<string, string> = {
  archive: 'done file away', snooze: 'later remind', remind: 'follow up nudge', star: 'flag important pin', label: 'tag category folder', move: 'folder file', read: 'seen', unread: 'not read', spam: 'junk report phishing', delete: 'trash bin remove', rule: 'rules filter filters automatic', undo: 'take back',
  new: 'compose write email mail', reply: 'answer', replyall: 'answer everybody', forward: 'pass on', defty: 'ai assistant draft summary', task: 'todo to-do assign hand over delegate', save: 'wiki page document', event: 'calendar meeting appointment', note: 'comment internal team', details: 'sidebar contact panel',
  search: 'find look for', check: 'refresh sync fetch receive', dark: 'theme colors colours night mode', away: 'vacation automatic reply autoreply holiday absence', settings: 'preferences options account', help: 'keys hotkeys', all: 'select', select: 'select', 'all-unread': 'select',
  'go-starred': 'flagged', 'go-waiting': 'follow up', 'go-scheduled': 'outbox send later', 'go-spam': 'junk', 'go-bin': 'trash deleted', 'box-all': 'accounts unified',
  'set-boxes': 'account share team alias blocked addresses disconnect', signature: 'footer', 'set-rules': 'filter filters', 'set-replies': 'templates canned snippets quick parts', 'set-agents': 'ai assistant key', 'set-here': 'notifications notices install app default', 'set-ways': 'undo send pictures images colors colours notifications', 'set-server': 'backup server health admin restore version', connect: 'add account another', labels: 'new rename delete label folder manage', 'sign-out': 'log out logout leave',
};
const settings = (id: string, name: string, at: SetPart): Command => ({ id, name, note: 'Settings', keys: [], group: 'Go to', run: () => set({ setup: at }) });
const manages = () => Boolean(mail.me?.mailboxes.some((one) => one.may === 'manage'));
const isAdmin = () => mail.me?.role === 'owner' || mail.me?.role === 'admin';
/** They stand in the settings, where most people look for them once. */
export const seldom = (): Command[] => [
  // Only what stands there for this person.
  ...(manages() ? [{ id: 'away', name: 'Out of office', keys: [], group: 'Go to' as const, run: () => set({ overlay: { kind: 'away' } }) }, { id: 'rule', name: 'Make a rule', keys: [], group: 'Go to' as const, run: () => set({ overlay: { kind: 'rule' } }) }] : []),
  ...(manages() ? [settings('signature', 'Signature', 'boxes')] : []), ...(manages() ? [settings('set-rules', 'Rules', 'rules')] : []), ...(mail.me?.mailboxes.some(sends) || mail.replies?.length ? [settings('set-replies', 'Saved replies', 'replies')] : []), settings('set-boxes', 'Mailboxes', 'boxes'), settings('set-ways', 'Preferences', 'ways'), ...(manages() ? [settings('set-agents', 'Agents', 'agents')] : []), ...(isAdmin() ? [settings('set-server', 'Backup and server', 'server')] : []), ...(framed ? [] : [settings('set-here', 'This device', 'here')]),
  { id: 'connect', name: 'Connect a mailbox', keys: [], group: 'Go to', run: () => set({ setup: 'connect' }) },
  ...(mail.me?.mailboxes.some((one) => one.may !== 'read') ? [{ id: 'labels', name: 'Change labels and folders', keys: [], group: 'Go to' as const, run: () => set({ overlay: { kind: 'labels' } }) }] : []),
  { id: 'sign-out', name: 'Sign out', keys: [], group: 'Go to', run: () => set({ overlay: { kind: 'sign-out' } }) },
];

const PARTS = /[^\p{L}\p{N}]+/u, low = (text: string) => text.toLowerCase().split(PARTS).filter(Boolean);
/** How well a command answers what was typed, and null when it does not: each word has to begin one of its own, or be more than one of it. First come those whose name begins like it, then those with the words in the name, and then what others call it. */
export function fits(typed: string, name: string, more: string, id: string): number | null {
  const words = low(typed), own = low(name), all = [...own, ...low(more), ...low(ALSO[id] ?? '')], begins = (some: string[]) => words.every((word) => some.some((one) => one.startsWith(word) || `${one}s` === word));
  return !words.length || !begins(all) ? null : name.toLowerCase().startsWith(typed.trim().toLowerCase()) ? 0 : begins(own) ? 1 : 2;
}
