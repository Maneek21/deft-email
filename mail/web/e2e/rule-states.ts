/** Rules and the automatic reply. Pictures and the accessibility check walk through them with the others. */
import { expect, type Page } from '@playwright/test';
import { command, openSettings } from './hand.ts';
import { isPhone, openRow, row, turn } from './page.ts';
import type { State } from './states.ts';

export const ALWAYS = 'Always do this with such mail';
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });
export const ruleWindow = (page: Page, title = ALWAYS) => page.getByRole('dialog', { name: title }), says = (page: Page) => page.locator('.rule-says');
/** The words in the sentence are found by what they are. */
export const word = (page: Page, what: string) => page.locator('.rule-says').getByRole('button', { name: new RegExp(`^${what}: `) });
export const fromThread = async (page: Page, id: string) => { await openRow(page, id); await button(page, 'More').last().click(); await page.getByRole('menuitem', { name: ALWAYS }).click(); await expect(ruleWindow(page)).toBeVisible(); };
export const tried = (page: Page) => expect(page.locator('.rule-fits [role="status"]')).toContainText(/fits?/);
export const openAway = async (page: Page) => { if (isPhone(page)) { await button(page, 'Places').click(); await button(page, 'More options').click(); } else await button(page, /more options/).click(); await page.getByRole('menuitem', { name: 'Out of office' }).click(); await expect(page.getByRole('dialog', { name: 'Out of office' })).toBeVisible(); };
export const inRules = async (page: Page) => { await openSettings(page); await page.locator('#set-rules').scrollIntoViewIfNeeded(); };
const inSettings = async (page: Page) => { await turn(page, 'rulesHere'); await inRules(page); await expect(page.locator('.kept-rule')).toHaveCount(5); };
const hour = 3_600_000, away = (page: Page, box: string, days = 5) => page.evaluate(([id, till]) => window.standIn.turn('answers', id, { until: Date.now() + till, text: 'I am away until Monday and answer then.' }), [box, days * 24 * hour] as const);
/** Files a mail like one does: from the menu on a phone, with the key beside it. */
export const archive = async (page: Page, id: string) => { await openRow(page, id); if (isPhone(page)) await button(page, 'Archive').click(); else await page.keyboard.press('e'); await expect(row(page, id)).toHaveCount(0); };
/** Three mails of one sender, one after the other. */
export const thrice = async (page: Page, times = 3) => { for (const id of ['cloudinv', 'more-1', 'more-2'].slice(0, times)) { if (id !== 'cloudinv') { await turn(page, 'mailFrom', id, 'cloudbarn', `Your invoice, ${id.at(-1)}`, undefined, { group: 'needs' }); } await archive(page, id); } };

export const RULE_STATES: State[] = [
  { name: 'r01-rule', go: async (page) => { await fromThread(page, 'lena'); await tried(page); } },
  { name: 'r02-rule-word', go: async (page) => { await fromThread(page, 'lena'); await word(page, 'Whose mail').click(); await expect(page.getByRole('dialog', { name: 'Whose mail' })).toBeVisible(); } },
  { name: 'r03-rule-label', go: async (page) => { await fromThread(page, 'lena'); await button(page, 'Do more with it').click(); await page.getByRole('menuitem', { name: 'Give it a label' }).click(); await expect(page.getByRole('dialog', { name: 'Label or folder' })).toBeVisible(); } },
  { name: 'r04-rule-long', go: async (page) => {
    await fromThread(page, 'proof');
    for (const [more, name] of [['Only some of it', 'With a file'], ['Only some of it', 'From a mailing list'], ['Do more with it', 'Give it a star'], ['Do more with it', 'Mark it read']] as const) { await button(page, more).click(); await page.getByRole('menuitem', { name }).click(); }
    await button(page, 'Only some of it').click(); await page.getByRole('menuitem', { name: 'With words in the subject' }).click(); await page.getByRole('textbox', { name: 'Words in the subject' }).fill('annual report'); await page.keyboard.press('Enter');
    await expect(says(page)).toContainText('“annual report” in the subject'); await tried(page);
  } },
  { name: 'r05-rule-empty', go: async (page) => { await inRules(page); await button(page, 'New rule').click(); await expect(ruleWindow(page, 'New rule')).toContainText('Choose which mail it is for.'); } },
  { name: 'r06-ruled', go: async (page) => { await turn(page, 'rulesHere'); await turn(page, 'mailFrom', 'filed', 'lena', 'The pictures are ready'); await openRow(page, 'filed'); await expect(page.locator('.ruled')).toContainText('A rule took this out of the inbox and gave it the label Clients.'); } },
  { name: 'r07-rules', go: inSettings },
  { name: 'r08-rules-none', go: async (page) => { await inRules(page); await expect(page.locator('.rules-none')).toBeVisible(); } },
  { name: 'r09-rule-removed', go: async (page) => { await inSettings(page); await button(page, 'Remove this rule').first().click(); await expect(page.locator('.toast')).toContainText('The rule is removed.'); } },
  { name: 'r10-rule-change', go: async (page) => { await inSettings(page); await button(page, 'Change this rule').nth(3).click(); await expect(ruleWindow(page, 'Change the rule')).toContainText('Printers is not there any more.'); } },
  { name: 'r11-offer', go: async (page) => { await thrice(page); await expect(page.locator('.toast').last()).toContainText('Always do this with mail from Cloudbarn?'); } },
  { name: 'r12-away', go: async (page) => { await openAway(page); await page.getByRole('textbox', { name: 'Your words' }).fill('I am away until Monday and answer then.'); } },
  { name: 'r13-away-on', go: async (page) => { await away(page, 'ines'); await expect(page.locator('.away-line')).toContainText('answers by itself until'); } },
  { name: 'r14-away-two', go: async (page) => { await openAway(page); await page.getByRole('combobox', { name: 'Mailbox' }).selectOption('hello'); await expect(page.getByRole('textbox', { name: 'To everybody else' })).toBeVisible(); await page.getByText('Only people I know').click(); } },
  { name: 'r15-away-there', go: async (page) => { await openAway(page); await page.getByRole('combobox', { name: 'Mailbox' }).selectOption('accounts'); await expect(page.getByRole('link', { name: 'Show me where' })).toBeVisible(); } },
  { name: 'r16-away-ask', query: 'asks', go: async (page) => { await openAway(page); await page.getByRole('textbox', { name: 'Your words' }).fill('I am away.'); await button(page, 'Switch it on').click(); await expect(button(page, 'Go to Google')).toBeVisible(); } },
  { name: 'r17-away-set', go: async (page) => { await away(page, 'ines'); await openSettings(page); await page.locator('#set-away').scrollIntoViewIfNeeded(); await expect(page.locator('.away-boxes')).toContainText('On, until'); } },
  { name: 'r18-away-change', go: async (page) => { await away(page, 'ines'); await openAway(page); await page.getByRole('combobox', { name: 'Mailbox' }).selectOption('ines'); await expect(button(page, 'Switch it off').last()).toBeVisible(); } },
  { name: 'r20-rule-long-subject', go: async (page) => { await turn(page, 'mailFrom', 'seats', 'lena', 'Your seats to the fair and back on Friday, and where to find them'); await fromThread(page, 'seats'); await expect(page.locator('.rule-fits li').first()).toContainText('Your seats to the fair'); await expect.poll(() => ruleWindow(page).evaluate((box) => [box, ...box.querySelectorAll('form, .rule-fits, ul, li')].filter((el) => el.scrollWidth > el.clientWidth + 1).length)).toBe(0); } },
  { name: 'r19-commands', on: 'desk', go: async (page) => { await command(page, 'always'); } },
];
