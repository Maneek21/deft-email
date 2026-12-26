/** What the settings say about agents: which rights go together, the words for them, the lines to paste, and one line for what was done in one go. */
import { expect, test } from 'vitest';
import { AgentDid } from '../../../shared/api.ts';
import { chosen, linesOf, onlyHere, rightsOf, RIGHTS, saysOf, waysOf, type Did, type May } from './words.ts';

const KEY = 'ea_made-up', ADDRESS = 'https://mail.saltmarsh.example/mcp';
const did = (id: string, more: Partial<Did> = {}): Did => ({ id, agent: 'Codex', what: 'archive', thread: `t${id}`, subject: `Mail ${id}`, draft: null, at: 1, action: { id: 'a1', until: 9, undone: false }, ...more });

test('whoever sorts has to see what there is: the two go together, and drafts stand by themselves', () => {
  const all = (some: May[], one: May, on: boolean) => [...chosen(new Set(some), one, on)].sort().join(' ');
  expect([all([], 'file', true), all(['read', 'file', 'draft'], 'read', false), all([], 'draft', true), all(['read', 'draft'], 'draft', false)]).toEqual(['file read', 'draft', 'draft', 'read']);
});
test('what it may do is one short sentence', () => {
  expect([rightsOf(['read']), rightsOf(['draft', 'read']), rightsOf(['file', 'draft', 'read'])]).toEqual(['Reads', 'Reads and writes drafts', 'Reads, sorts and writes drafts']);
  // Nobody is told that it sends or deletes.
  expect(RIGHTS.map(([, , says]) => says).join(' ')).not.toMatch(/delete|it sends/i);
});
test('every line to paste is whole: the address and the key stand in it, and what is JSON can be read', () => {
  const ways = waysOf(ADDRESS, KEY), of = (id: string) => ways.find((one) => one.id === id)!;
  for (const one of ways) { const all = one.lines.map((line) => line.text).join('\n'); expect([one.id, all.includes(ADDRESS), all.includes(KEY)]).toEqual([one.id, true, true]); }
  expect(of('claude').lines[0]!.text).toBe(`claude mcp add --transport http --scope user email ${ADDRESS} --header "Authorization: Bearer ${KEY}"`);
  expect(of('codex').lines[0]!.text.split('\n')).toEqual(['[mcp_servers.email]', `url = "${ADDRESS}"`, `http_headers = { Authorization = "Bearer ${KEY}" }`]);
  expect(JSON.parse(of('cursor').lines[0]!.text)).toEqual({ mcpServers: { email: { url: ADDRESS, headers: { Authorization: `Bearer ${KEY}` } } } });
  // The key never stands in an address.
  for (const one of ways) for (const line of one.lines) for (const url of line.text.match(/https?:\/\/[^\s"]+/g) ?? []) expect(url).toBe(ADDRESS);
});
test('it says when only programs on this computer find the server', () => {
  expect(['http://localhost:5190/mcp', 'http://127.0.0.1:80/mcp', 'http://[::1]:80/mcp', ADDRESS, 'https://localhost.example/mcp'].map(onlyHere)).toEqual([true, true, true, false, false]);
});
test('each thing that can stand in the log has words, and what was done in one go is one line', () => {
  for (const what of AgentDid.options) expect(saysOf({ what, thread: 't' })).toMatch(/^[a-z]/);
  expect([saysOf({ what: 'draft', thread: 't' }), saysOf({ what: 'draft', thread: null })]).toEqual(['wrote a draft in', 'wrote a draft']);
  const other = { id: 'a2', until: 9, undone: false }, lines = linesOf([did('1'), did('2'), did('3', { what: 'label' }), did('4', { action: other }), did('5', { what: 'read', action: null }), did('6', { what: 'read', action: null })]);
  expect(lines.map((line) => line.all.map((one) => one.id).join(''))).toEqual(['12', '3', '4', '5', '6']);
});
