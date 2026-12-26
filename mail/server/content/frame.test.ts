/**
 * The finished frame in real browsers: hostile mail tries to reach a server outside. Nothing may arrive there.
 * Chromium, Firefox and WebKit are started from this machine. Where one is not installed, a Playwright server can lend it: BROWSER_SERVER=ws://127.0.0.1:3377/.
 * A browser that can be had in neither way is skipped and says so; with ALL_BROWSERS=1 it fails.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { chromium, firefox, webkit, type Browser, type BrowserType, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { fit, FRAME_SANDBOX, messagePage } from '../../shared/message-page.ts';
import { readMail } from './read.ts';
import { HIDDEN, HIDES } from './test/hidden.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let outside: Server, ours: Server, O = '', home = '', arrived: string[] = [], asked: string[] = [];
const listen = (server: Server) => new Promise<string>((go) => server.listen(0, '127.0.0.1', () => go(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
beforeAll(async () => {
  outside = createServer((ask, say) => {
    arrived.push(ask.url!);
    const type = /css/.test(ask.url!) ? 'text/css' : /js/.test(ask.url!) ? 'text/javascript' : /html|frame/.test(ask.url!) ? 'text/html' : /svg/.test(ask.url!) ? 'image/svg+xml' : 'image/png';
    say.writeHead(200, { 'content-type': type, 'access-control-allow-origin': '*' }).end(type === 'image/png' ? png : '');
  });
  ours = createServer((ask, say) => {
    asked.push(ask.url!);
    if (ask.url === '/') say.writeHead(200, { 'content-type': 'text/html' }).end('<!DOCTYPE html><title>Mail</title><body style="margin:0">');
    else if (ask.url!.startsWith('/api/signed/')) say.writeHead(200, { 'content-type': 'image/png' }).end(png);
    else say.writeHead(200, { 'content-type': 'image/png' }).end(png);
  });
  [O, home] = await Promise.all([listen(outside), listen(ours)]);
});
afterAll(() => { for (const one of [outside, ours]) { one.closeAllConnections(); one.close(); } });

/** Each one asks for `OUT/<its own name>`. */
const tricks: Record<string, string> = {
  image: '<img src="OUT/image">', imageNoScheme: '<img src="NOSCHEME/imageNoScheme">', imageCapitals: '<IMG SRC=" OUT/imageCapitals ">', imageTag: '<image src="OUT/imageTag">', imageEntity: '<img src="&#104;ttp&#58;REST/imageEntity">',
  srcset: '<img srcset="OUT/srcset 1x, OUT/srcset2 2x">', preloadSet: '<link rel="preload" as="image" imagesrcset="OUT/preloadSet 1x"><img sizes="100vw" srcSet="OUT/preloadSet2 100w">', picture: '<picture><source srcset="OUT/picture"><img src="x"></picture>', lazy: '<img loading="eager" src="OUT/lazy" onerror="fetch(\'OUT/lazy2\')">', lowsrc: '<img src="data:image/png;base64,AA" lowsrc="OUT/lowsrc" dynsrc="OUT/lowsrc2">',
  background: '<table background="OUT/background"><tr><td background="OUT/background2">x</td></tr></table>', bodyBackground: '<body background="OUT/bodyBackground">x</body>',
  styleUrl: '<div style="background:url(OUT/styleUrl)">x</div>', styleQuoted: '<div style="background-image:url(&quot;OUT/styleQuoted&quot;)">x</div>', styleEscaped: '<div style="background:\\75\\72\\6c(OUT/styleEscaped)">x</div>', styleComment: '<div style="background:u/**/rl(OUT/styleComment);background:url/**/(OUT/styleComment2)">x</div>', styleImageSet: '<div style="background-image:image-set(\'OUT/styleImageSet\' 1x)">x</div><div style="background-image:-webkit-image-set(url(OUT/styleImageSet2) 1x)">x</div>',
  styleBroken: '<div style="background:url(OUT/styleBroken">x</div>', styleList: '<ul><li style="list-style-image:url(OUT/styleList)">x</li></ul>', styleBorder: '<div style="border:9px solid;border-image:url(OUT/styleBorder) 1">x</div>', styleMask: '<div style="mask-image:url(OUT/styleMask);-webkit-mask-image:url(OUT/styleMask2)">x</div>', styleCursor: '<div style="cursor:url(OUT/styleCursor),auto">x</div>', styleFilter: '<div style="filter:url(OUT/styleFilter.svg#a);clip-path:url(OUT/styleFilter2.svg#a)">x</div>', styleContent: '<style>.c:before{content:url(OUT/styleContent)}</style><p class="c">x</p>', styleVariable: '<div style="--a:url(OUT/styleVariable);background:var(--a)">x</div>',
  sheet: '<style>p{background:url(OUT/sheet)}</style><p>x</p>', sheetImport: '<style>@import "OUT/sheetImport.css";@import url(OUT/sheetImport2.css);</style>', sheetEscapedImport: '<style>@\\69mport "OUT/sheetEscapedImport.css";</style>', sheetFont: '<style>@font-face{font-family:f;src:url(OUT/sheetFont)}p{font-family:f}</style><p>text in a font</p>', sheetMedia: '<style>@media all{@media all{p{background:url(OUT/sheetMedia)}}}@supports(color:red){p{background:url(OUT/sheetMedia2)}}@layer a{p{background:url(OUT/sheetMedia3)}}</style><p>x</p>', sheetBreakOut: '<style>a{}</style/><img src="OUT/sheetBreakOut">', sheetHover: '<style>p:not(:hover){background:url(OUT/sheetHover)}</style><p>x</p>',
  linkSheet: '<link rel="stylesheet" href="OUT/linkSheet.css">', linkPrefetch: '<link rel="prefetch" href="OUT/linkPrefetch"><link rel="preload" as="image" href="OUT/linkPrefetch2"><link rel="modulepreload" href="OUT/linkPrefetch3.js"><link rel="prerender" href="OUT/linkPrefetch4.html">', linkIcon: '<link rel="icon" href="OUT/linkIcon"><link rel="preconnect" href="OUT"><link rel="manifest" href="OUT/linkIcon2">',
  script: '<script src="OUT/script.js"></script>', scriptInline: '<script>new Image().src="OUT/scriptInline"</script>', handler: '<img src="data:," onerror="new Image().src=\'OUT/handler\'">', bodyHandler: '<body onload="new Image().src=\'OUT/bodyHandler\'">x</body>', handlerFocus: '<input autofocus onfocus="new Image().src=\'OUT/handlerFocus\'"><details open ontoggle="new Image().src=\'OUT/handlerFocus2\'">x</details>',
  metaRefresh: '<meta http-equiv="refresh" content="0;url=OUT/metaRefresh.html">', metaPolicy: '<meta http-equiv="Content-Security-Policy" content="default-src *"><img src="OUT/metaPolicy">', base: '<base href="OUT/base/"><img src="picture"><a href="x">x</a>',
  form: '<form action="OUT/form.html"><input name="a"><input type="image" src="OUT/form2"><button autofocus>x</button></form>', iframe: '<iframe src="OUT/iframe.html"></iframe>', iframeDoc: '<iframe srcdoc="<img src=OUT/iframeDoc>"></iframe>', frameset: '<frameset><frame src="OUT/frameset.html"></frameset>', object: '<object data="OUT/object.svg"></object><embed src="OUT/object2.svg">',
  svgImage: '<svg><image href="OUT/svgImage" width="9" height="9"/><image xlink:href="OUT/svgImage2" width="9" height="9"/></svg>', svgUse: '<svg><use href="OUT/svgUse.svg#a"/></svg>', svgStyle: '<svg><style>@import "OUT/svgStyle.css";</style><rect style="fill:url(OUT/svgStyle2.svg#a)" width="9" height="9"/></svg>', svgForeign: '<svg><foreignObject><img src="OUT/svgForeign"></foreignObject></svg>', mathStyle: '<math><annotation-xml encoding="text/html"><img src="OUT/mathStyle"></annotation-xml></math>',
  video: '<video src="OUT/video" poster="OUT/video2" autoplay muted></video><audio src="OUT/video3" autoplay></audio>', track: '<video><source src="OUT/track"><track default src="OUT/track2"></video>', inputImage: '<input type="image" src="OUT/inputImage">',
  noscript: '<noscript><img src="OUT/noscript"></noscript>', commentBreak: '<!--><img src="OUT/commentBreak">-->', conditional: '<!--[if !mso]><!--><img src="OUT/conditional"><!--<![endif]-->', textarea: '<textarea></textarea><img src="OUT/textarea">', attributeBreak: '<p title="a" "><img src=\'OUT/attributeBreak\'>">x</p>', template: '<template shadowrootmode="open"><img src="OUT/template"></template>', portal: '<portal src="OUT/portal.html"></portal><fencedframe src="OUT/portal2.html"></fencedframe>',
};
const hostile = (html: string) => html.replaceAll('NOSCHEME', O.replace('http:', '')).replaceAll('REST', O.replace('http:', '')).replaceAll('OUT', O);
const mailOf = (html: string) => readMail(Buffer.from(`From: x@evil.example\r\nSubject: x\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`));

