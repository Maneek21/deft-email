// Presses every control that can be seen, each on a fresh page, and reports those that change nothing.
import { chromium, DESK, open, PHONE, pool } from './page.mjs';
const click = (...all) => async (p) => { for (const one of all) await p.click(one); };
const keys = (...all) => async (p) => { for (const one of all) await p.keyboard.press(one); };
const STATES = [
  ['inbox', '', null, DESK, ''], ['thread', 'thread=home', null, DESK, '.reader, .rail'], ['invitation', 'thread=walk', null, DESK, '.reader'], ['not sent', 'thread=labels', null, DESK, '.reader'], ['colleague', 'thread=po', null, DESK, '.thread-foot'], ['html mail', 'thread=gutter', null, DESK, '.reader, .rail'],
  ['chosen', 'thread=proof', keys('x', 'Shift+J'), DESK, '.list-top, .reader'], ['reply', 'thread=lead', async (p) => { await keys('r', 'h', 'i')(p); await p.waitForTimeout(700); }, DESK, '.composer'], ['new message', '', keys('c', 'f', 'e', 'Enter'), DESK, '.composer'],
  ['defty', 'thread=home', keys('d'), DESK, '.defty'], ['defty draft', 'thread=home', async (p) => { await keys('d')(p); await click('.defty-asks .pill >> nth=0')(p); await p.waitForSelector('.defty-draft'); }, DESK, '.composer'],
  ['task', 'thread=proof', keys('t'), DESK, '.dialog'], ['save', 'thread=home', keys('s'), DESK, '.dialog'], ['file', 'thread=home', click('.folded >> nth=1', '.file >> nth=0'), DESK, '.dialog'], ['snooze', 'thread=home', keys('b'), DESK, '.menu'], ['more', 'thread=home', click('[aria-label="More"]'), DESK, '.menu'], ['person', '', click('[aria-label="More options"]'), DESK, '.menu'],
  ['search', '', keys('/'), DESK, '.list'], ['first run', 'state=firstrun', null, DESK, '.first-run'], ['connect', 'state=firstrun', click('.providers button >> nth=0'), DESK, '.first-run'], ['signed out', 'state=expired', null, DESK, '.notice'],
  ['tasks', '', keys('g', 't'), DESK, '.page'], ['contacts', '', click('.sidebar .nav-row:has-text("Contacts")'), DESK, '.page'], ['drive', '', click('.sidebar .nav-row:has-text("Drive")'), DESK, '.page'],
  ['phone inbox', '', null, PHONE, ''], ['phone thread', 'thread=home', null, PHONE, ''], ['phone reply', 'thread=lead', click('.bottom-main'), PHONE, '.composer'], ['phone places', '', click('.bottom button:last-child'), PHONE, '.dialog'], ['phone more', 'thread=home', click('.bottom button:last-child'), PHONE, '.menu'], ['phone details', 'thread=home', click('[aria-label="Show details"]'), PHONE, '.dialog'],
];
/** What pressing the control already is: the open place, the chosen tab, the current mailbox. Pressing it again rightly does nothing. */
const already = (one) => one.matches('[aria-current], [aria-pressed="true"], [data-on]') || one.disabled;
const look = (page) => page.evaluate(() => { const fields = [...document.querySelectorAll('input, select, textarea')].map((one) => one.type === 'checkbox' || one.type === 'radio' ? one.checked : one.value).join('|'); const focus = document.activeElement; return `${document.documentElement.className}${document.body.innerHTML}${fields}${focus?.matches('input, textarea, select, [contenteditable]') ? focus.id + focus.getAttribute('aria-label') : ''}${[...document.querySelectorAll('.rows, .thread-scroll')].map((one) => one.scrollTop)}${window.__seen ?? 0}`; });
const browser = await chromium.launch(), dead = [], work = [];
let pressed = 0;
// `node scripts/controls.mjs phone` presses only the states with that word in their name.
const some = STATES.filter(([name]) => name.includes(process.argv[2] ?? ''));
await pool(some, async ([name, query, steps, options, inside]) => { const { page, close } = await open(browser, options, query); if (steps) await steps(page); await page.waitForTimeout(/thread=/.test(query) ? 420 : 120);
  // The page must hold still on its own, or a change would prove nothing; and a button that does nothing must be found.
  const still = await look(page); await page.waitForTimeout(140); if (await look(page) !== still) dead.push(`${name}: changes on its own`);
  const n = await page.evaluate(([where, skip]) => { const all = [...document.querySelectorAll('button, input[type=checkbox], input[type=radio], [role=option]')].filter((one) => { const r = one.getBoundingClientRect(); return r.width && r.top < innerHeight && r.bottom > 0 && (!where || where.split(',').some((part) => one.closest(part.trim()))) && !one.closest('[aria-hidden="true"]') && !new Function('one', `return (${skip})(one)`)(one) && getComputedStyle(one).visibility !== 'hidden'; }); return all.length; }, [inside, already.toString()]); for (let i = 0; i < n; i++) work.push([name, query, steps, options, inside, i]); await close(); });
await pool(work, async ([name, query, steps, options, inside, i]) => {
  const { page, errors, close } = await open(browser, options, query); if (steps) await steps(page); await page.waitForTimeout(/thread=/.test(query) ? 420 : 60);
  const label = await page.evaluate(([where, skip, at]) => { const all = [...document.querySelectorAll('button, input[type=checkbox], input[type=radio], [role=option]')].filter((one) => { const r = one.getBoundingClientRect(); return r.width && r.top < innerHeight && r.bottom > 0 && (!where || where.split(',').some((part) => one.closest(part.trim()))) && !one.closest('[aria-hidden="true"]') && !new Function('one', `return (${skip})(one)`)(one) && getComputedStyle(one).visibility !== 'hidden'; }); const one = all[at]; if (!one) return null; one.dataset.press = '1'; addEventListener('click', (event) => { if (event.target.type === 'file') window.__seen = 1; }, true); return one.getAttribute('aria-label') ?? (one.textContent.trim().slice(0, 40) || one.className); }, [inside, already.toString(), i]);
  if (label) { page.on('download', () => {}); page.on('framenavigated', () => {}); const before = await look(page); await page.evaluate(() => document.querySelector('[data-press]').click()).catch(() => {}); await page.waitForTimeout(140); const after = await look(page).catch(() => 'reloaded'); pressed++; if (before === after) dead.push(`${name}: ${label}`); if (errors.length) dead.push(`${name}: ${label} fails, ${errors[0]}`); }
  await close();
}, 6);
await browser.close();
console.log(dead.length ? `No effect:\n  ${dead.join('\n  ')}` : 'No control without effect');
console.log(`${pressed} controls pressed in ${some.length} states`);
process.exit(dead.length ? 1 : 0);
