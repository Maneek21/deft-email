/** Where a person types something that is not saved yet, for the film and the pictures of it. */
import type { Page } from '@playwright/test';

/** What the words of this part are found by. */
export const places = (page: Page) => ({
  note: page.getByRole('textbox', { name: 'Private note' }), card: page.getByRole('dialog', { name: 'New task' }), title: page.locator('#task-title'), text: page.getByRole('textbox', { name: 'Text of the task' }), line: page.locator('.unsure'),
  defty: page.getByRole('region', { name: 'Defty' }), wish: page.getByLabel('What should Defty do?'), question: page.getByRole('dialog', { name: 'Throw it away?' }), leaving: page.getByRole('dialog', { name: 'Sign out of Email?' }), hour: page.locator('.composer .remind-line', { hasText: 'Goes out' }),
});
/** The project in which the task was to be is closed in Deft in the same moment, and later it is open again. */
export const closes = (projects: { name: string }[], name: string) => { const at = projects.findIndex((one) => one.name === name), [gone] = projects.splice(at, 1); return () => { projects.splice(at, 0, gone!); }; };
