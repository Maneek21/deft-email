/** What the settings say about agents: which rights go together, the words for them, the lines to paste, and one line for what was done in one go. */
import { expect, test } from 'vitest';
import { TOOLS } from '../../../server/agents/tools.ts';
import { AgentDid } from '../../../shared/api.ts';
import { chosen, linesOf, onlyHere, rightsOf, RIGHTS, saysOf, waysOf, type Did, type May } from './words.ts';

const KEY = 'ea_made-up', ADDRESS = 'https://mail.saltmarsh.example/mcp';
const did = (id: string, more: Partial<Did> = {}): Did => ({ id, agent: 'Codex', what: 'archive', thread: `t${id}`, subject: `Mail ${id}`, draft: null, at: 1, action: { id: 'a1', until: 9, undone: false, threads: 1 }, tried: null, ...more });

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
  const other = { id: 'a2', until: 9, undone: false, threads: 1 }, lines = linesOf([did('1'), did('2'), did('3', { what: 'label' }), did('4', { action: other }), did('5', { what: 'read', action: null }), did('6', { what: 'read', action: null })]);
  expect(lines.map((line) => line.all.map((one) => one.id).join(''))).toEqual(['12', '3', '4', '5', '6']);
});
test('one press is one line with the whole number, also while a part of it stands on a page that is not here yet', () => {
  const action = { id: 'a1', until: 9, undone: false, threads: 60 }, [line] = linesOf(Array.from({ length: 50 }, (_, i) => did(String(i), { action })));
  expect([line!.all.length, line!.n]).toEqual([50, 60]);
  expect(linesOf([did('1')])[0]!.n).toBe(1);
});
test('what was refused is said in plain words for every tool and every reason', () => {
  const says = (tool: string, why: 'right' | 'closed' | 'theirs' | 'stays') => saysOf({ what: 'refused', thread: null, tried: { tool, why } });
  expect([says('read_thread', 'closed'), says('write_draft', 'right'), says('change_draft', 'theirs'), says('file_threads', 'stays'), says('write_draft', 'theirs'), says('undo', 'stays')]).toEqual(['tried to read a thread it may not open.', 'tried to write a draft. Its key does not allow that.', 'tried to change a draft that is yours by now.', 'tried to sort threads. Some stayed as they were.', 'tried to write an answer where there is one already.', 'tried to take something back. Not all of it could be.']);
  for (const { name } of TOOLS) for (const why of ['right', 'closed'] as const) { expect(says(name, why), name).toMatch(/^tried to [a-z ]+\.( Its key does not allow that\.)?$/); expect(says(name, why), name).not.toMatch(/do something|open something/); }
  expect(says('a_new_one', 'closed')).toBe('tried to open something it may not open.');
});
