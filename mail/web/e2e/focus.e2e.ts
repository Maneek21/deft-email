/** Where the keyboard is: in what has opened from its first moment, inside a window until it closes, and on a heading however the list grows. And what is kept of a mail for the next drawing. */
import { expect, type Page } from '@playwright/test';
import { command, editor, openSettings, reply } from './hand.ts';
import { current, open, openRow, settled, standInOnly, test, turn } from './page.ts';

/** Whether the keyboard is there in the same step in which this comes to the page. Later is too late for somebody quick. */
const watch = (page: Page, what: string) => page.evaluate((css) => {
  const seen = window as unknown as { early?: boolean };
  delete seen.early;
  new MutationObserver((_, me) => { const one = document.querySelector(css); if (!one) return; me.disconnect(); seen.early = one.contains(document.activeElement); }).observe(document.body, { childList: true, subtree: true });
}, what);
const early = (page: Page) => expect.poll(() => page.evaluate(() => (window as unknown as { early?: boolean }).early)).toBe(true);

test('what opens has the keyboard from its first moment', async ({ page, isMobile }) => {
  await open(page);
  await openRow(page, 'ravi');
  await watch(page, '.composer [data-editor]');
  if (isMobile) await page.getByRole('button', { name: 'Reply', exact: true }).click(); else await page.keyboard.press('r');
  await early(page);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor(page)).toHaveCount(0);
  if (isMobile) await page.goBack();
  await watch(page, '.settings-top');
  if (isMobile) await openSettings(page); else { await command(page, 'settings'); await page.keyboard.press('Enter'); }
  await early(page);
});

test('keys that come faster than a thread is drawn go to that thread, and not to the one before', async ({ page, isMobile }) => {
  test.skip(isMobile);
  await open(page);
  await openRow(page, 'proof');
  await expect(page.locator('.thread')).toHaveAttribute('aria-label', /proof for sign-off/);
  await page.evaluate(() => { for (const key of ['j', 'j', 'o', 'n']) document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
  const id = await current(page);
  expect(id).not.toBe('proof');
  await expect(page.locator('.thread')).not.toHaveAttribute('aria-label', /proof for sign-off/);
  await settled(page);
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.thread')))).toBe(true);
  await page.keyboard.press('n');
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest('.thread .message')))).toBe(true);
});

test('when the editor closes the keyboard is back in the same step, and stays in what opens next', async ({ page, isMobile }) => {
  test.skip(isMobile);
  await open(page);
  await reply(page, 'ravi');
  await expect(editor(page)).toBeFocused();
  expect(await page.evaluate(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return document.activeElement?.hasAttribute('data-thread-scroll'); })).toBe(true);
  await command(page, 'settings');
  await expect(page.getByRole('combobox')).toHaveValue('settings');
});

test('Tab stays inside a window, also when what had the keyboard has gone', async ({ page, isMobile }) => {
  test.skip(isMobile);
  await open(page);
  await openRow(page, 'ravi');
  await page.keyboard.press('t');
  const dialog = page.getByRole('dialog', { name: 'New task' });
  await expect(dialog).toBeVisible();
  const inside = () => dialog.evaluate((el) => el.contains(document.activeElement)), n = await dialog.locator('button, input, select, textarea').count();
  for (const key of ['Tab', 'Shift+Tab']) for (let i = 0; i < n + 2; i++) { await page.keyboard.press(key); expect(await inside(), `${key} ${i}`).toBe(true); }
  // From the end of it, and from its beginning.
  for (const key of ['Tab', 'Shift+Tab']) {
    const edge = dialog.locator('button:enabled, input, select, textarea');
    await (key === 'Tab' ? edge.last() : edge.first()).focus();
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press(key);
    expect(await inside(), key).toBe(true);
  }
});

test('the heading of a group keeps the keyboard, however far the list goes', async ({ page, isMobile }) => {
  test.skip(isMobile);
  await open(page, 'rows=400');
  const head = page.locator('.rows').getByRole('button', { name: /^Needs you/ });
  await head.focus();
  await page.locator('.rows').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator('.rows .row').last()).toContainText(/\w/);
  await settled(page);
  await expect(head).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await expect(head).toBeFocused();
});

test('a message that is open is not cleaned again, however much was read in between', async ({ page, isMobile }) => {
  test.skip(isMobile);
  standInOnly(page, 'a thread of two hundred messages');
  await open(page);
  await page.evaluate(() => {
    const said = window as unknown as { cleaned: number; printed?: boolean; given?: boolean }, parse = DOMParser.prototype.parseFromString, real = window.standIn.fetch;
    said.cleaned = 0;
    DOMParser.prototype.parseFromString = function (...given) { said.cleaned++; return parse.apply(this, given); };
    // The same thread with many short messages before its own.
    window.standIn.fetch = async (url, init) => {
      const answer = await real(url, init);
      if (!/\/api\/threads\/(ravi|read)$/.test(String(url))) return answer;
      const body = await answer.json(), more = (one: { id: string; messages: object[] }) => (one.id === 'ravi' ? { ...one, messages: [...Array.from({ length: 205 }, (_, i) => ({ ...one.messages[0], id: `old-${i}`, unread: false, html: `<p>Number ${i}</p>`, quoted: null, files: [] })), ...one.messages] } : one);
      if ((body.threads ?? [body]).some((one: { id: string }) => one.id === 'ravi')) said.given = true;
      return Response.json(body.threads ? { ...body, threads: body.threads.map(more) } : more(body), { status: answer.status });
    };
    const view = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')!;
    Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { get(this: HTMLIFrameElement) { const it = (view.get as () => Window | null).call(this); if (it && this.className === 'print-frame') it.print = () => { said.printed = true; }; return it; } });
  });
  await turn(page, 'arriveOn', 'ravi', 'Thank you, that is fine.');
  // The page may have read the short thread already. It reads it again by itself when something came.
  await expect.poll(() => page.evaluate(() => (window as unknown as { given?: boolean }).given)).toBe(true);
  await openRow(page, 'ravi');
  await expect(page.locator('.thread')).toContainText(/20\d earlier messages/);
  await page.locator('.thread .message.folded button').first().click();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Print' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { printed?: boolean }).printed)).toBe(true);
  const cleaned = () => page.evaluate(() => (window as unknown as { cleaned: number }).cleaned), before = await cleaned();
  expect(before).toBeGreaterThan(200);
  await page.getByRole('button', { name: /All addresses$/ }).first().click();
  await expect(page.locator('.thread .who')).toBeVisible();
  expect(await cleaned()).toBe(before);
});

test('what was made of a mail goes when its reader leaves', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  await expect(page.locator('.thread .mail-frame').last()).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  /** The pieces of mail that anything in the page still holds. */
  const held = async () => {
    const { result } = await cdp.send('Runtime.evaluate', { expression: 'DocumentFragment.prototype' }), { objects } = await cdp.send('Runtime.queryObjects', { prototypeObjectId: result.objectId! });
    const { result: n } = await cdp.send('Runtime.callFunctionOn', { objectId: objects.objectId!, functionDeclaration: 'function () { return this.filter((one) => /Pressworks|proof/.test(one.textContent)).length; }', returnByValue: true });
    // What was found is held by the question itself.
    await cdp.send('Runtime.releaseObject', { objectId: objects.objectId! });
    return n.value as number;
  };
  expect(await held()).toBeGreaterThan(0);
  await turn(page, 'signOutAll', 'ended');
  await expect(page.getByRole('heading', { name: 'Welcome back, Ines' })).toBeVisible();
  await expect.poll(held).toBe(0);
});
