/**
 * A program beside the page that has a key, as anybody could write one: a small MCP client, which asks a fixed list of things at `/mcp`. No assistant runs here, so nothing in it decides anything.
 * Its page shows each question and each answer word for word, without the envelope that the protocol puts around them.
 */
import { randomUUID } from 'node:crypto';
import type { Browser } from '@playwright/test';
import { Assistant } from '../help/agent.ts';
import { Hand } from './hand.ts';
import { showProgram } from './window.ts';
import { DESK } from './world.ts';

type Told = { ok: boolean; /** What it is told, word for word. */ words: string; value: any };
export class Program {
  readonly hand: Hand; readonly name: string; agent: Assistant | null = null; #before: string[] = [];
  private constructor(hand: Hand, name: string) { this.hand = hand; this.name = name; }
  static async open(browser: Browser, name: string, width = 640): Promise<Program> {
    const context = await browser.newContext({ ...DESK, viewport: { width, height: DESK.viewport!.height } }), one = new Program(new Hand(await context.newPage()), name);
    await one.#show('It has no key yet', '', null);
    return one;
  }
  #show(title: string, asks: string, told: Parameters<typeof showProgram>[1]['told']): Promise<void> {
    return showProgram(this.hand.page, { name: this.name, about: 'A small program beside Email. It asks a fixed list of things, and no assistant runs in it.', before: this.#before.slice(-6), title, asks, told });
  }
  /** Takes the address and the key out of the line that was copied in Email, for whichever program that line is meant. */
  async paste(line: string): Promise<void> {
    const url = /https?:\/\/[^\s"]+(?=\/mcp)/.exec(line)?.[0], key = /Bearer (ea_[\w-]+)/.exec(line)?.[1];
    if (!url || !key) throw new Error('there is no address or no key in this line');
    this.agent = new Assistant(url, key);
    await this.#show(`It has the address ${url}/mcp and the key out of that line`, '', null);
  }
  /** Asks one thing. `marks`: the words of the answer that this is about. `quick`: one of several that are alike. */
  async ask(title: string, tool: string, given: Record<string, unknown> = {}, marks: string[] | ((told: Told) => string[]) = [], quick = false): Promise<Told> {
    const asks = `${tool} ${JSON.stringify(given)}`;
    await this.#show(title, asks, null);
    const { body } = await this.agent!.say('tools/call', { name: tool, arguments: given }), told = answerOf(body);
    await this.hand.page.waitForTimeout(quick ? 200 : 700);
    await this.#show(title, asks, { ...told, marks: Array.isArray(marks) ? marks : marks(told) });
    // There is something to read, and more of it in a long answer.
    await this.hand.page.waitForTimeout(quick ? 600 : told.words.length > 1500 ? 2500 : 1200);
    this.#before.push(`${told.ok ? '✓' : '✕'} ${title}`);
    return told;
  }
  /** Asks which tools there are. The answer describes each at length, so only their names are shown. */
  async tools(title: string): Promise<string[]> {
    const { body } = await this.agent!.say('tools/list'), told = answerOf(body), names = told.ok ? (body.result.tools as { name: string }[]).map((one) => one.name) : [];
    await this.#show(title, 'tools/list', told.ok ? { ok: true, words: names.join('\n'), marks: [], note: `The names of all ${names.length} tools. What each does stands in the answer too, and is left out here.` } : { ...told, marks: [] });
    this.#before.push(`${told.ok ? '✓' : '✕'} ${title}`);
    return names;
  }
  async close(): Promise<void> { await this.hand.page.context().close(); }
}
const answerOf = (body: any): Told => {
  if (body.error) return { ok: false, words: body.error.message, value: null };
  const { isError = false, content, structuredContent: value = null } = body.result;
  return { ok: !isError, words: content?.[0]?.text ?? '', value };
};
export { randomUUID as newKey };
