/** Hostile mail against the page alone, as if the server had cleaned nothing: no word of it runs, nothing of it arrives outside, and it stays in its place. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect } from '@playwright/test';
import { isReal, open, openRow, test, turn } from './page.ts';

const TRICKS = `<a href="javascript:parent.hacked=8">js</a> <a href="/api/me">own</a>
<img src="OUT/img"><img src=x onerror="fetch('OUT/onerror');parent.hacked=1"><img srcset="OUT/srcset 1x, OUT/srcset2 2x"><picture><source srcset="OUT/source"><img src="data:,"></picture><image src="OUT/image">
<div style="background:url(OUT/style)">x</div><div style="background-image:\\75\\72\\6c(OUT/escaped)">x</div><ul><li style="list-style-image:url('OUT/list')">x</li></ul><table background="OUT/table"><tr><td background="OUT/td">x</td></tr></table>
<style>@import "OUT/import.css";@font-face{font-family:f;src:url(OUT/font)}p{background:url(OUT/sheet);font-family:f}</style><p>words</p><link rel="stylesheet" href="OUT/link.css"><link rel="prefetch" href="OUT/prefetch"><link rel="dns-prefetch" href="//outside.example">
<script src="OUT/script.js"></script><script>parent.hacked=2;fetch('OUT/inline')</script><svg onload="parent.hacked=3"><script>parent.hacked=4</script><image href="OUT/svg"/><use href="OUT/use#a"/></svg><math><mi xlink:href="OUT/math">x</mi></math>
<iframe src="OUT/iframe"></iframe><iframe srcdoc="<img src='OUT/srcdoc'>"></iframe><object data="OUT/object"></object><embed src="OUT/embed"><video src="OUT/video" poster="OUT/poster" autoplay muted></video><audio src="OUT/audio" autoplay></audio>
<form action="OUT/form"><input type="image" src="OUT/inputimage"><input autofocus onfocus="parent.hacked=5"><button>Go</button></form><meta http-equiv="refresh" content="0;url=OUT/refresh"><base href="OUT/base/"><img src="relative.png">
<noscript><p title="</noscript><img src=OUT/noscript onerror=parent.hacked=6>"></noscript><template><img src="OUT/template"></template><details open ontoggle="parent.hacked=7">x</details>`;

let outside: Server, asked: string[] = [];
test.beforeEach(async () => { asked = []; outside = createServer((ask, say) => { asked.push(ask.url!); say.writeHead(200, { 'access-control-allow-origin': '*' }).end(); }); await new Promise<void>((go) => outside.listen(0, '127.0.0.1', go)); });
test.afterEach(() => { outside.closeAllConnections(); outside.close(); });

test('nothing runs and nothing arrives outside', async ({ page, quiet }) => {
  await open(page);
  await turn(page, 'plant', 'hostile', TRICKS.replaceAll('OUT', `http://127.0.0.1:${(outside.address() as AddressInfo).port}`));
  await openRow(page, 'hostile');
  const inside = page.locator('.mail-frame').first().contentFrame();
  await expect(inside.getByText('words')).toBeVisible();
  await page.waitForTimeout(600);
  expect(asked).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { hacked?: number }).hacked)).toBeUndefined();
  expect(await inside.locator('script, iframe, object, embed, form, input, button, video, audio, svg, link, base, meta[http-equiv="refresh"], [srcset], [onerror], [onload]').count()).toBe(0);
  for (const id of ['js', 'own']) expect(await inside.locator('a', { hasText: new RegExp(`^${id}$`) }).getAttribute('href')).toBeNull();
  // The wall behind the cleaning says out loud what it stopped.
  quiet.length = 0;
});

test('a mail address that is written badly opens the editor like any other, and the page stays', async ({ page }) => {
  await open(page);
  await turn(page, 'plant', 'address', '<p><a href="mailto:pat%zz@a.example?subject=100%&amp;body=%C3">Write to us</a></p>');
  await openRow(page, 'address');
  const before = page.url();
  await page.locator('.mail-frame').first().contentFrame().getByText('Write to us').click();
  // The page listens for faults by itself, see `quiet`.
  await page.waitForTimeout(200);
  expect(page.url()).toBe(before);
  await expect(page.getByRole('region', { name: 'New message' })).toContainText('pat%zz@a.example');
});

test('a mail cannot hide, move or stretch the frame it is in', async ({ page }) => {
  await open(page);
  // The real server makes a div of the body of a mail, so a mail that hides every div hides its own words, and nothing else.
  await turn(page, 'plant', 'stretch', `<style>html,body,${isReal(page) ? '' : 'div,'}#mail{display:none;position:fixed;height:99999px;margin-top:-500px;opacity:0;transform:scale(9)}p{color:#111}</style><p>Still here</p>`);
  await openRow(page, 'stretch');
  const frame = page.locator('.mail-frame').first();
  await expect(frame.contentFrame().getByText('Still here')).toBeInViewport();
  expect((await frame.boundingBox())!.height).toBeLessThan(120);
});

test('a wide mail fits, on a phone too', async ({ page }) => {
  await open(page);
  await turn(page, 'plant', 'wide', `<table width="700" bgcolor="#ffffff"><tr><td width="350">${'left words '.repeat(12)}</td><td width="350">${'right words '.repeat(12)}</td></tr></table><p>${'a'.repeat(200)}</p>`);
  await openRow(page, 'wide');
  const over = await page.locator('.mail-frame').first().contentFrame().locator('body').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(over).toBeLessThanOrEqual(1);
});

test('a newsletter keeps the size of its letters on a phone', async ({ page }) => {
  await open(page);
  await openRow(page, 'gutter');
  const text = page.locator('.mail-frame').first().contentFrame().getByText('A small museum had 900 words');
  // A line of 16 px letters is 17 px high. In a page made to fit by shrinking it was 10.
  expect(await text.evaluate((el) => { const range = document.createRange(); range.selectNodeContents(el); return range.getClientRects()[0]!.height; })).toBeGreaterThan(15);
});
