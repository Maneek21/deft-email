import { expect } from '@playwright/test';
import { open, test } from './page.ts';
test('what stands over the list when it moves', async ({ page }, info) => {
  await open(page, 'state=expired', false);
  await expect(page.locator('.notice')).toBeVisible();
  await page.addInitScript(() => {
    const seen: string[] = []; Object.assign(window, { seen });
    const look = () => {
      const row = document.querySelector('.row[data-row]');
      if (row) {
        const top = Math.round(row.getBoundingClientRect().top), over = [...document.querySelectorAll('.notice')].map((one) => `${Math.round(one.getBoundingClientRect().height)} high, ${Math.round(one.getBoundingClientRect().width)} wide: ${(one as HTMLElement).innerText.replace(/\s+/g, ' ').slice(0, 90)}`).join(' + ');
        const now = `row at ${top} | ${over || 'no notice'} | sheets ${document.styleSheets.length} | fonts ${document.fonts.status}`;
        if (seen.at(-1)?.split(' ms ')[1] !== now) seen.push(`${Math.round(performance.now())} ms ${now}`);
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.reload();
  await expect(page.locator('.notice')).toBeVisible();
  await page.waitForTimeout(500);
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen), tops = new Set(seen.map((one) => /row at (\S+)/.exec(one)![1]));
  if (tops.size > 1) console.log(`\nMOVED ${info.project.name}\n${seen.map((one) => `   ${one}`).join('\n')}`);
  expect(tops.size).toBe(1);
});
