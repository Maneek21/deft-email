/** An assistant with a key, as a program speaks today: one message, one answer, and every message says its version. What a tool gives is held against its own schema. */
import { isDeepStrictEqual } from 'node:util';
import { TOOLS } from '../../server/agents/tools.ts';

export const VERSION = '2026-07-28', META = 'io.modelcontextprotocol/';
export type Said = { status: number; headers: Headers; body: any };
export type Did = { ok: boolean; /** What it says, when it says no. */ text: string; value: any };

export class Assistant {
  readonly url: string; readonly key: string | null; #id = 0;
  constructor(url: string, key: string | null) { this.url = `${url}/mcp`; this.key = key; }

  /** Any request at all. */
  async raw(init: RequestInit): Promise<Said> {
    const answer = await fetch(this.url, { method: 'POST', ...init, headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(this.key ? { Authorization: `Bearer ${this.key}` } : {}), ...init.headers as Record<string, string> } }), text = await answer.text();
    return { status: answer.status, headers: answer.headers, body: text ? JSON.parse(text) : null };
  }
  say(method: string, params: Record<string, unknown> = {}, { headers = {}, meta = {}, id = ++this.#id }: { headers?: Record<string, string>; meta?: Record<string, unknown>; id?: unknown } = {}): Promise<Said> {
    const name: Record<string, string> = method === 'tools/call' ? { 'Mcp-Name': String(params.name) } : {};
    return this.raw({ body: JSON.stringify({ jsonrpc: '2.0', ...(id === null ? {} : { id }), method, params: { ...params, _meta: { [`${META}protocolVersion`]: VERSION, [`${META}clientInfo`]: { name: 'test', version: '1' }, [`${META}clientCapabilities`]: {}, ...meta } } }), headers: { 'MCP-Protocol-Version': VERSION, 'Mcp-Method': method, ...name, ...headers } });
  }
  async tools(): Promise<string[]> { return ((await this.say('tools/list')).body.result.tools as { name: string }[]).map((one) => one.name); }
  async does(name: string, given: Record<string, unknown> = {}): Promise<Did> {
    const { status, body } = await this.say('tools/call', { name, arguments: given });
    if (body.error) return { ok: false, text: `${status} ${body.error.code} ${body.error.message}`, value: null };
    const { isError = false, content, structuredContent: value } = body.result, text = content[0].text as string;
    if (isError) return { ok: false, text, value: null };
    if (!isDeepStrictEqual(TOOLS.find((one) => one.name === name)!.gives.parse(value), value)) throw new Error(`${name} gives something that is not in its schema`);
    if (!isDeepStrictEqual(JSON.parse(text), value)) throw new Error(`${name} says two different things`);
    return { ok: true, text, value };
  }
  /** The same, for what has to go well. */
  async must(name: string, given: Record<string, unknown> = {}): Promise<any> { const did = await this.does(name, given); if (!did.ok) throw new Error(`${name}: ${did.text}`); return did.value; }
}
