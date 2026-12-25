/// <reference types="node" />
/** The rules of axe on a page, put into it once, however often they are asked. The frame of a mail runs no script, so axe cannot look into it. */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Frame, Page } from '@playwright/test';
import type { AxeResults, RunOptions } from 'axe-core';

type Axe = { run: (context: unknown, options: RunOptions) => Promise<AxeResults>; runPartial: (context: unknown, options: RunOptions) => Promise<unknown>; finishRun: (all: unknown[], options: RunOptions) => Promise<AxeResults>; utils: { getFrameContexts: (context: unknown, options: RunOptions) => Inner[]; shadowSelect: (selector: unknown) => Element | null } };
type Inner = { frameSelector: unknown; frameContext: unknown };
const source = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const ALL: RunOptions = { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'], resultTypes: ['violations'], preload: false };
/** Another set of colours changes nothing else. */
const COLOURS: RunOptions = { ...ALL, runOnly: { type: 'rule', values: ['color-contrast', 'link-in-text-block'] } };

/** After the first six of its kind a row of the list says nothing new, and it stands beside most states. */
const SAME = [`.row[data-row]${' ~ .row[data-row]'.repeat(6)}`];
/** Whether anything in this frame can answer. */
const runs = (frame: Frame) => frame.evaluate(() => { let ran = false; const one = document.createElement('i'); one.addEventListener('axe', () => { ran = true; }); one.dispatchEvent(new Event('axe')); return ran; });
async function inside(frame: Frame, context: unknown, options: RunOptions): Promise<unknown[]> {
  if (!await frame.evaluate(() => 'axe' in window)) await frame.evaluate(source);
  const { part, inner } = await frame.evaluate(async ({ context, options }) => { const { axe } = window as unknown as { axe: Axe }, inner = axe.utils.getFrameContexts(context, options); return { part: await axe.runPartial(context, options), inner }; }, { context, options });
  const all = [part];
  for (const { frameSelector, frameContext } of inner) {
    const at = await frame.evaluateHandle((one) => (window as unknown as { axe: Axe }).axe.utils.shadowSelect(one), frameSelector), child = await at.asElement()?.contentFrame();
    all.push(...(child && await runs(child) ? await inside(child, frameContext, options) : [null]));
  }
  return all;
}
/** What is wrong, in words. */
export async function wrong(page: Page, what: 'all' | 'colours'): Promise<string[]> {
  const options = what === 'all' ? ALL : COLOURS, context = { include: [], exclude: [SAME] }, main = page.mainFrame();
  // Parts of several frames are put together from what each says of everything in it. One page alone is asked in one go, which is twice as fast.
  const alone = !(await Promise.all(page.frames().filter((one) => one !== main).map((one) => runs(one).catch(() => false)))).includes(true);
  if (alone && !await main.evaluate(() => 'axe' in window)) await main.evaluate(source);
  const { violations } = alone ? await main.evaluate(({ context, options }) => (window as unknown as { axe: Axe }).axe.run(context, options), { context, options: { ...options, iframes: false } })
    : await main.evaluate(({ parts, options }) => (window as unknown as { axe: Axe }).axe.finishRun(parts, options), { parts: await inside(main, context, options), options });
  return violations.map((one) => `${one.id}: ${one.help}\n   ${one.nodes.slice(0, 4).map((node) => `${node.target.join(' ')} ${[...node.any, ...node.all, ...node.none].map((x) => x.message).join('; ').slice(0, 160)}`).join('\n   ')}`);
}
