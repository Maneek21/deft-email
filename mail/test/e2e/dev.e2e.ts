/** What `npm run dev` gives a person: the page, the server, a small Deft and made-up mail. Playwright has started it, see playwright.config.ts. */
import { signIn } from './journey.ts';
import { expect, isPhone, test } from './site.ts';

test('`npm run dev` shows made-up mail to whoever signs in', async ({ page, baseURL, quiet }) => {
  quiet(page);
  await signIn(page, baseURL!, 'Maya');
  await expect(page.locator('.row[data-row]').first()).toBeVisible();
  await page.locator('.row[data-row]', { hasText: 'Can we move Thursday to 14:00?' }).locator('[data-main]').click();
  await expect(page.locator('.mail-frame').last().contentFrame().getByText('Would 14:00 work for the review instead?')).toBeVisible();
  if (!isPhone(page)) await expect(page.getByRole('button', { name: 'Reply', exact: true })).toBeVisible();
});