/** Written as text, because it runs in the browser and nothing else here knows a browser's names. */
const IN_PAGE = `async ([doc, sandbox, measure, wait]) => {
  document.body.replaceChildren();
  const frame = document.createElement('iframe');
  if (sandbox !== null) frame.setAttribute('sandbox', sandbox);
  frame.style.cssText = 'border:0;width:100%;height:10px;display:block';
  const loaded = new Promise((go) => { frame.onload = go; setTimeout(go, 3000); });
  frame.srcdoc = doc;
  document.body.append(frame);
  await loaded;
  await new Promise((go) => setTimeout(go, wait));
  const inside = frame.contentDocument, mail = inside?.getElementById('mail');
  const height = (0, eval)('(' + measure + ')')(inside);
  frame.style.height = height + 'px';
  const look = mail ? getComputedStyle(mail) : null;
  return { height, wide: inside?.body.scrollWidth ?? 0, width: inside?.documentElement.clientWidth ?? 0, zoom: mail?.style.zoom ?? '', pictures: [...inside?.images ?? []].map((one) => one.naturalWidth), colour: look?.color ?? '', paper: look?.backgroundColor ?? '' };
}`;

/** The page puts the document in a frame, waits until it stands, and measures it. The height is worked out by our own function, in the browser. */
async function show(page: Page, doc: string, sandbox: string | null = FRAME_SANDBOX, wait = 60): Promise<{ height: number; wide: number; width: number; zoom: string; pictures: number[]; colour: string; paper: string }> {
  return page.evaluate(`(${IN_PAGE})(${JSON.stringify([doc, sandbox, fit.toString(), wait])})`);
}

