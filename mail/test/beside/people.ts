/** What a person does in the true pages of Deft and of Email, for the walks beside a whole Deft. */
import { expect as plain, type FrameLocator, type Page } from '@playwright/test';
import { DEFT, until } from './town.ts';

const expect = plain.configure({ timeout: 15_000 });
export const PASSWORD = 'a made-up password 7';

export const signUp = async (page: Page, name: string, email: string, workspace: string) => {
  const under = new Set<string>(), begun = (one: { url(): string }) => { under.add(one.url()); }, over = (one: { url(): string }) => { under.delete(one.url()); };
  page.on('request', begun).on('requestfinished', over).on('requestfailed', over);
  await page.goto(`${DEFT}/signup`);
  // Deft opens this form when it has asked itself whether there is a workspace. Now and then that never ends right after its start, and whoever loads the page again has it.
  if (!await expect(page.locator('#signup-name')).toBeEnabled().then(() => true, () => false)) { console.log(`     The form of Deft stays closed, and the page still waits for: ${[...under].join(' ') || 'nothing'}. It is loaded once more.`); await page.reload(); }
  page.off('request', begun).off('requestfinished', over).off('requestfailed', over);
  await page.locator('#signup-name').fill(name); await page.locator('#signup-email').fill(email); await page.locator('#signup-password').fill(PASSWORD); await page.locator('#signup-workspace').fill(workspace);
  await page.locator('button[type=submit]').click();
  await page.waitForURL(/setup-ai|welcome|dashboard/);
};
/** Gives the link that Deft makes for somebody new. */
export const invite = async (page: Page, email: string, role?: 'guest'): Promise<string> => {
  await page.goto(`${DEFT}/settings/members`);
  await page.getByRole('button', { name: 'Invite teammate' }).click();
  await page.getByPlaceholder('name@company.com').fill(email);
  if (role) await page.locator('select', { has: page.locator('option[value="guest"]') }).first().selectOption(role);
  await page.getByRole('button', { name: 'Generate' }).click();
  return until(async () => [await page.locator('body').innerText(), ...await page.locator('input').evaluateAll((all) => all.map((one) => (one as unknown as { value: string }).value))].map((text) => /https:\S+\/invite\S+/.exec(text)?.[0]).find(Boolean), 'Deft shows no link for the invitation');
};
export const join = async (page: Page, link: string, name: string) => {
  await page.goto(link);
  await page.locator('#invite-name').fill(name); await page.locator('#invite-password').fill(PASSWORD);
  await page.locator('button[type=submit]').click();
  // Deft shows somebody new around first.
  await page.getByRole('button', { name: "Let's go" }).click();
  await page.getByRole('button', { name: /^Skip/ }).first().click();
  await page.waitForURL(/dashboard/);
};
/** A mailbox at the mail servers of the town, from the form that asks for the address to the press on Connect. */
export const connectMailbox = async (at: Page | FrameLocator, email: string, password: string) => {
  await at.getByLabel('Email address').fill(email);
  await at.getByRole('button', { name: 'Continue' }).click();
  for (const [name, port] of [['Incoming', 993], ['Outgoing', 465]] as const) { const door = at.getByRole('group', { name: new RegExp(name) }); await door.getByLabel('Server').fill('mail.example'); await door.getByLabel('Port').fill(String(port)); }
  await at.getByLabel('Password', { exact: true }).fill(password);
  await at.getByRole('button', { name: 'Connect', exact: true }).click();
};
