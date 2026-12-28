/** A sign-in that runs out, for the film and the pictures of it. */
import { expect, type Page } from '@playwright/test';
import type { Hand } from './hand.ts';
import type { World } from './world.ts';

export const LINE = 'Your sign-in had run out. What you were typing is here.';
/** As if her thirty days were over: every sign-in on the server has ended. Nobody tells the page. */
export const ends = (it: World): void => { it.one.store.db.prepare('UPDATE sessions SET until = ?').run(it.one.store.now() - 1); };
/** She signs in as a person does, and is back in Email. */
export async function again(hand: Hand, url: string): Promise<void> {
  await hand.press(hand.button('Sign in with Deft'));
  await hand.press(hand.page.getByRole('button', { name: /Allow as Maya/ }));
  await hand.page.waitForURL((now) => now.origin === new URL(url).origin && !now.search);
  await expect(hand.page.locator('.app')).toBeVisible();
}
export const news = (page: Page) => page.locator('.notice', { hasText: 'What you were typing is kept.' });
