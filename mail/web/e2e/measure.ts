/** Measured inside the page, from the time the browser gave the key to the moment the frame with the change was painted. */
import type { Page } from '@playwright/test';

export const at95 = (all: number[]) => [...all].sort((a, b) => a - b)[Math.ceil(all.length * 0.95) - 1]!;
export const say = (name: string, all: number[], limit: number) => { const sorted = [...all].sort((a, b) => a - b); console.log(`${name}: 95 of 100 within ${at95(all).toFixed(0)} ms (limit ${limit}), half within ${sorted[all.length >> 1]!.toFixed(0)}, slowest ${sorted.at(-1)!.toFixed(0)}, ${all.length} runs`); };

/** Watches for `done` from the press on, frame by frame, and says how long it took until it was painted. */
export async function press(page: Page, key: string, done: string): Promise<number> {
  await page.evaluate((test_) => {
    const is = new Function(`return (${test_})`) as () => boolean;
    Object.assign(window, { took: new Promise<number>((say_, no) => addEventListener('keydown', (event) => {
      setTimeout(() => no(new Error(`it did not come within 15 seconds: ${test_}`)), 15_000);
      const look = () => { if (!is()) return requestAnimationFrame(look); const channel = new MessageChannel(); channel.port1.onmessage = () => say_(performance.now() - event.timeStamp); channel.port2.postMessage(0); };
      requestAnimationFrame(look);
    }, { once: true, capture: true })) });
  }, done);
  await page.keyboard.press(key);
  return page.evaluate(() => (window as unknown as { took: Promise<number> }).took);
}
/** The row the keyboard is at, and the one below it. */
export const current = (page: Page) => page.evaluate(() => { const all = [...document.querySelectorAll<HTMLElement>('.row[data-row]')], here = all.findIndex((one) => one.dataset.current === 'true'); return { id: all[here]?.dataset.row, next: all.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[all.findIndex((one) => one.dataset.current === 'true') + 1]?.dataset.row }; });
/** From the start of the navigation to a list that shows rows and answers a key. */
export const usable = (page: Page) => page.evaluate(() => new Promise<number>((done) => { const look = () => { if (document.querySelector('.row[data-row]')) { const channel = new MessageChannel(); channel.port1.onmessage = () => done(performance.now()); channel.port2.postMessage(0); } else requestAnimationFrame(look); }; look(); }));
/** The files of the page and every answer take 50 ms longer, as they would from a server in the next country. `slower`: a machine so many times slower. */
export const far = async (page: Page, slower = 1) => {
  const client = await page.context().newCDPSession(page);
  await client.send('Network.enable');
  await client.send('Network.emulateNetworkConditions', { offline: false, latency: 50, downloadThroughput: -1, uploadThroughput: -1 });
  if (slower > 1) await client.send('Emulation.setCPUThrottlingRate', { rate: slower });
};
