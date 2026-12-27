/**
 * One part of the story. A step does what a person does, looks whether what it says is true, and only then is a picture taken of it. What is not true is written down, gets no picture, and the story goes on.
 * A film is made of what the browser itself paints: every picture it draws is kept with its time, and at the end they are joined, with a bar under them that names the step. So nothing of the film stands in the page.
 */
import { execFile } from 'node:child_process';
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, type Browser, type Page } from '@playwright/test';
import type { Hand } from './hand.ts';

const run = promisify(execFile);
export const OUT = join(import.meta.dirname, '../../test-results/evidence');
/** What a film may be: long enough to see it, short enough to watch it, and small enough to pass on. */
export const LIMITS = { shortest: 30, longest: 120, bytes: 10_000_000 };
const HOLD = 1500, BAR = 56, EVERY = 3;

export type Check = { step: string; says: string; ok: boolean; error?: string };
export type Picture = { file: string; step: string; shows: string[] };
export type PartFile = { part: string; title: string; node: string; browser: string; checks: Check[]; pictures: Picture[]; film: { file: string; sheet: string; seconds: number; bytes: number; steps: { name: string; at: number }[] } | null };
export type See = (says: string, look: () => unknown) => Promise<void>;
/** Its check has said already what is wrong. */
class Untrue extends Error {}
/** One line, without colours and without what Playwright tried. */
const short = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\u001b\[\d+m/g, '').split(/\nCall log:/)[0]!.replace(/\s+/g, ' ').trim().slice(0, 600);

