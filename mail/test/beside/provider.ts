/**
 * An AI provider that is made up, for the walks beside a whole Deft. It speaks what Deft asks of an address of one's own that is like OpenAI's, and of an Ollama server.
 * It keeps every question it got, and answers what the walk has told it to. There is no model in it, and it asks nobody.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export type Question = {
  path: string; /** The key it came with. */ key: string | null; model: string; /** Every word that came, with what stands around them. */ raw: string;
  /** What Deft tells the model, what stands in the text that Email has sent along, and what the person wants. */ system: string; text: string; wish: string;
  /** Nobody waits for the answer any more: Deft has closed the line before there was one. */ gone: boolean; /** What it says that this question took. */ tokens: number;
};
/** `says`: a finished answer. `refuses`: the number it says no with. `cut`: the answer ends in the middle. `after`: none of it comes before this has happened. */
export type Does = { says: string; cut?: boolean; after?: Promise<void> } | { refuses: number; after?: Promise<void> } | 'nothing';
/** What an Ollama server says about a model that lies on it. */
const MODEL = { template: '{{ .Prompt }}', details: { format: 'gguf', family: 'llama' } as object | null, model_info: { 'general.architecture': 'llama', 'llama.context_length': 131_072 } };
/** As many as a real one would count, about. */
const count = (text: string) => Math.ceil(text.length / 4);

export class Provider {
  /** What Defty was asked by an app, one after the other. */
  readonly questions: Question[] = []; /** What else Deft wanted here. */ readonly others: string[] = [];
  does: Does = { says: 'Friday suits me.' };
  /** What is asked about the model of an Ollama server, before any words leave. */
  model: typeof MODEL & { remote_host?: string } = MODEL;
  readonly #server: Server;
  constructor() { this.#server = createServer((ask, answer) => { void this.#take(ask, answer).catch(() => { answer.destroy(); }); }); }
  /** `at`: the address of this machine that a container reaches, and no other. After `close` it can listen again. */
  listen(at: string, port: number): Promise<void> { return new Promise((done, fail) => { this.#server.once('error', fail).listen(port, at, () => { this.#server.off('error', fail); done(); }); }); }
  close(): Promise<void> { return new Promise((done) => { this.#server.close(() => done()); this.#server.closeAllConnections(); }); }

  async #take(ask: IncomingMessage, answer: ServerResponse): Promise<void> {
    const parts: Buffer[] = [];
    for await (const part of ask) parts.push(part as Buffer);
    const path = ask.url ?? '', raw = Buffer.concat(parts).toString('utf8'), say = (status: number, body: unknown) => { answer.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body)); };
    if (path === '/api/show') { this.others.push(path); say(200, this.model); return; }
    const body = (raw ? JSON.parse(raw) : {}) as { model?: string; messages?: { role: string; content: string }[] }, of = (role: string) => body.messages?.filter((one) => one.role === role).map((one) => one.content).join('\n') ?? '';
    const user = of('user'), [, text, wish] = /^<workspace_context>\n([\s\S]*)\n<\/workspace_context>\n\nUser request:\n([\s\S]*)$/.exec(user) ?? [];
    // Deft can have small things of its own for a model, like sorting what is said in the chat.
    if (!/^(\/v1\/chat\/completions|\/api\/chat)$/.test(path) || text === undefined || wish === undefined) { this.others.push(path); say(404, { error: { message: 'There is nothing here.' } }); return; }
    const one: Question = { path, key: ask.headers.authorization?.replace(/^Bearer /, '') ?? null, model: body.model ?? '', raw, system: of('system'), text, wish, gone: false, tokens: 0 };
    answer.on('close', () => { if (!answer.writableFinished) one.gone = true; });
    this.questions.push(one);
    const { does } = this;
    // The line stays open and nothing ever comes.
    if (does === 'nothing') return;
    await does.after;
    if (one.gone) return;
    if ('refuses' in does) { say(does.refuses, { error: { message: 'No.', type: 'invalid_request_error' } }); return; }
    const asked = count(raw), wrote = count(does.says);
    one.tokens = asked + wrote;
    say(200, path === '/api/chat' ? { model: body.model, message: { role: 'assistant', content: does.says }, done: true, done_reason: does.cut ? 'length' : 'stop', prompt_eval_count: asked, eval_count: wrote }
      : { id: 'made-up', object: 'chat.completion', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: does.says }, finish_reason: does.cut ? 'length' : 'stop' }], usage: { prompt_tokens: asked, completion_tokens: wrote, total_tokens: asked + wrote } });
  }
}