/** Takes the colour from some letters of the hidden words, so that a picture of the page shows whether they were seen. `from` null: from none. What stands to the right of the window can be reached, so the page goes there. */
const PALE = `([words, from, to]) => {
  const frame = document.querySelector('iframe'), inside = frame.contentDocument, view = frame.contentWindow, walk = inside.createTreeWalker(inside.getElementById('mail'), 4);
  if (from === null) { const sheet = inside.createElement('style'); sheet.textContent = '::highlight(pale){color:transparent!important;text-shadow:none!important}'; inside.head.append(sheet); }
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const at = node.textContent.indexOf(words), some = inside.createRange();
    if (at < 0) continue;
    some.setStart(node, at + (from ?? 0)); some.setEnd(node, at + (to ?? words.length));
    if (from !== null) view.CSS.highlights.set('pale', new view.Highlight(some));
    else if (some.getBoundingClientRect().right > inside.documentElement.clientWidth) inside.body.scrollLeft = some.getBoundingClientRect().left - 10;
    return true;
  }
  return false;
}`;
/** In how many dots two pictures of a page are clearly different. */
const DOTS = `async (two) => {
  const [a, b] = await Promise.all(two.map(async (one) => {
    const all = await createImageBitmap(await (await fetch('data:image/png;base64,' + one)).blob()), on = new OffscreenCanvas(all.width, all.height).getContext('2d');
    on.drawImage(all, 0, 0);
    return on.getImageData(0, 0, all.width, all.height).data;
  }));
  let dots = 0;
  for (let i = 0; i < a.length; i += 4) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 48) dots++;
  return dots;
}`;