export class Part {
  readonly name: string; readonly title: string; readonly browser: Browser; readonly dir: string;
  readonly checks: Check[] = []; readonly pictures: Picture[] = [];
  /** The one whose page is in the pictures. */
  page!: Page;
  constructor(name: string, title: string, browser: Browser) {
    this.name = name; this.title = title; this.browser = browser; this.dir = join(OUT, name);
    rmSync(this.dir, { recursive: true, force: true });
    for (const one of ['pictures', 'videos', 'sheets', 'frames']) mkdirSync(join(this.dir, one), { recursive: true });
  }
  /** `picture`: the name of the picture that shows how it stands at the end of the step. */
  async step(name: string, work: (see: See) => Promise<void>, picture?: string, page = (): Page => this.page): Promise<void> {
    const shows: string[] = [];
    this.begins(name);
    const see: See = async (says, look) => {
      try { if (await look() === false) throw new Error('it is not so'); } catch (error) { this.checks.push({ step: name, says, ok: false, error: short(error) }); throw new Untrue(says); }
      this.checks.push({ step: name, says, ok: true });
      shows.push(says);
    };
    try { await work(see); } catch (error) {
      if (!(error instanceof Untrue)) this.checks.push({ step: name, says: 'the step can be done', ok: false, error: short(error) });
      return;
    }
    await this.holds();
    if (!picture) return;
    if (!shows.length) throw new Error(`the picture ${picture} has no check that says what it shows`);
    const file = `${String(this.pictures.length + 1).padStart(2, '0')}-${picture}.png`;
    await page().screenshot({ path: join(this.dir, 'pictures', file) });
    this.pictures.push({ file, step: name, shows });
  }
  protected begins(_name: string): void {}
  /** What moves has come to its end. */
  protected async holds(): Promise<void> { await new Promise((go) => setTimeout(go, 400)); }
  /** Listens to what goes wrong in the page without a word on it. Of a request that was refused or lost the browser speaks by itself. */
  hear(page: Page): void {
    page.on('pageerror', (error) => this.#wrong.push(String(error.stack ?? error)));
    page.on('console', (line) => { if (line.type() === 'error' && !/Failed to load resource/.test(line.text())) this.#wrong.push(line.text()); });
  }
  readonly #wrong: string[] = [];
  protected say(step: string, says: string, ok: boolean, error?: string): void { this.checks.push({ step, says, ok, ...(ok || error === undefined ? {} : { error }) }); }
  /** Writes down what was seen. `broken`: what stopped the story before its end. */
  async end(broken?: unknown): Promise<void> {
    if (broken) this.say('The whole part', 'it comes to its end', false, short(broken));
    this.say('The whole part', 'no error in the console, apart from requests that were refused or lost', !this.#wrong.length, this.#wrong.join(' | ').slice(0, 1000));
    const film = await this.join().catch((error: unknown) => { this.say('The film', 'it can be put together', false, short(error)); return null; });
    rmSync(join(this.dir, 'frames'), { recursive: true, force: true });
    const all: PartFile = { part: this.name, title: this.title, node: process.version, browser: `Chromium ${this.browser.version()}`, checks: this.checks, pictures: this.pictures, film };
    writeFileSync(join(this.dir, 'part.json'), `${JSON.stringify(all, null, 2)}\n`);
    expect(this.checks.filter((one) => !one.ok)).toEqual([]);
  }
  protected async join(): Promise<PartFile['film']> { return null; }
}

type Size = { width: number; height: number };
type Frame = { at: number; file: string };
type Move = { at: number; x: number; y: number; ms: number };
/** The mouse and the finger, drawn into the film. A browser without a screen shows neither, and nothing is put into the page for them. */
const POINTER = { mouse: '<path d="M1 1 L1 22 L7 17 L10.5 27 L14.5 25.5 L11 16 L19.5 16 Z" fill="#fff" stroke="#000" stroke-width="1.8" stroke-linejoin="round"/>', finger: '<circle cx="24" cy="24" r="22" fill="#28244a" fill-opacity=".3" stroke="#fff" stroke-opacity=".95" stroke-width="2.5"/>' };
/** One screen of a film. Another tab can come to its front. */
class Screen {
  readonly size: Size; readonly scale: number; readonly frames: Frame[] = []; readonly moves: Move[] = []; readonly touches: [number, number][] = [];
  readonly #dir: string; readonly #name: string; #page: Page | null = null;
  constructor(dir: string, name: string, size: Size, scale: number) { this.#dir = dir; this.#name = name; this.size = size; this.scale = scale; }
  async show(page: Page): Promise<void> {
    await this.stop();
    this.#page = page;
    await page.bringToFront();
    const before = this.frames.length;
    await page.screencast.start({ size: this.size, quality: 92, onFrame: ({ data, timestamp: at }) => { const file = join(this.#dir, `${this.#name}-${at.toFixed(3)}.jpg`); writeFileSync(file, data); this.frames.push({ at, file }); } });
    await expect.poll(() => this.frames.length).toBeGreaterThan(before);
  }
  /** The mouse or the finger goes there in so many milliseconds. */
  async point(x: number, y: number, ms = 280): Promise<void> { this.moves.push({ at: Date.now(), x, y, ms }); await new Promise((go) => setTimeout(go, ms)); }
  /** A finger is seen only while it touches. */
  async down(x: number, y: number): Promise<void> { await this.point(x, y, 1); this.touches.push([Date.now(), Infinity]); }
  up(): void { const last = this.touches.at(-1); if (last) last[1] = Date.now() + 150; }
  async stop(): Promise<void> { await this.#page?.screencast.stop(); this.#page = null; }
}

export class Film extends Part {
  /** What stands at the right of the bar from the next step on. */
  aside = this.title;
  readonly screens: Screen[] = []; readonly #steps: { name: string; at: number; aside: string }[] = []; #begin = 0; #end = 0;
  /** One page, or two beside each other. */
  async open(...hands: Hand[]): Promise<void> {
    this.page = hands[0]!.page;
    for (const hand of hands) {
      const { page } = hand, size = page.viewportSize()!, scale = hand.touch ? 1.5 : 1, screen = new Screen(join(this.dir, 'frames'), `screen-${this.screens.length}`, scale === 1 ? size : { width: Math.round(size.width * scale / 2) * 2, height: Math.round(size.height * scale / 2) * 2 }, scale);
      this.screens.push(screen);
      hand.screen = screen;
      await screen.show(page);
    }
    this.#begin = Date.now();
  }
  /** Another tab comes to the front of this screen, as when a person changes tabs. */
  async front(page: Page, screen = 0): Promise<void> { if (screen === 0) this.page = page; await this.screens[screen]!.show(page); }
  /** The film ends here, a moment after its last step. */
  async finish(): Promise<void> { await this.holds(); this.#end = Date.now(); for (const screen of this.screens) await screen.stop(); }
  protected override begins(name: string): void { this.#steps.push({ name: `${this.#steps.length + 1}. ${name}`, at: (Date.now() - this.#begin) / 1000, aside: this.aside }); }
  protected override async holds(): Promise<void> { await new Promise((go) => setTimeout(go, HOLD)); }
  protected override async join(): Promise<PartFile['film']> {
    if (!this.screens.length) return null;
    const end = this.#end || Date.now();
    const wide = this.screens.reduce((sum, { size }) => sum + size.width, 0), inputs: string[] = [], list = (name: string, all: Frame[]) => {
      // What stood there when the film begins is its first picture.
      const from = Math.max(0, all.findLastIndex((one) => one.at <= this.#begin)), some = all.slice(from).map((one, i) => ({ ...one, at: i ? one.at : this.#begin }));
      const lines = some.flatMap((one, i) => [`file '${one.file}'`, `duration ${(Math.max(1, (some[i + 1]?.at ?? end) - one.at) / 1000).toFixed(4)}`]), file = join(this.dir, 'frames', `${name}.txt`);
      writeFileSync(file, `ffconcat version 1.0\n${[...lines, `file '${some.at(-1)!.file}'`].join('\n')}\n`);
      inputs.push('-f', 'concat', '-safe', '0', '-i', file);
    };
    for (const [i, screen] of this.screens.entries()) list(`screen-${i}`, screen.frames);
    list('bar', await this.#bars(wide));
    const file = `${this.name}.webm`, path = join(this.dir, 'videos', file), n = this.screens.length, when = (at: number) => Math.max(0, (at - this.#begin) / 1000).toFixed(3);
    const pointers = await this.#draw(Object.entries(POINTER).map(([name, shape]) => ({ name, width: 48, height: 48, html: `<svg width="48" height="48">${shape}</svg>` })));
    for (const { touches } of this.screens) inputs.push('-loop', '1', '-r', '20', '-i', pointers[touches.length ? 1 : 0]!);
    const parts = this.screens.flatMap(({ size, scale, moves, touches }, i) => {
      // Where it is at a moment: where it began, and what each move before has added.
      const way = (of: 'x' | 'y', begin: number, off: number) => [`${begin - off}`, ...moves.map((one, k) => `(${((one[of] - (moves[k - 1]?.[of] ?? begin)) * scale).toFixed(1)})*clip((t-${when(one.at)})/${one.ms / 1000},0,1)`)].join('+'), off = touches.length ? 24 : 0;
      const seen = touches.length ? touches.map(([from, to]) => `between(t,${when(from)},${when(Math.min(to, end))})`).join('+') : '1';
      return [`[${i}:v]fps=20,scale=${size.width}:${size.height},setsar=1[p${i}]`, `[p${i}][${n + 1 + i}:v]overlay=x='${way('x', touches.length ? 0 : size.width * 0.55, off)}':y='${way('y', touches.length ? 0 : size.height * 0.6, off)}':enable='${seen}':shortest=1[s${i}]`];
    });
    const beside = n > 1 ? `${this.screens.map((_, i) => `[s${i}]`).join('')}hstack=inputs=${n}[all]` : '[s0]null[all]', graph = join(this.dir, 'frames', 'graph.txt');
    writeFileSync(graph, `${[...parts, beside, `[${n}:v]fps=20,scale=${wide}:${BAR},setsar=1[bar]`, '[all][bar]vstack=shortest=1,format=yuv420p[out]'].join(';\n')}\n`);
    await run('ffmpeg', ['-y', '-loglevel', 'error', ...inputs, '-filter_complex_script', graph, '-map', '[out]', '-t', String((end - this.#begin) / 1000), '-c:v', 'libvpx-vp9', '-crf', '33', '-b:v', '0', '-deadline', 'realtime', '-cpu-used', '5', '-row-mt', '1', '-threads', '4', path]);
    const seconds = Number((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path])).stdout), { size: bytes } = statSync(path);
    this.say('The film', `it is ${LIMITS.shortest} to ${LIMITS.longest} seconds long`, seconds >= LIMITS.shortest && seconds <= LIMITS.longest, `it is ${seconds.toFixed(1)} seconds long`);
    this.say('The film', `it is smaller than ${LIMITS.bytes / 1e6} MB`, bytes < LIMITS.bytes, `it has ${(bytes / 1e6).toFixed(1)} MB`);
    const across = wide < 700 ? 8 : wide > 1500 ? 4 : 5, down = Math.ceil(Math.ceil(seconds / EVERY) / across), sheet = `${this.name}.png`;
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-i', path, '-vf', `select='isnan(prev_selected_t)+gte(t-prev_selected_t,${EVERY})',scale=${Math.floor(2400 / across / 2) * 2}:-2,tile=${across}x${down}:padding=8:margin=8:color=white`, '-frames:v', '1', join(this.dir, 'sheets', sheet)]);
    return { file, sheet, seconds: Math.round(seconds * 10) / 10, bytes, steps: this.#steps.map(({ name, at }) => ({ name, at: Math.round(at * 10) / 10 })) };
  }
  /** One bar for each step. */
  async #bars(width: number): Promise<Frame[]> {
    const small = width < 700, safe = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const files = await this.#draw(this.#steps.map(({ name, aside }, i) => ({ name: `bar-${i}`, width, height: BAR, html: `<div style="height:${BAR}px;box-sizing:border-box;padding:0 24px;display:flex;align-items:center;justify-content:space-between;background:#26242e;color:#fff;font:600 ${small ? 21 : 24}px 'Liberation Sans',Arial,sans-serif;white-space:nowrap"><span>${safe(name)}</span>${small ? '' : `<span style="margin-left:32px;font-weight:400;font-size:18px;color:#b9b4cc">${safe(aside)}</span>`}</div>` })));
    return this.#steps.map(({ at }, i) => ({ at: i ? this.#begin + at * 1000 : this.#begin, file: files[i]! }));
  }
  /** Small pictures for the film, drawn by the same browser in a page of their own. */
  async #draw(all: { name: string; width: number; height: number; html: string }[]): Promise<string[]> {
    const page = await this.browser.newPage({ deviceScaleFactor: 1 }), files: string[] = [];
    for (const { name, width, height, html } of all) {
      const path = join(this.dir, 'frames', `${name}.png`);
      await page.setViewportSize({ width, height });
      await page.setContent(`<body style="margin:0;background:transparent">${html}</body>`);
      if (await page.evaluate('document.documentElement.scrollWidth > innerWidth')) this.say('The film', `the words under it have room (${name})`, false, 'they are longer than the bar');
      await page.screenshot({ path, omitBackground: true });
      files.push(path);
    }
    await page.close();
    return files;
  }
}

/** Makes a part, and writes it down whatever happens. */
export async function make<P extends Part>(part: P, story: (part: P) => Promise<void>): Promise<void> {
  let broken: unknown;
  try { await story(part); } catch (error) { broken = error; }
  await part.end(broken);
}
