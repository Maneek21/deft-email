/** One film of the way, with a bar under it that names each step. It is made of what the browser paints, so nothing of it stands in the page. A picture that stays longer than a moment is cut short, and while the way only waits nothing is filmed. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

const LINE = 32, LONGEST = 1800;
/** `scale`: so many points of the film show one of the page, for a small screen. */
type Screen = { width: number; height: number; scale?: number };
export class Film {
  readonly #dir: string; readonly #screen: Screen; #page: Page | null = null; readonly #frames: { at: number; file: string }[] = []; readonly #steps: { name: string; at: number }[] = []; #rests = false;
  constructor(dir: string, screen: Screen = { width: 1440, height: 960 }) { this.#screen = screen; this.#dir = join(dir, 'frames'); rmSync(this.#dir, { recursive: true, force: true }); mkdirSync(this.#dir, { recursive: true }); }
  /** From now on this page is in the film. */
  async show(page: Page): Promise<void> {
    if (page === this.#page) return;
    await this.#stop();
    this.#page = page;
    await page.bringToFront();
    const { width, height, scale = 1 } = this.#screen;
    await page.screencast.start({ size: { width: width * scale, height: height * scale }, quality: 85, onFrame: ({ data, timestamp: at }) => { if (this.#rests) return; const file = join(this.#dir, `${String(this.#frames.length).padStart(6, '0')}.jpg`); writeFileSync(file, data); this.#frames.push({ at, file }); } });
  }
  /** Something that takes minutes, in which nothing is to be seen. */
  async rest<T>(work: () => Promise<T>): Promise<T> {
    this.#rests = true;
    try { return await work(); } finally {
      this.#rests = false;
      // The browser paints nothing new for a page that stands still by now.
      const file = join(this.#dir, `${String(this.#frames.length).padStart(6, '0')}.jpg`);
      await this.#page?.screenshot({ path: file, type: 'jpeg', quality: 85 }).then(() => { this.#frames.push({ at: Date.now(), file }); }, () => {});
    }
  }
  /** Its words stand under what is there already, before anything moves. */
  step(name: string): void {
    const at = Date.now(), last = this.#frames.at(-1);
    this.#steps.push({ name, at });
    if (last) this.#frames.push({ at, file: last.file });
  }
  /** A page that was closed meanwhile has stopped already. */
  async #stop(): Promise<void> { await this.#page?.screencast.stop().catch(() => {}); }
  /** Gives how many seconds it has. */
  async save(path: string): Promise<number> {
    await this.#stop();
    const { width, height, scale = 1 } = this.#screen, wide = width * scale, high = height * scale, room = Math.floor((wide - 48) / 13.5);
    const frames = this.#frames.sort((a, b) => a.at - b.at), lines: string[] = [], began: number[] = [];
    let time = 0;
    if (!frames.length) return 0;
    for (const [i, { at, file }] of frames.entries()) {
      while (began.length < this.#steps.length && this.#steps[began.length]!.at <= at) began.push(time);
      const lasts = Math.min(LONGEST, Math.max(1, (frames[i + 1]?.at ?? at + LONGEST) - at)) / 1000;
      lines.push(`file '${file}'`, `duration ${lasts.toFixed(3)}`);
      time += lasts;
    }
    // What is too long for one line goes on in the next.
    const said = this.#steps.slice(0, began.length).map(({ name }, i) => `${i + 1}. ${name}`.split(' ').reduce<string[]>((all, word) => { const last = all.at(-1); if (last !== undefined && last.length + word.length < room) all[all.length - 1] = `${last} ${word}`; else all.push(word); return all; }, []));
    const bar = 24 + LINE * Math.max(1, ...said.map((one) => one.length));
    const list = join(this.#dir, 'list.txt'), words = said.map((lines, i) => {
      const file = join(this.#dir, `words-${i}.txt`);
      writeFileSync(file, lines.join('\n'));
      return `drawtext=font=Sans:textfile='${file}':fontcolor=white:fontsize=24:line_spacing=${LINE - 28}:x=24:y=${high + 16}:enable='between(t,${began[i]!.toFixed(3)},${((began[i + 1] ?? time + 1) - 0.001).toFixed(3)})'`;
    });
    writeFileSync(list, `ffconcat version 1.0\n${lines.join('\n')}\nfile '${frames.at(-1)!.file}'\n`);
    const graph = join(this.#dir, 'graph.txt');
    writeFileSync(graph, [`fps=12`, `scale=${wide}:${high}`, `pad=${wide}:${high + bar}:0:0:color=0x26242e`, ...words, 'format=yuv420p'].join(','));
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-filter_script:v', graph, '-c:v', 'libvpx-vp9', '-crf', '34', '-b:v', '0', '-deadline', 'realtime', '-cpu-used', '6', '-row-mt', '1', path], { stdio: 'inherit' });
    rmSync(this.#dir, { recursive: true, force: true });
    console.log(`the film has ${Math.round(time)} seconds and ${began.length} steps`);
    return time;
  }
}
