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
export class Window {
  readonly #out: Writable; readonly #lines: Interface;
  /** Whoever waits for an answer gets the next line. The others are commands. */
  #asked: ((line: string | null) => void) | null = null;
  #over = false;
  onLine: (line: string) => void = () => {};
  constructor(input: Readable = process.stdin, out: Writable = process.stdout) {
    this.#out = out;
    // The window may be gone while something is still said.
    out.on('error', () => {});
    this.#lines = createInterface({ input, terminal: false });
    this.#lines.on('line', (line) => { const one = this.#asked; this.#asked = null; const quit = QUIT.test(line.trim()); if (one) one(quit ? null : line.trim()); if (!one || quit) this.onLine(line.trim()); });
    this.#lines.on('close', () => { this.#over = true; this.#asked?.(null); });
  }
  say(text = ''): void { this.#out.write(`${wrap(text)}\n`); }
  /** Null when nobody can answer. */
  ask(text: string): Promise<string | null> {
    this.say(text);
    if (this.#over) return Promise.resolve(null);
    this.#out.write('  > ');
    return new Promise((done) => { this.#asked = done; });
  }
  async yes(text: string): Promise<boolean> { return /^y(es)?$/i.test(await this.ask(`${text} (yes or no)`) ?? ''); }
  close(): void { this.#lines.close(); }
}

/** A path as it comes when somebody types it, copies it from the window of a folder, or pulls a file into this one. */
export function typedPath(typed: string): string {
  let text = typed.trim().replace(/^& /, '').replace(/^(["'])(.*)\1$/, '$2');
  if (process.platform !== 'win32' && !existsSync(text)) text = text.replace(/\\(.)/g, '$1');
  return resolve(text.replace(/^~(?=[/\\]|$)/, () => homedir()));
}
export const inWords = (at: number | null) => (at === null ? 'none yet' : new Date(at).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short' }));
export const mailFolder = (chosen: string) => (/[\\/]Email backup$/.test(chosen) ? chosen : join(chosen, 'Email backup'));
