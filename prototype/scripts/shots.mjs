// Takes a picture of every state, from the single file. `node scripts/shots.mjs [part of a name] [folder]`
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const page_ = `file://${join(root, 'dist-single/index.html')}`, only = process.argv[2] ?? '', out = resolve(process.argv[3] ?? join(root, 'shots'));
mkdirSync(out, { recursive: true });

const row = (id) => `[data-row="${id}"] [data-main]`;
const key = (...keys) => async (p) => { for (const one of keys) { await p.keyboard.press(one); await p.waitForTimeout(60); } };
const all = (...steps) => async (p) => { for (const one of steps) await one(p); };
const click = (sel) => (p) => p.click(sel);
const wait = (ms) => (p) => p.waitForTimeout(ms);
const type = (text) => (p) => p.keyboard.type(text);

/** name, query, what to do first */
const DESK = [
  ['01-inbox', '', wait(100)],
  ['02-inbox-thread', 'thread=proof', wait(400)],
  ['03-inbox-selected', 'thread=gutter', all(key('x', 'Shift+J', 'Shift+J'), wait(200))],
  ['04-inbox-one-mailbox', '', key('3')],
  ['05-inbox-5000', 'rows=5000&thread=home', all((p) => p.evaluate(() => { document.querySelector('.rows').scrollTop = 160000; }), wait(200))],
  ['06-thread-long', 'thread=home', wait(400)],
  ['07-thread-unfolded', 'thread=home', all(click('.fold button'), wait(100), (p) => p.evaluate(() => { document.querySelector('.thread-scroll').scrollTop = 0; }), wait(200))],
  ['08-thread-invitation', 'thread=walk', all(click('.segments button:first-child'), wait(300))],
  ['09-thread-html-mail', 'thread=gutter', all(wait(500), click('.html-mail button'), wait(300))],
  ['10-file-open', 'thread=proof', all(wait(200), click('.file'), wait(300))],
  ['11-reply', 'thread=lead', all(key('r'), type('Dear Mr. Stone,'), key('Enter'), type('Thank you for writing. A site for nine people is the size of work we do most. Would Thursday at 10 AM suit you for a call?'), wait(800))],
  ['12-reply-colleague', 'thread=po', all(click('.colleague button'), key('r'), type('Hi Gita, the new copy is on its way.'), key('Control+Enter'), wait(300))],
  ['13-reply-sending', 'thread=lead', all(key('r'), type('Dear Mr. Stone, would Thursday at 10 AM suit you?'), key('Control+Enter'), wait(400))],
  ['14-send-later', 'thread=lead', all(key('r'), type('Dear Mr. Stone, would Thursday at 10 AM suit you?'), wait(700), click('[data-later]'), wait(200))],
  ['15-new-message', '', all(key('c'), type('fel'), wait(100), key('Enter'), type('am'), wait(300))],
  ['16-task-card', 'thread=proof', all(wait(200), key('t'), wait(250))],
  ['17-task-linked', 'thread=proof', all(wait(200), key('t', 'Enter'), wait(300))],
  ['18-task-link-back', 'thread=proof', all(wait(200), key('t', 'Enter'), wait(100), key('g', 't'), wait(200))],
  ['19-save-knowledge', 'thread=home', all(wait(200), key('s'), wait(250))],
  ['20-knowledge-link-back', 'thread=home', all(wait(200), key('s', 'Enter'), wait(150), key('g', 'k'), wait(200))],
  ['21-defty-ask', 'thread=home', all(wait(200), key('d'), wait(250))],
  ['22-defty-answer', 'thread=home', all(key('d'), click('.defty-asks button:nth-child(2)'), wait(1200))],
  ['23-defty-draft', 'thread=home', all(key('d'), click('.defty-asks button:first-child'), wait(1300))],
  ['24-defty-draft-edited', 'thread=home', all(key('d'), click('.defty-asks button:first-child'), wait(1300), key('Control+End'), type(' Thank you for your patience.'), wait(800))],
  ['25-search-help', '', all(key('/'), wait(200))],
  ['26-search-results', '', all(key('/'), type('from:felix has:file'), wait(200))],
  ['27-search-people', '', all(key('/'), type('invoice ki'), key('Backspace', 'Backspace'), type('kes'), wait(200))],
  ['28-commands', 'thread=home', all(key('Control+k'), wait(250))],
  ['29-commands-typed', 'thread=home', all(key('Control+k'), type('se'), wait(250))],
  ['30-keyboard-help', '', all(key('?'), wait(250))],
  ['31-snooze', 'thread=lena', all(wait(200), key('b'), wait(250))],
  ['32-first-run', 'state=firstrun', wait(200)],
  ['33-first-run-connect', 'state=firstrun', all(click('.providers li:first-child button'), wait(200))],
  ['34-first-run-other', 'state=firstrun', all(click('.providers li:last-child button'), click('.btn.wide'), wait(200))],
  ['35-first-sync', 'state=syncing', wait(1500)],
  ['36-offline', 'state=offline&thread=lena', all(key('r'), type('Good to know, thank you Lena.'), wait(700), key('Control+Enter'), wait(400))],
  ['37-signed-out', 'state=expired', wait(200)],
  ['38-not-sent', 'thread=labels', wait(400)],
  ['39-empty-inbox', 'state=empty', wait(200)],
  ['40-drafts', '', all(click('.places .nav-row:has-text("Drafts")'), wait(200))],
  ['41-contacts', '', all(click('.sidebar .nav-row:has-text("Contacts")'), wait(200))],
  ['42-narrow-menu', 'thread=three', all(click('[aria-label="Narrow menu"]'), key('i'), wait(300))],
  ['44-row-hover', 'thread=home', all((p) => p.hover('[data-row="ravi"]'), wait(100), (p) => p.hover('[data-row="ravi"] .row-actions button >> nth=1'), wait(700))],
  ['45-forward', 'thread=proof', all(key('f'), wait(400))],
  ['46-recipients', 'thread=home', all(key('a'), click('.who-line'), wait(400))],
  ['47-scheduled', '', all(click('.places .nav-row:has-text("Scheduled")'), key('j'), wait(500))],
  ['43-calendar', 'thread=walk', all(click('.segments button:first-child'), key('g', 'l'), wait(300))],
];
const drag = (id, by) => async (p) => { const b = await p.locator(`[data-row="${id}"]`).boundingBox(); await p.mouse.move(b.x + (by > 0 ? 60 : 320), b.y + 30); await p.mouse.down(); await p.mouse.move(b.x + (by > 0 ? 80 : 300), b.y + 31, { steps: 3 }); await p.mouse.move(b.x + (by > 0 ? 60 : 320) + by, b.y + 31, { steps: 6 }); await p.waitForTimeout(100); };
const PHONE = [
  ['50-list', '', wait(200)],
  ['51-list-scrolled', '', all((p) => p.evaluate(() => { document.querySelector('.rows').scrollTop = 1300; }), wait(200))],
  ['52-swipe-archive', '', drag('proof', 170)],
  ['53-swipe-snooze', '', drag('proof', -170)],
  ['54-selected', '', all((p) => p.locator('[data-row="proof"]').boundingBox().then(async (b) => { await p.mouse.move(b.x + 100, b.y + 30); await p.mouse.down(); await p.waitForTimeout(600); await p.mouse.up(); await p.waitForTimeout(450); }), click(row('lead')), wait(200))],
  ['55-thread', 'thread=lead', wait(400)],
  ['56-thread-long', 'thread=home', wait(400)],
  ['57-reply-keyboard', 'thread=lead&keyboard', all(click('.bottom-main'), type('Dear Mr. Stone, thank you for writing. Would Thursday at 10 AM'), wait(800))],
  ['58-defty-draft', 'thread=home', all(click('.thread-bar .pill'), click('.defty-asks button:first-child'), wait(1300))],
  ['59-task', 'thread=proof', all(click('.bottom button:nth-child(4)'), wait(400))],
  ['60-details', 'thread=home', all(click('[aria-label="Show details"]'), wait(400))],
  ['61-more', 'thread=home', all(click('.bottom button:last-child'), wait(400))],
  ['62-snooze', 'thread=home', all(click('.bottom button:nth-child(2)'), wait(400))],
  ['63-places', '', all(click('.bottom button:last-child'), wait(400))],
  ['64-search', '', all(click('.bottom button:nth-child(2)'), type('from:colette'), wait(300))],
  ['65-new-message', 'keyboard', all(click('.bottom-main'), wait(400))],
  ['66-first-run', 'state=firstrun', wait(200)],
  ['67-signed-out', 'state=expired', wait(200)],
  ['68-offline', 'state=offline', wait(200)],
  ['69-not-sent', 'thread=labels', wait(300)],
  ['70-html-mail', 'thread=gutter', all(wait(500), click('.html-mail button'), wait(300))],
  ['71-empty', 'state=empty', wait(200)],
  ['72-sent-undo', 'thread=lead', all(click('.bottom-main'), type('Dear Mr. Stone, would Thursday suit you?'), click('.composer-top .btn.primary'), wait(400))],
];
const browser = await chromium.launch(), errors = [];
async function shot([name, query, steps], theme, size, tag) {
  const file = `${name}-${tag}`, phone = size.width < 500;
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: Number(process.env.SCALE ?? 1), hasTouch: phone, isMobile: phone, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`${file}: ${error.message}`)); page.on('console', (one) => { if (one.type() === 'error') errors.push(`${file}: ${one.text()}`); });
  try { await page.goto(`${page_}?theme=${theme}&${query}`); await page.waitForSelector('.panel > *'); await page.evaluate(() => document.fonts.ready); await steps(page); await page.screenshot({ path: join(out, `${file}.png`) }); } catch (error) { errors.push(`${file}: ${error.message.split('\n')[0]}`); await page.screenshot({ path: join(out, `${file}.png`) }).catch(() => {}); }
  await context.close();
}
const themes = (process.env.THEMES ?? 'light,dark').split(','), work = [];
if (process.env.ONLY !== 'phone') for (const theme of themes) for (const one of DESK) work.push([one, theme, { width: 1440, height: 900 }, theme]);
if (process.env.ONLY !== 'desk') for (const theme of themes) for (const one of PHONE) work.push([one, theme, { width: 390, height: 844 }, `phone-${theme}`]);
const left = work.filter(([[name], , , tag]) => `${name}-${tag}`.includes(only));
// As many at once as there are processors, up to four: more would make the waits above too short.
await Promise.all(Array.from({ length: Math.min(4, cpus().length) }, async () => { for (let next = left.shift(); next; next = left.shift()) await shot(...next); }));
await browser.close();
// Fewer colours make the files a third as big; to the eye they are the same.
if (!process.env.FULL) try { execFileSync('python3', ['-c', `import sys\nfrom PIL import Image\nfor f in sys.argv[1:]:\n    im = Image.open(f).convert('RGB'); im.quantize(256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(f, optimize=True)`, ...work.map(([[name], , , tag]) => join(out, `${name}-${tag}.png`)).filter((file) => file.includes(only) && existsSync(file))]); } catch { /* Without Pillow the pictures stay as they are. */ }
console.log(errors.length ? errors.join('\n') : 'no errors');
