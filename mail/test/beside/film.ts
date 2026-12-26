/** One film of the way, with a bar under it that names each step. It is made of what the browser paints, so nothing of it stands in the page. A picture that stays longer than a moment is cut short, and while the way only waits nothing is filmed. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';

const SIZE = { width: 1440, height: 960 }, BAR = 56, LONGEST = 1800;
export class Film {
  readonly #dir: string; #page: Page | null = null; readonly #frames: { at: number; file: string }[] = []; readonly #steps: { name: string; at: number }[] = []; #rests = false;
  constructor(dir: string) { this.#dir = join(dir, 'frames'); rmSync(this.#dir, { recursive: true, force: true }); mkdirSync(this.#dir, { recursive: true }); }
  /** From now on this page is in the film. */
  async show(page: Page): Promise<void> {
    if (page === this.#page) return;
    await this.#stop();
    this.#page = page;
    await page.bringToFront();
    await page.screencast.start({ size: SIZE, quality: 85, onFrame: ({ data, timestamp: at }) => { if (this.#rests) return; const file = join(this.#dir, `${String(this.#frames.length).padStart(6, '0')}.jpg`); writeFileSync(file, data); this.#frames.push({ at, file }); } });
  }
  /** Something that takes minutes, in which nothing is to be seen. */
  async rest<T>(work: () => Promise<T>): Promise<T> { this.#rests = true; try { return await work(); } finally { this.#rests = false; } }
  step(name: string): void { this.#steps.push({ name, at: Date.now() }); }
  /** A page that was closed meanwhile has stopped already. */
  async #stop(): Promise<void> { await this.#page?.screencast.stop().catch(() => {}); }
  async save(path: string): Promise<void> {
    await this.#stop();
    const frames = this.#frames.sort((a, b) => a.at - b.at), lines: string[] = [], began: number[] = [];
    let time = 0;
    if (!frames.length) return;
    for (const [i, { at, file }] of frames.entries()) {
      while (began.length < this.#steps.length && this.#steps[began.length]!.at <= at) began.push(time);
      const lasts = Math.min(LONGEST, Math.max(1, (frames[i + 1]?.at ?? at + LONGEST) - at)) / 1000;
      lines.push(`file '${file}'`, `duration ${lasts.toFixed(3)}`);
      time += lasts;
    }
    const list = join(this.#dir, 'list.txt'), words = this.#steps.slice(0, began.length).map(({ name }, i) => {
      const file = join(this.#dir, `words-${i}.txt`);
      writeFileSync(file, `${i + 1}. ${name}`);
      return `drawtext=font=Sans:textfile='${file}':fontcolor=white:fontsize=24:x=24:y=${SIZE.height + 16}:enable='between(t,${began[i]!.toFixed(3)},${((began[i + 1] ?? time + 1) - 0.001).toFixed(3)})'`;
    });
    writeFileSync(list, `ffconcat version 1.0\n${lines.join('\n')}\nfile '${frames.at(-1)!.file}'\n`);
    const graph = join(this.#dir, 'graph.txt');
    writeFileSync(graph, [`fps=12`, `scale=${SIZE.width}:${SIZE.height}`, `pad=${SIZE.width}:${SIZE.height + BAR}:0:0:color=0x26242e`, ...words, 'format=yuv420p'].join(','));
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-filter_script:v', graph, '-c:v', 'libvpx-vp9', '-crf', '34', '-b:v', '0', '-deadline', 'realtime', '-cpu-used', '6', '-row-mt', '1', path], { stdio: 'inherit' });
    rmSync(this.#dir, { recursive: true, force: true });
    console.log(`the film has ${Math.round(time)} seconds and ${began.length} steps`);
  }
}