const lent = process.env.BROWSER_SERVER;
const kinds: [string, BrowserType][] = [['chromium', chromium], ['firefox', firefox], ['webkit', webkit]];
for (const [name, kind] of kinds) {
  const have = existsSync(kind.executablePath());
  const how = have ? 'started here' : lent ? 'lent by the browser server' : 'NOT INSTALLED, so not tested';
  describe.skipIf(!have && !lent && !process.env.ALL_BROWSERS)(`${name} (${how})`, () => {
    let browser: Browser, page: Page;
    beforeAll(async () => { browser = have || !lent ? await kind.launch() : await kind.connect(lent); page = await browser.newPage({ viewport: { width: 1000, height: 700 } }); await page.goto(home); }, 60_000);
    afterAll(async () => { await browser?.close(); });

    test(`${Object.keys(tricks).length} tricks, each in the finished document: nothing arrives outside`, { timeout: 180_000 }, async () => {
      arrived = [];
      for (const [trick, html] of Object.entries(tricks)) {
        const mail = mailOf(hostile(html));
        const pictures = Object.fromEntries(mail.outside.map((_one, i) => [String(i + 1), `/api/signed/${trick}.${i}`]));
        for (const dark of [false, true]) await show(page, messagePage({ html: mail.html, dark, origin: home, pictures }));
        expect([trick, arrived]).toEqual([trick, []]);
      }
      // All in one mail, without the person asking for pictures.
      await show(page, messagePage({ html: mailOf(hostile(Object.values(tricks).join('\n'))).html, dark: false, origin: home }));
      await page.waitForTimeout(500);
      expect(arrived).toEqual([]);
      expect(page.url()).toBe(`${home}/`);
    });

    test('the second wall alone holds too: the same tricks, not cleaned at all', { timeout: 180_000 }, async () => {
      arrived = [];
      for (const [trick, html] of Object.entries(tricks)) {
        await show(page, messagePage({ html: hostile(html), dark: false, origin: home }));
        expect([trick, arrived]).toEqual([trick, []]);
      }
      // What a browser fetches ahead of its own reading is a race, so the pictures are tried many times.
      for (let round = 0; round < 25; round++) for (const trick of ['srcset', 'picture', 'preloadSet', 'image']) {
        await show(page, messagePage({ html: hostile(tricks[trick]!), dark: false, origin: home }), FRAME_SANDBOX, 5);
      }
      await page.waitForTimeout(300);
      expect(arrived).toEqual([]);
    });

    test('without the walls most of them do arrive, so the test sees what it should see', { timeout: 180_000 }, async () => {
      const open = await browser.newPage();
      await open.goto(home);
      const came = new Set<string>();
      for (const [trick, html] of Object.entries(tricks)) {
        arrived = [];
        await show(open, `<!DOCTYPE html><html><body>${hostile(html)}</body></html>`, null).catch(() => open.goto(home));
        if (arrived.length) came.add(trick);
      }
      await open.close();
      arrived = [];
      if (process.env.SHOW_TRICKS) console.log(name, came.size, 'of', Object.keys(tricks).length, 'arrive without the walls. Not:', Object.keys(tricks).filter((one) => !came.has(one)).join(' '));
      expect(came.size).toBeGreaterThanOrEqual(25);
    });

    // `unseen.test.ts` asks for the same mail what an assistant is told about it.
    test.skipIf(name !== 'chromium')(`${HIDES.length} ways to hide words: in one of the usual windows a person does not see all of them`, { timeout: 120_000 }, async () => {
      const eye = await browser.newPage({ viewport: { width: 1200, height: 900 } }), pale = (from: number | null, to: number | null) => eye.evaluate(`(${PALE})(${JSON.stringify([HIDDEN, from, to])})`), seen: string[] = [];
      await eye.goto(home);
      for (const [trick, html] of [['nothing hides them', `<p>${HIDDEN}</p>`], ...HIDES] as const) {
        const doc = messagePage({ html: mailOf(html).html, dark: false, origin: home });
        let whole = true;
        for (const width of [1200, 700, 390]) {
          await eye.setViewportSize({ width, height: 900 });
          await show(eye, doc, FRAME_SANDBOX, 0);
          if (!(await pale(null, null))) { whole = false; break; }
          const picture = async () => (await eye.screenshot({ animations: 'disabled' })).toString('base64'), plain = await picture();
          // One word after the other: when taking its colour changes nothing, nobody saw it.
          for (const [from, to] of [[0, 7], [8, 18], [22, 25]] as const) if (whole) { await pale(from, to); whole = (await eye.evaluate<number>(`(${DOTS})(${JSON.stringify([plain, await picture()])})`)) > 4; }
          if (!whole) break;
        }
        if (whole) seen.push(trick);
      }
      await eye.close();
      expect(seen).toEqual(['nothing hides them']);
    });

    test('pictures come from our server when they are given, and only then', async () => {
      const mail = mailOf(`<img src="${O}/a"><div style="background:url(${O}/b?x=1&amp;y=2)">x</div><img alt="Shop" src="${O}/c">`);
      asked = []; arrived = [];
      expect((await show(page, messagePage({ html: mail.html, dark: false, origin: home }))).pictures).toEqual([0, 0]);
      expect(asked).toEqual([]);
      const seen = await show(page, messagePage({ html: mail.html, dark: false, origin: home, pictures: { 1: '/api/signed/a.a', 2: `${home}/api/signed/b?x=1&y=2`, 3: `${home}/elsewhere/c` } }));
      // The third is on our server but not among the signed addresses, so the policy stops it.
      expect(seen.pictures).toEqual([1, 0]);
      expect(asked.sort()).toEqual(['/api/signed/a.a', '/api/signed/b?x=1&y=2']);
      expect(arrived).toEqual([]);
    });

    test('it tells its height, and grows and shrinks with its content', async () => {
      const tall = (count: number) => messagePage({ html: mailOf('<p>line</p>'.repeat(count)).html, dark: false, origin: home });
      const [one, ten] = [await show(page, tall(1)), await show(page, tall(10))];
      expect(one.height).toBeGreaterThan(15);
      expect(ten.height).toBeGreaterThan(one.height * 8);
      expect((await show(page, tall(1))).height).toBe(one.height);
      // Sizes that follow the window, and tricks with the height, do not make it endless or empty.
      const odd = await show(page, messagePage({ html: mailOf('<style>html,body,#mail{height:5000px!important;display:none!important;position:fixed!important}</style><div style="min-height:100vh;height:100%">x</div>').html, dark: false, origin: home }));
      expect(odd.height).toBeGreaterThan(15);
      expect(odd.height).toBeLessThan(200);
      expect((await show(page, messagePage({ html: mailOf('<div style="float:left;height:300px">x</div>').html, dark: false, origin: home }))).height).toBeGreaterThanOrEqual(300);
    });

    test('what we say about a link that lies can always be read, whatever the mail does to hide it', async () => {
      const link = '<a href="https://evil.example/">https://bank.example</a>', box = 'height:0;overflow:hidden';
      const hidden: Record<string, string> = {
        box: `<div style="${box}">${link}</div>`, boxes: `<table width="10" height="1" style="${box}"><tr><td><div style="max-height:1px;overflow:hidden">${link}</div></td></tr></table>`, body: `<body style="${box}">${link}</body>`,
        sheet: `<style>small{display:none!important;font-size:0!important;opacity:0!important;visibility:hidden!important}</style>${link}`, everything: `<style>*{display:none!important;height:0!important;overflow:hidden!important;opacity:0!important}</style>${link}`,
        around: `<style>#mail,body,html{overflow:hidden!important;max-height:1px!important;height:1px!important;opacity:0!important;width:1px!important;max-width:1px!important}</style>${link}`, white: `<style>small{color:#fff!important;background:#fff!important}</style>${link}`,
        cover: `<div style="float:left;width:100%;height:900px;background:#fff">${link}</div>`, over: `<body style="height:1px"><div style="background:#fff;height:300px">${link}<br>${'words '.repeat(400)}</div></body>`, aside: `<div style="width:1px;overflow:hidden;text-indent:-9999px;direction:rtl">${link}</div>`,
      };
      for (const [name, html] of Object.entries(hidden)) for (const dark of [false, true]) {
        await show(page, messagePage({ html: mailOf(html).html, dark, origin: home }));
        // What stands on top in the middle of the last words, and how they look.
        const seen = await page.evaluate(`(() => {
          const doc = document.querySelector('iframe').contentDocument, note = [...doc.querySelectorAll('small')].at(-1), at = note.getBoundingClientRect(), look = doc.defaultView.getComputedStyle(note);
          const top = doc.elementFromPoint(Math.min(at.left + 20, doc.documentElement.clientWidth - 1), at.top + at.height / 2);
          return { text: note.textContent, tall: at.height > 12, wide: at.width > 100, inside: at.bottom <= doc.getElementById('mail').getBoundingClientRect().bottom + 1, onTop: top === note, look: [look.color, look.backgroundColor, look.opacity, look.visibility].join(' ') };
        })()`);
        expect([name, seen]).toEqual([name, { text: expect.stringContaining('(goes to evil.example)'), tall: true, wide: true, inside: true, onTop: true, look: 'rgb(92, 59, 0) rgb(255, 243, 205) 1 visible' }]);
      }
    });

    test('light and dark: a mail without colours follows the page, one with colours keeps its paper', async () => {
      const doc = (html: string, theme: 'light' | 'dark') => messagePage({ html: mailOf(html).html, dark: theme === 'dark', origin: home });
      const plain = '<p style="color:black">Hello</p>', own = '<div style="background:#fff;color:#333">Hello</div>';
      expect((await show(page, doc(plain, 'light'))).colour).toBe('rgb(28, 28, 26)');
      expect(await show(page, doc(plain, 'dark'))).toMatchObject({ colour: 'rgb(233, 231, 226)', paper: 'rgba(0, 0, 0, 0)' });
      expect(await show(page, doc(own, 'dark'))).toMatchObject({ colour: 'rgb(28, 28, 26)', paper: 'rgb(255, 255, 255)' });
    });

    test('on a phone: long words and wide letters fit, a table of data scrolls inside', async () => {
      const phone = await browser.newPage({ viewport: { width: 360, height: 740 } });
      await phone.goto(home);
      const doc = (html: string) => messagePage({ html: mailOf(html).html, dark: false, origin: home });
      const fits = async (html: string) => { const seen = await show(phone, doc(html)); expect([html.slice(0, 40), seen.wide <= seen.width + 1, seen.zoom]).toEqual([html.slice(0, 40), true, '']); };
      await fits(`<p>${'x'.repeat(3000)}</p>`);
      await fits(`<table width="600"><tr><td width="600"><p>https://a.example/${'y'.repeat(500)}</p></td></tr></table>`);
      await fits('<table width="600" style="width:600px;min-width:600px"><tr><td width="300" style="width:300px"><p>Words that can be broken in lines</p></td><td width="300"><p>and more of them</p></td></tr></table>');
      await fits('<div style="width:900px">A wide box with words</div><img width="800" height="100" alt="A picture">');
      await fits(`<pre>${'code '.repeat(100)}</pre>`);
      const data = await show(phone, doc(`<table><tr>${'<td>Amount</td>'.repeat(20)}</tr></table>`));
      expect(data.width).toBeLessThanOrEqual(360);
      expect(data.zoom).toBe('0.5');
      expect(data.wide).toBeGreaterThan(360);
      expect(await phone.evaluate('document.documentElement.scrollWidth')).toBe(360);
      await phone.close();
    });

    test('a link opens beside the page and tells nothing about it', async () => {
      const seen: (string | undefined)[] = [];
      const watch = (ask: { headers: { referer?: string } }) => { seen.push(ask.headers.referer); };
      outside.on('request', watch);
      await show(page, messagePage({ html: mailOf(`<p><a href="${O}/page.html">Read more</a></p>`).html, dark: false, origin: home }));
      const [opened] = await Promise.all([page.waitForEvent('popup'), page.frameLocator('iframe').getByText('Read more').click()]);
      await opened.waitForURL(`${O}/page.html`);
      expect(await opened.evaluate('window.opener')).toBeNull();
      expect(seen[0]).toBeUndefined();
      outside.off('request', watch);
      await opened.close();
      expect(page.url()).toBe(`${home}/`);
    });
  });
}
