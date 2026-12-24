// How long the two things a person does all day take: opening a thread, and moving through a long list.
// Times are from the key or click to the next painted frame, in headless Chromium, with and without a four times slower processor.
import { chromium, DESK, open } from './page.mjs';
const ROWS = Number(process.argv[2] ?? 5000);
const at = (list, share) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * share))].toFixed(1);
const say = (name, list) => console.log(`${name}: median ${at(list, 0.5)} ms, 95% ${at(list, 0.95)} ms, worst ${at(list, 1)} ms (${list.length})`);
const browser = await chromium.launch();
for (const slower of [1, 4]) {
  const { page, close } = await open(browser, DESK, `rows=${ROWS}`);
  const cdp = await page.context().newCDPSession(page); if (slower > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: slower });
  const result = await page.evaluate(async (part) => {
    const frame = () => new Promise((done) => requestAnimationFrame(() => { const channel = new MessageChannel(); channel.port1.onmessage = () => done(performance.now()); channel.port2.postMessage(0); }));
    const key = (name) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    const title = () => document.querySelector('.thread .place-title')?.textContent;
    await frame();
    const opening = [], ids = ['home', 'proof', 'lead', 'gutter', 'po', 'walk', 'ravi', 'labels'];
    for (let round = 0; round < 5 / part; round++) for (const id of ids) {
      const row = document.querySelector(`[data-row="${id}"] [data-main]`); if (!row) { document.querySelector('.rows').scrollTop = 0; await frame(); continue; }
      const want = row.querySelector('.row-subject').firstChild.textContent, start = performance.now(); row.click(); let end = await frame(); while (title() !== want) end = await frame(); opening.push(end - start); await new Promise((r) => setTimeout(r, 30));
    }
    const moving = [];
    for (let i = 0; i < 300 / part; i++) { const start = performance.now(); key('j'); moving.push(await frame() - start); }
    // The whole list, top to bottom, a thousand pixels in every frame: how long each frame takes, and how many rows exist at most.
    const rows = document.querySelector('.rows'), frames = []; rows.scrollTop = 0; await frame();
    let last = performance.now(), most = 0; const height = rows.scrollHeight;
    while (rows.scrollTop + rows.clientHeight < height - 4 && frames.length < 400) { rows.scrollTop += 1000; const now = await frame(); frames.push(now - last); last = now; most = Math.max(most, rows.childElementCount); }
    const field = document.querySelector('#mail-search'); field.focus(); await frame(); const typing = [], put = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    for (const text of ['i', 'in', 'inv', 'invo', 'invoice', 'from:a', 'from:am', 'has:file', 'is:unread', 'printer']) { const start = performance.now(); put.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true })); typing.push(await frame() - start); }
    return { opening, moving, frames, typing, most, height };
  }, slower > 1 ? 2 : 1);
  console.log(`\n${ROWS.toLocaleString('en-US')} rows, processor ${slower === 1 ? 'as it is' : `${slower} times slower`}`);
  say('open a thread', result.opening); say('next thread with J', result.moving); say('frame while scrolling 1,000 px a frame', result.frames); say('search, each change', result.typing);
  console.log(`rows in the page at most: ${result.most}, list height ${Math.round(result.height).toLocaleString('en-US')} px`);
  await close();
}
await browser.close();
