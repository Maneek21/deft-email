/** A message at the foot of the page lies over nothing that a person needs: not at any width, not with one and not with two, whatever is open. */
import { expect, type Page } from '@playwright/test';
import { fresh, openSettings, reply, toasts } from './hand.ts';
import { isPhone, open, openRow, test } from './page.ts';

/** What can be read or pressed and has a message over it, in a few words. */
const under = (page: Page) => page.evaluate(async () => {
  const all = document.querySelector<HTMLElement>('.toasts')!, found = new Set<string>();
  // What gives them room has heard of them by then.
  for (let i = 0; i < 300 && document.documentElement.style.getPropertyValue('--toasts') !== `${all.offsetHeight}px`; i++) await new Promise(requestAnimationFrame);
  await new Promise(requestAnimationFrame);
  for (const toast of all.querySelectorAll('.toast')) {
    const { left, right, top, bottom } = toast.getBoundingClientRect();
    if (left < 0 || right > innerWidth || top < 0 || bottom > innerHeight) found.add('the edge of the page');
    all.style.visibility = 'hidden';
    for (let x = left + 1; x < right; x += 6) for (let y = top + 1; y < bottom; y += 4) {
      const at = document.elementFromPoint(x, y)?.closest('button, a, input, select, textarea, label, iframe, [role="listitem"], .editor, .signature, .bottom, .composer-foot, .dialog-head, .card-foot, p, h1, h2, h3, li');
      if (at) found.add(`${at.tagName} ${at.getAttribute('aria-label') ?? at.className ?? ''} ${(at.textContent ?? '').slice(0, 30)}`.trim());
    }
    all.style.visibility = '';
  }
  return [...found];
});
/** So many messages, the last of them a long one. */
const say = async (page: Page, count: number) => {
  await expect(toasts(page).locator('.toast').first()).toBeVisible();
  await page.evaluate((count) => {
    const all = document.querySelector('.toasts')!, [first] = all.querySelectorAll('.toast');
    all.querySelectorAll('[data-more]').forEach((one) => one.remove());
    for (let i = 1; i < count; i++) { const one = first!.cloneNode(true) as HTMLElement; one.dataset.more = ''; one.querySelector('p')!.textContent = 'Your draft is not saved. The mail you answer is not here any more. Write a new message instead.'; all.append(one); }
  }, count);
};
/** Brings a message along, which stays for as long as the test looks. */
const star = async (page: Page) => { await page.getByRole('button', { name: /^(Star|Remove the star)$/ }).click(); await expect(toasts(page).locator('.toast')).toHaveCount(1); await toasts(page).dispatchEvent('pointerover'); };
const STATES: Record<string, (page: Page) => Promise<void>> = {
  'the list': async (page) => { await openRow(page, 'ravi'); await star(page); if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click(); },
  'the end of the list': async (page) => { await openRow(page, 'ravi'); await star(page); if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click(); await page.locator('.rows').evaluate(async (el) => { for (let i = 0; i < 5; i++) { el.scrollTop = 1e6; await new Promise(requestAnimationFrame); } }); },
  'a thread': async (page) => { await openRow(page, 'ravi'); await star(page); },
  'an answer': async (page) => { await openRow(page, 'lead'); await star(page); await page.getByRole('button', { name: 'Reply', exact: true }).click(); await page.keyboard.type('One line.\nAnd one more.'); },
  'a new message': async (page) => { await openRow(page, 'ravi'); await star(page); if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click(); await fresh(page); },
  'the settings': async (page) => { await openRow(page, 'ravi'); await star(page); if (isPhone(page)) await page.getByRole('button', { name: 'Back to the list' }).click(); await openSettings(page); },
  'a task': async (page) => { await openRow(page, 'ravi'); await star(page); await page.getByRole('button', { name: isPhone(page) ? 'Task' : 'Make a task', exact: true }).first().click(); await expect(page.locator('.dialog')).toBeVisible(); },
};
const DESK = [721, 800, 960, 1000, 1001, 1180, 1181, 1280, 1440, 1920], PHONE = [320, 360, 390, 720];
for (const [name, go] of Object.entries(STATES)) test(`${name}: nothing lies under a message`, async ({ page }) => {
  const wrong: string[] = [];
  await open(page);
  await go(page);
  for (const height of [900, 600]) for (const width of isPhone(page) ? PHONE : DESK) {
    await page.setViewportSize({ width, height: isPhone(page) ? height - 56 : height });
    for (const count of [1, 2]) { await say(page, count); const found = await under(page); if (found.length) wrong.push(`${width}x${height}, ${count}: ${found.slice(0, 4).join(' | ')}`); }
  }
  if (process.env.PICTURES) for (const [width, height] of isPhone(page) ? [[390, 844]] : [[960, 800], [1440, 900]]) { await page.setViewportSize({ width: width!, height: height! }); for (const count of [1, 2]) { await say(page, count); await under(page); await page.screenshot({ path: `${import.meta.dirname}/../../test-results/pictures/toasts-${name.replaceAll(' ', '-')}-${width}-${count}.png` }); } }
  expect(wrong).toEqual([]);
});
