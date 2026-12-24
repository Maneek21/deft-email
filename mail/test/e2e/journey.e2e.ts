/** The whole way with the made-up mailbox. The same way with real mail servers is in journey-imap.e2e.ts. PICTURES=1 keeps a picture of each step, light and dark, in test-results/journey. */
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { FakeMailbox } from '../../server/providers/fake/index.ts';
import { rig, type Rig } from '../help/server.ts';
import { FIRST, journey, SUBJECT, type Look, type Outside } from './journey.ts';
import { isPhone, test } from './site.ts';

let one: Rig;
test.afterEach(async () => { await one.stop(); });

const bea = { name: 'Bea Oduya', email: 'bea@lanternbooks.example' };
const outsideOf = (box: FakeMailbox): Outside => ({
  deliver: async ({ answers, ...mail }) => { box.deliver({ ...mail, from: bea, ...(answers ? { answers: [answers] } : {}) }); },
  places: async (id) => box.mails().filter((mail) => mail.messageId === id).map((mail) => mail.place),
  went: async () => box.went.map((mail) => ({ to: mail.to, wire: Buffer.from(mail.wire).toString() })),
});
const looks: Record<string, Look> = process.env.PICTURES ? Object.fromEntries(['light', 'dark'].map((theme) => [theme, async (step: string, page: Page) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: join(import.meta.dirname, '../../test-results/journey', `${step}-${isPhone(page) ? 'phone' : 'desk'}-${theme}.png`) });
}])) : { light: async () => {} };

for (const [theme, look] of Object.entries(looks)) for (const style of process.env.PICTURES ? ['labels'] as const : ['labels', 'folders'] as const) {
  test(`sign in, read, archive, undo, reply, take back, send, and mail that comes by itself: ${style}${process.env.PICTURES ? `, ${theme}` : ''}`, async ({ page, browser, site, quiet }, info) => {
    test.setTimeout(60_000);
    await page.emulateMedia({ colorScheme: theme as 'light' });
    if (process.env.PICTURES && !isPhone(page)) await page.setViewportSize({ width: 1440, height: 900 });
    const port = 5400 + info.parallelIndex;
    one = await rig({ page: site, config: { port, url: `http://localhost:${port}` } });
    for (const person of ['u_maya', 'u_hanne']) await one.signIn(person);
    const maya = one.connect('u_maya', 'maya@studio.example', { style }), hanne = one.connect('u_hanne', 'hanne@studio.example'), outside = outsideOf(maya.box);
    for (let i = 0; i < 12; i++) maya.box.deliver({ from: { name: 'The Weekly Sheet', email: 'news@weeklysheet.example' }, subject: `Papers for winter, no. ${i + 1}`, text: 'Five papers, and where to buy them.', at: Date.now() - (30 - i) * 60 * 60_000, unread: i > 9 });
    await outside.deliver({ subject: SUBJECT, text: 'Hi Maya,\n\nThe three samples have arrived. The grey one comes out a little warm.\n\nBea', messageId: FIRST });
    hanne.box.deliver({ subject: 'A mail for Hanne', text: 'Only for her.' });
    for (const { id } of [maya, hanne]) await one.live(id);
    await journey({ one, page, browser, outside, look, quiet });
  });
}
