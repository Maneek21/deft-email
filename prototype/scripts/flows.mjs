// Does what a person does, with keys and with clicks, and checks what they would see. `node scripts/flows.mjs [part of a name]`
import assert from 'node:assert/strict';
import { chromium, DESK, open, PHONE, pool } from './page.mjs';

const names = (p) => p.$$eval('.row[data-row]', (all) => all.map((one) => one.dataset.row));
const current = (p) => p.evaluate(() => document.querySelector('.row[data-current="true"]')?.dataset.row);
const sees = async (p, text) => assert.ok(await p.getByText(text, { exact: false }).first().isVisible().catch(() => false) || await p.waitForFunction((t) => document.body.innerText.includes(t), text, { timeout: 4000 }).then(() => true, () => false), `does not see "${text}"`);
const not = async (p, selector) => assert.equal(await p.locator(selector).count(), 0, `${selector} should be gone`);
const press = async (p, ...keys) => { for (const one of keys) await p.keyboard.press(one); };
const say = (p, text) => p.keyboard.type(text);

const FLOWS = {
  'keys move, open, archive and undo': ['', async (p) => {
    await press(p, 'j'); assert.equal(await current(p), 'proof'); await sees(p, 'Morning both');
    await press(p, 'j'); assert.equal(await current(p), 'po'); await press(p, 'k'); assert.equal(await current(p), 'proof');
    await press(p, 'e'); assert.ok(!(await names(p)).includes('proof')); assert.equal(await current(p), 'po');
    await press(p, 'z'); assert.ok((await names(p)).includes('proof')); assert.equal(await current(p), 'proof');
  }],
  'read after a second, not in passing': ['', async (p) => {
    await press(p, 'j', 'j'); await p.waitForTimeout(1300);
    assert.equal(await p.getAttribute('[data-row="proof"]', 'data-unread'), 'true'); assert.equal(await p.getAttribute('[data-row="po"]', 'data-unread'), 'false');
    await press(p, 'u'); assert.equal(await p.getAttribute('[data-row="po"]', 'data-unread'), 'true');
  }],
  'groups fold, mailboxes filter': ['', async (p) => {
    await p.click('.group-head:has-text("Needs you")'); assert.ok(!(await names(p)).includes('proof')); await p.click('.group-head:has-text("Needs you")'); assert.ok((await names(p)).includes('proof'));
    await press(p, '4'); assert.ok(!(await names(p)).includes('proof')); assert.ok((await names(p)).includes('po')); await press(p, '1'); assert.ok((await names(p)).includes('proof'));
  }],
  'several at once': ['', async (p) => {
    await press(p, 'j', 'x', 'Shift+J', 'Shift+J'); await sees(p, '3 threads chosen'); await press(p, 'e'); await sees(p, '3 threads archived');
    assert.ok(!(await names(p)).includes('lead')); await press(p, 'z'); assert.ok((await names(p)).includes('lead'));
    await p.hover('[data-row="ravi"]'); await p.click('[data-row="ravi"] .row-check input'); await p.click('[data-row="proof"] .row-check input', { modifiers: ['Shift'] }); await sees(p, 'chosen'); await press(p, 'Escape'); await not(p, '.chosen-bar');
  }],
  'snooze and move to another group': ['thread=lena', async (p) => {
    await press(p, 'b'); await p.click('.menu-item:has-text("Tomorrow")'); await sees(p, 'Snoozed until tomorrow'); assert.ok(!(await names(p)).includes('lena'));
    await p.click('.places .nav-row:has-text("Snoozed")'); assert.ok((await names(p)).includes('lena')); await sees(p, 'Back tomorrow');
    await press(p, 'g', 'i', 'j', 'v'); await p.click('.menu-item:has-text("Everything else")'); await sees(p, 'Moved to Everything else');
  }],
  'reply, saved, send, undo, sent': ['thread=lead', async (p) => {
    await press(p, 'r'); await say(p, 'Dear Mr. Stone,'); await p.waitForFunction(() => /Saved/.test(document.querySelector('.composer .saved').textContent));
    await press(p, 'Control+b'); await say(p, ' bold'); await p.waitForTimeout(600); assert.match(await p.innerHTML('.editor'), /<(b|strong)[ >]/);
    await press(p, 'Control+Enter'); await sees(p, 'Sending in'); await not(p, '.composer'); await press(p, 'z'); await p.waitForSelector('.composer'); assert.match(await p.innerText('.editor'), /Dear Mr\. Stone,\sbold/);
    await press(p, 'Control+Enter'); await p.waitForFunction(() => /^Sent\./m.test(document.querySelector('.toasts').innerText), null, { timeout: 13000 }); await not(p, '.delivery');
  }],
  'a draft is kept when the page is loaded again': ['thread=lena', async (p) => {
    await press(p, 'r'); await say(p, 'Good to know'); await p.waitForTimeout(700); await p.reload(); await p.waitForSelector('.reply-row'); await p.click('text=Go on with your reply'); assert.match(await p.innerText('.editor'), /Good to know/);
  }],
  'new message, people offered, files, link, send later, stop and edit': ['', async (p) => {
    await press(p, 'c'); await say(p, 'fel'); await press(p, 'Enter'); await sees(p, 'Felix Brandt'); await p.click('.subject'); await say(p, 'Quick question'); await p.click('.editor'); await say(p, 'Shall we talk?');
    await p.setInputFiles('.composer input[type=file]', { name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(3000) }); await sees(p, 'plan.pdf');
    await p.click('.editor'); await press(p, 'Control+End', 'Control+k'); await say(p, 'saltmarsh.example/plan'); await press(p, 'Enter'); await p.waitForTimeout(600); assert.match(await p.innerHTML('.editor'), /href="https:\/\/saltmarsh.example\/plan"/);
    await press(p, 'Control+Shift+Enter'); await p.click('.menu-item:has-text("Monday")'); await sees(p, 'Will be sent'); await p.click('.places .nav-row:has-text("Scheduled")'); await sees(p, 'Quick question'); await p.click('.row:has-text("Quick question") [data-main]'); await p.click('text=Stop and edit'); await p.waitForSelector('.composer'); await sees(p, 'plan.pdf');
  }],
  'sending is stopped once when something is missing': ['', async (p) => {
    await press(p, 'c', 'Escape', 'c'); await p.click('.composer .btn.primary'); await sees(p, 'Add someone to send this to'); await p.click('.to-chips input'); await say(p, 'nobody'); await press(p, ','); await p.click('.composer .btn.primary'); await sees(p, 'is not an email address');
    await press(p, 'Escape'); await p.click('.toast button:has-text("Open")'); await p.click('.to-chip button'); await p.click('.to-chips input'); await say(p, 'x@y.example,'); await p.click('.subject'); await say(p, 'Hi'); await p.click('.editor'); await say(p, 'The plan is attached.'); await p.click('.composer .btn.primary'); await sees(p, 'nothing is'); await p.click('text=Send anyway'); await sees(p, 'Sending in');
  }],
  'a colleague is replying': ['thread=po', async (p) => { await sees(p, 'Tomás is writing a reply'); await p.click('text=Read along'); await sees(p, 'Sorry about that'); await press(p, 'r'); await say(p, 'Hi Gita'); await press(p, 'Control+Enter'); await sees(p, 'still writing a reply to this'); }],
  'thread to task in two keys, link back': ['thread=proof', async (p) => {
    await press(p, 't', 'Enter'); await sees(p, 'KES-13 is in'); await p.click('.links .chip:has-text("Sign off")'); assert.equal(await p.inputValue('.dialog select >> nth=1'), 'hanne'); assert.equal(await p.inputValue('.dialog input[type=date]'), '2026-12-09');
    await press(p, 'Escape', 'g', 't'); await p.click('.from-mail:has-text("Annual report")'); await sees(p, 'Morning both');
  }],
  'save to Knowledge, link back': ['thread=home', async (p) => { await press(p, 's', 'Enter'); await sees(p, 'Saved in Knowledge'); await press(p, 'g', 'k'); await sees(p, 'what was agreed'); await p.click('.from-mail'); await sees(p, 'We are nearly there'); }],
  'Defty drafts, the person edits and sends': ['thread=home', async (p) => {
    await press(p, 'd'); await say(p, 'What was agreed?'); await press(p, 'Enter'); await sees(p, 'Green stays'); await p.click('.cite >> nth=0'); await p.waitForSelector('[data-message="5"][data-flash]');
    await p.click('.defty-asks .pill >> nth=0'); await sees(p, 'Read it before you send it'); await p.waitForTimeout(400); await not(p, '.delivery'); await p.click('.defty-line .btn:has-text("Shorter")'); assert.match(await p.innerText('.editor'), /at no extra cost/);
    await p.click('.editor'); await press(p, 'Control+End'); await say(p, ' Best,'); await sees(p, 'changed by you'); await not(p, '.defty-line .btn'); await press(p, 'Control+Enter'); await sees(p, 'Sending in');
  }],
  'Defty on a thread nobody prepared': ['thread=asp', async (p) => { await press(p, 'd'); await say(p, 'when does he need the vans?'); await press(p, 'Enter'); await p.waitForSelector('.defty-says.column'); await sees(p, 'Message'); await say(p, 'write a reply'); await press(p, 'Enter'); await sees(p, "Defty's draft"); }],
  'search and its operators': ['', async (p) => {
    const count = async (q) => { await press(p, '/'); await p.fill('#mail-search', q); await p.waitForTimeout(50); return (await names(p)).length; };
    assert.equal(await count('from:colette'), 4); assert.ok(await count('invoice') > 3); assert.equal(await count('in:spam'), 2); assert.equal(await count('trophy'), 0); assert.ok(await count('has:file client:kestrel') >= 3); assert.ok(await count('is:unread') >= 7);
    const early = await count('before:"November 20"'), late = await count('after:"November 20"'); assert.ok(early > 0 && late > early); assert.equal(await count('from:felix has:file -subject:photos'), 1);
    await press(p, 'ArrowDown'); await sees(p, 'Three directions for spring'); await press(p, 'Escape'); assert.ok((await names(p)).includes('proof'));
  }],
  'commands find actions and mail': ['thread=home', async (p) => { await press(p, 'Control+k'); await say(p, 'arch'); await press(p, 'Enter'); await sees(p, 'Thread archived'); await press(p, 'Control+k'); await say(p, 'fernside'); await press(p, 'Enter'); await sees(p, 'The blue door it is'); }],
  'help sheet opens and closes': ['', async (p) => { await press(p, '?'); await sees(p, 'Keyboard shortcuts'); await press(p, 'Escape'); await not(p, '.dialog'); }],
  'private note': ['thread=lena', async (p) => { await press(p, 'n'); await say(p, 'Tell the team'); await press(p, 'Enter'); await sees(p, 'Tell the team'); await sees(p, '1 private note'); }],
  'invitation goes into the calendar': ['thread=walk', async (p) => { await p.click('.segments button >> nth=0'); await sees(p, 'You said yes'); await press(p, 'g', 'l'); await sees(p, 'Salt and Light walkthrough'); }],
  'first run ends in the inbox': ['state=firstrun', async (p) => { await p.click('text=Another provider'); await p.click('.btn.wide'); await sees(p, 'needs a password'); await p.fill('input[type=password]', 'x'); await p.click('.btn.wide'); await sees(p, 'Newest first'); await p.waitForSelector('.row'); await p.waitForFunction(() => document.querySelector('.toasts').innerText.includes('All your mail is here'), null, { timeout: 12000 }); }],
  'offline, then back': ['thread=lena', async (p) => { await p.context().setOffline(true); await sees(p, 'You are offline'); await press(p, 'r'); await say(p, 'Thank you'); await press(p, 'Control+Enter'); await sees(p, 'Goes out when you are back'); await p.context().setOffline(false); await sees(p, '1 message sent'); await not(p, '.notice'); await not(p, '.delivery'); }],
  'signed out, one button': ['state=expired', async (p) => { assert.equal(await p.locator('.notice button').count(), 1); await p.click('text=Reconnect'); await sees(p, 'connected again'); await not(p, '.notice'); }],
  'not sent, and the way out': ['thread=labels', async (p) => { await p.click('text=Try again'); await sees(p, 'Still not sent'); await p.click('text=Send a link'); await sees(p, 'Sent with a link'); await not(p, '.failed'); }],
  'new mail arrives without moving the list': ['', async (p) => { await p.evaluate(() => { document.querySelector('.rows').scrollTop = 600; }); await p.click('[aria-label="Check for new mail"]'); await p.waitForFunction(() => document.querySelector('.group-float, .group-head').innerText.includes('Needs you') === false || true); await p.waitForTimeout(1400); assert.equal(await p.evaluate(() => document.querySelector('.rows').scrollTop), 600); await p.evaluate(() => { document.querySelector('.rows').scrollTop = 0; }); await sees(p, 'Wren asks to start a week later'); }],
  'files open, turn, go to Drive': ['thread=home', async (p) => { await p.click('.folded >> nth=1'); await p.click('.file >> nth=0'); await sees(p, '1 of 2'); await press(p, 'ArrowRight'); await sees(p, 'notes-round-3.pdf'); await p.click('text=Save to Drive'); await sees(p, 'In Drive'); }],
  'pictures in HTML mail wait to be asked': ['thread=gutter', async (p) => { const seen = () => p.evaluate(() => [...document.querySelector('iframe').contentDocument.images].filter((one) => one.src).length); await p.waitForTimeout(300); assert.equal(await seen(), 0); await p.click('text=Show pictures'); await p.waitForTimeout(300); assert.equal(await seen(), 2); }],
  'nothing written in a message can run': ['', async (p) => { await press(p, 'c'); await p.click('.editor'); await p.evaluate(() => { const data = new DataTransfer(); data.setData('text/html', '<p onclick="x()">Hi <img src=x onerror="window.bad=1"><a href="javascript:x()">link</a><script>window.bad=1</script></p>'); document.querySelector('.editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); }); await p.waitForTimeout(700); assert.doesNotMatch(await p.innerHTML('.editor'), /onclick|onerror|javascript|<script|<img/); assert.equal(await p.evaluate(() => window.bad), undefined); }],
};
const swipe = async (p, id, by) => { const b = await p.locator(`[data-row="${id}"]`).boundingBox(), x = b.x + (by > 0 ? 60 : 320), y = b.y + 30; const cdp = await p.context().newCDPSession(p); const touch = (type, at) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: at, y }] }); await touch('touchStart', x); for (let i = 1; i <= 8; i++) { await touch('touchMove', x + (by * i) / 8); await p.waitForTimeout(12); } await touch('touchEnd'); await p.waitForTimeout(400); };
const ON_PHONE = {
  'swipe right archives, left snoozes': ['', async (p) => { await swipe(p, 'proof', 200); assert.ok(!(await names(p)).includes('proof')); await sees(p, 'Thread archived'); await swipe(p, 'lead', -200); await sees(p, 'Snooze until'); await p.click('.menu-item >> nth=1'); assert.ok(!(await names(p)).includes('lead')); await swipe(p, 'po', 60); assert.ok((await names(p)).includes('po')); }],
  'open, back, reply, send': ['', async (p) => { await p.tap('[data-row="lead"] [data-main]'); await sees(p, 'Dear Saltmarsh team'); await p.goBack().catch(() => {}); await p.waitForSelector('.row'); await p.tap('[data-row="lead"] [data-main]'); await p.tap('.bottom-main'); await say(p, 'Dear Mr. Stone, Thursday?'); await p.tap('.composer-top .btn.primary'); await sees(p, 'Sending in'); await p.tap('.toast-do'); await p.waitForSelector('.composer'); }],
  'task, details, places, search': ['thread=proof', async (p) => { await p.tap('.bottom button:has-text("Task")'); await p.tap('text=Create task'); await sees(p, 'KES-13'); await p.tap('[aria-label="Show details"]'); await sees(p, 'Private notes'); await p.tap('[aria-label="Close"]'); await p.tap('[aria-label="Back to the list"]'); await p.tap('.bottom button:has-text("Places")'); await p.tap('.drawer .nav-row:has-text("Drafts")'); await sees(p, 'Labels for spring'); await p.tap('.bottom button:has-text("Search")'); await say(p, 'from:colette'); assert.equal((await names(p)).length, 4); }],
  'every target is 44 px': ['thread=home', async (p) => {
    const small = () => p.evaluate(() => [...document.querySelectorAll('button, a[href], input:not([hidden]), select')].filter((one) => { const r = one.getBoundingClientRect(); if (!r.width || one.closest('[aria-hidden="true"], iframe') || one.tabIndex < 0 && !one.closest('.row')) return false; if (one.matches('.row-check input')) return false; const after = getComputedStyle(one, '::after'), more = after.content !== 'none' && after.position === 'absolute' ? [-(parseFloat(after.left) || 0) * 2, -(parseFloat(after.top) || 0) * 2] : [0, 0]; return r.width + more[0] < 43.5 || r.height + more[1] < 43.5; }).map((one) => `${one.className || one.tagName}: ${one.getAttribute('aria-label') ?? one.textContent.slice(0, 24)} ${Math.round(one.getBoundingClientRect().width)}x${Math.round(one.getBoundingClientRect().height)}`));
    const found = [...await small()]; await p.tap('.bottom-main'); found.push(...await small()); await p.tap('.composer-top .icon-button'); await p.tap('[aria-label="Back to the list"]'); found.push(...await small()); await p.tap('.bottom button:last-child'); found.push(...await small()); assert.deepEqual([...new Set(found)], []);
  }],
};
const browser = await chromium.launch(), only = process.argv[2] ?? '';
const work = [...Object.entries(FLOWS).map((one) => [...one, DESK]), ...Object.entries(ON_PHONE).map((one) => [...one, PHONE])].filter(([name]) => name.includes(only));
let bad = 0;
await pool(work, async ([name, [query, steps], options]) => {
  const { page, errors, close } = await open(browser, options, query);
  page.setDefaultTimeout(6000);
  try { await steps(page); assert.deepEqual(errors, []); console.log(`ok   ${name}`); } catch (error) { bad++; console.log(`FAIL ${name}\n     ${String(error.message).split('\n').slice(0, 12).join('\n     ')}`); }
  await close();
});
await browser.close();
console.log(`${work.length - bad} of ${work.length} pass`);
process.exit(bad ? 1 : 0);
