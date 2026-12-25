/** The window a person sees when they start Email: some lines of words, and a letter typed now and then. */
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface, type Interface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';

const WIDE = 86;
/** Long lines are broken between words. A line that is set in stays as it is: a path can hold spaces, and people copy it. */
export function wrap(text: string, indent = '  '): string {
  return text.split('\n').map((line) => {
    if (line.startsWith('  ')) return indent + line;
    const out: string[] = [];
    let now = indent;
    for (const word of line.split(' ')) { if (now.trim() && now.length + word.length > WIDE) { out.push(now.trimEnd()); now = indent; } now += `${word} `; }
    return [...out, now.trimEnd()].join('\n');
  }).join('\n');
}

/** Ends Email wherever it is typed, also in the middle of a question. */
export const QUIT = /^(q|quit|stop|exit)$/i;
const PROMPT = '  > ';
export class Window {
  readonly #out: Writable; readonly #lines: Interface;
  /** Whoever waits for an answer gets the next line. The others are commands. */
  #asked: ((line: string | null) => void) | null = null;
  #closed = false; #ended = false;
  onLine: (line: string) => void = () => {};
  /** Nobody can type here any more. */
  onOver: () => void = () => {};
  constructor(input: Readable = process.stdin, out: Writable = process.stdout) {
    this.#out = out;
    // The window may be gone while something is still said.
    out.on('error', () => {});
    this.#lines = createInterface({ input, terminal: false });
    this.#lines.on('line', (line) => { const one = this.#asked; this.#asked = null; const quit = QUIT.test(line.trim()); if (one) one(quit ? null : line.trim()); if (!one || quit) this.onLine(line.trim()); });
    this.#lines.on('close', () => { this.#closed = true; this.end(); this.onOver(); });
  }
  /** Nobody can type here. */
  get over(): boolean { return this.#closed || this.#ended; }
  /** A question stands, and nothing goes on before it is answered. */
  get asks(): boolean { return this.#asked !== null; }
  /** What is said while a question stands comes before the place for the answer. */
  say(text = ''): void { this.#out.write(`${this.#asked ? '\n' : ''}${wrap(text)}\n${this.#asked ? PROMPT : ''}`); }
  /** Null when nobody answers. */
  ask(text: string): Promise<string | null> {
    this.say(text);
    if (this.over) return Promise.resolve(null);
    this.#out.write(PROMPT);
    return new Promise((done) => { this.#asked = done; });
  }
  /** Null: neither a yes nor a no came. */
  async yes(text: string): Promise<boolean | null> { const answer = await this.ask(`${text} (yes or no)`) ?? ''; return /^y(es)?$/i.test(answer) ? true : /^no?$/i.test(answer) ? false : null; }
  /** From now on every question is answered with nothing, also the one that stands. */
  end(): void { this.#ended = true; this.drop(); }
  /** The question that stands is answered with nothing: something else cannot wait for the person. */
  drop(): void { const one = this.#asked; this.#asked = null; one?.(null); }
  /** After the end there is one more thing to ask. */
  again(): void { this.#ended = false; }
  close(): void { this.#lines.close(); }
}

/** A path as it comes when somebody types it, copies it from the window of a folder, or pulls a file into this one. */
export function typedPath(typed: string): string {
  let text = typed.trim().replace(/^& /, '').replace(/^(["'])(.*)\1$/, '$2');
  if (process.platform !== 'win32' && !existsSync(text)) text = text.replace(/\\(.)/g, '$1');
  return resolve(text.replace(/^~(?=[/\\]|$)/, () => homedir()));
}
export const dayOf = (at: number | null) => (at === null ? 'none yet' : new Date(at).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' }));
/** The folder on a disk that holds the backups of every installation. */
export const mailFolder = (chosen: string) => /^(.*[\\/]Email backup)([\\/].*)?$/.exec(chosen)?.[1] ?? join(chosen, 'Email backup');
