// Runs axe over the main screens, light and dark, on a desk and on a phone.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, DESK, open, PHONE, pool, root } from './page.mjs';
const axe = readFileSync(join(root, 'node_modules/axe-core/axe.min.js'), 'utf8');
const click = (...all) => async (p) => { for (const one of all) await p.click(one); await p.waitForTimeout(350); };
const keys = (...all) => async (p) => { for (const one of all) await p.keyboard.press(one); await p.waitForTimeout(350); };
const SCREENS = [
  ['inbox', '', null], ['thread', 'thread=home', null], ['colleague', 'thread=po', click('.colleague button')], ['html mail', 'thread=gutter', null], ['invitation', 'thread=walk', null], ['not sent', 'thread=labels', null],
  ['chosen', 'thread=proof', keys('x', 'Shift+J')], ['reply', 'thread=lead', keys('r', 'h', 'i')], ['new message', '', keys('c', 'f', 'e')], ['send later', 'thread=lead', keys('r', 'h', 'Control+Shift+Enter')], ['task', 'thread=proof', keys('t')], ['knowledge', 'thread=home', keys('s')],
  ['defty', 'thread=home', keys('d')], ['defty answer', 'thread=home', async (p) => { await p.keyboard.press('d'); await p.click('.defty-asks .pill >> nth=1'); await p.waitForTimeout(1300); }], ['defty draft', 'thread=home', async (p) => { await p.keyboard.press('d'); await p.click('.defty-asks .pill >> nth=0'); await p.waitForTimeout(1300); }],
  ['search help', '', keys('/')], ['search', '', keys('/', 'i', 'n', 'v')], ['commands', 'thread=home', keys('Control+k')], ['help', '', keys('?')], ['snooze', 'thread=home', keys('b')], ['file', 'thread=proof', click('.file')],
  ['first run', 'state=firstrun', null], ['connect', 'state=firstrun', click('.providers li:last-child button', '.btn.wide')], ['syncing', 'state=syncing', null], ['offline', 'state=offline', null], ['signed out', 'state=expired', null], ['empty', 'state=empty', null],
  ['tasks', '', keys('g', 't')], ['notes', '', keys('g', 'k')], ['calendar', '', keys('g', 'l')], ['contacts', '', click('.sidebar .nav-row:has-text("Contacts")')], ['drive', '', click('.sidebar .nav-row:has-text("Drive")')],
];
const PHONES = [['inbox', '', null], ['thread', 'thread=home', null], ['reply', 'thread=lead', click('.bottom-main')], ['defty draft', 'thread=home', async (p) => { await p.click('.thread-bar .pill'); await p.click('.defty-asks .pill >> nth=0'); await p.waitForTimeout(1300); }], ['places', '', click('.bottom button:last-child')], ['task', 'thread=proof', click('.bottom button:nth-child(4)')], ['details', 'thread=home', click('[aria-label="Show details"]')], ['more', 'thread=home', click('.bottom button:last-child')], ['search', '', click('.bottom button:nth-child(2)')], ['signed out', 'state=expired', null]];
const work = ['light', 'dark'].flatMap((theme) => [...SCREENS.map((one) => [...one, theme, DESK, 'desk']), ...PHONES.map((one) => [...one, theme, PHONE, 'phone'])]);
const browser = await chromium.launch(), found = new Map(), count = { critical: 0, serious: 0, moderate: 0, minor: 0 };
await pool(work, async ([name, query, steps, theme, options, where]) => {
  const { page, close } = await open(browser, options, `${query}&theme=${theme}`);
  if (steps) await steps(page); await page.waitForTimeout(250);
  await page.evaluate(axe);
  const { violations } = await page.evaluate(() => window.axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }));
  for (const one of violations) { count[one.impact] += one.nodes.length; const key = `${one.impact} ${one.id}: ${one.help}`; if (!found.has(key)) found.set(key, []); found.get(key).push(`${where} ${theme} ${name}: ${one.nodes.slice(0, 2).map((node) => `${node.target.join(' ')} ${node.any[0]?.data?.contrastRatio ? `(${node.any[0].data.contrastRatio}, ${node.any[0].data.fgColor} on ${node.any[0].data.bgColor})` : node.failureSummary?.split('\n')[1]?.trim() ?? ''}`).join(' | ')}`); }
  await close();
});
await browser.close();
for (const [key, where] of [...found].sort()) console.log(`${key} (${where.length} screens)\n  ${where.slice(0, Number(process.env.SHOW ?? 3)).join('\n  ')}`);
console.log(`${work.length} screens: ${Object.entries(count).map(([name, n]) => `${n} ${name}`).join(', ')}`);
process.exit(count.critical + count.serious ? 1 : 0);
