/** The card of an invitation, in places far apart: a whole day is the same day everywhere. */
import { expect, type Page } from '@playwright/test';
import type { Invite } from '../../shared/types.ts';
import { open, openRow, test } from './page.ts';

const day = (n: number) => Date.UTC(2026, 11, n), pat = { name: 'Pat Doe', email: 'pat@a.example' };
/** A thread with this invitation, there before the page asks for it. */
async function invited(page: Page, id: string, more: Partial<Invite>) {
  const invite: Invite = { uid: id, title: 'Winter break', start: day(24), end: day(25), allDay: true, place: '', organiser: pat, method: 'request', answer: null, repeats: null, ...more };
  await page.evaluate(([name, one]) => { window.standIn.turn('plant', name, '<p>Planted.</p>'); (window.standIn as unknown as { threads: Map<string, { messages: { invite: unknown }[] }> }).threads.get(name as string)!.messages[0]!.invite = one; }, [id, invite] as const);
  await openRow(page, id);
  return page.getByRole('region', { name: 'Invitation' });
}

for (const timezoneId of ['America/Los_Angeles', 'Europe/Berlin', 'Pacific/Auckland']) test.describe(timezoneId, () => {
  test.use({ timezoneId });
  test('whole days are the days they are, with the last one', async ({ page }) => {
    await open(page);
    const one = await invited(page, 'one-day', {});
    await expect(one).toContainText('Thursday, Dec 24, all day');
    await expect(one.locator('.invite-day')).toHaveText('Dec24');
    const three = await invited(page, 'three-days', { end: day(27) });
    await expect(three).toContainText('Thursday, Dec 24 to Saturday, Dec 26, all day');
  });
});

test('the card says where the answer goes, and without an address there is no way to answer', async ({ page }) => {
  await open(page);
  const card = await invited(page, 'with-address', {});
  await expect(card).toContainText('From Pat Doe');
  await expect(card).toContainText('Your answer goes by mail to pat@a.example');
  await expect(card.getByRole('group', { name: 'Your answer' }).getByRole('button')).toHaveCount(3);
  const nobody = await invited(page, 'nobody', { organiser: { name: 'Pat Doe', email: '' } });
  await expect(nobody).toContainText('From Pat Doe. It names no address for an answer');
  await expect(nobody.getByRole('group', { name: 'Your answer' })).toHaveCount(0);
  await expect(await invited(page, 'cancelled', { method: 'cancel' })).not.toContainText('Your answer');
});
