/** The text of a task that was edited comes back with its tick. */
import { expect } from '@playwright/test';
import { newTask } from './deft-states.ts';
import { asked } from './hand.ts';
import { open, openRow, test } from './page.ts';

test('"Quote the mail" off and on again brings back what was edited, and without it nothing of the text goes to Deft', async ({ page }) => {
  await open(page);
  await openRow(page, 'proof');
  await newTask(page);
  const card = page.getByRole('dialog', { name: 'New task' }), tick = card.getByLabel('Quote the mail'), text = card.getByRole('textbox', { name: 'Text of the task' });
  await tick.check();
  const original = await text.inputValue();
  expect(original).not.toBe('');
  await text.fill('Only the grey, and not the paper.');
  await tick.uncheck();
  await expect(text).toHaveCount(0);
  await tick.check();
  await expect(text).toHaveValue('Only the grey, and not the paper.');
  // Emptied, it is the way back to the words of the mail.
  await text.fill('');
  await tick.uncheck(); await tick.check();
  await expect(text).toHaveValue(original);
  await text.fill('Only the grey, and not the paper.');
  await tick.uncheck();
  await card.getByRole('button', { name: /^Create task/ }).click();
  await expect(page.locator('a.chip')).toHaveCount(1);
  expect((await asked(page, /task$/)).map((one) => (one.body as { text: string }).text)).toEqual([expect.stringMatching(/^Mail: \S+$/)]);
});
