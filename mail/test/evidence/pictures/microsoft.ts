import { expect, test } from '@playwright/test';
import { make, Part, type See } from '../film.ts';
import { Hand } from '../hand.ts';
import { MAYA } from '../letters.ts';
import { besideMicrosoft, fill, HER } from '../microsoft.ts';
import { LOOKS, signIn, until } from '../world.ts';

const OTHER = 'maya.private@outlook.example', NONE = 'maya@studio.example', PAPER = 'Paper samples for the spring book';
test('a mailbox at Microsoft, and each no', ({ browser }) => make(new Part('23-microsoft-and-each-no', 'A mailbox at Microsoft, and each no in words', browser), async (part) => {
  for (const [i, { on, name, size, theme, options }] of LOOKS.entries()) {
    const it = await besideMicrosoft(5930 + i), bare = await besideMicrosoft(5940 + i, { app: false }), box = it.microsoft.account(HER.email, HER.name, { personal: true });
    try {
      it.microsoft.account(NONE, MAYA.name).hasMailbox = false;
      await fill(box);
      const page = part.page = await signIn(await (await browser.newContext(options)).newPage(), it.url, 'Maya'), hand = new Hand(page, size === 'phone'), form = page.locator('.first-box'), no = form.getByRole('alert'), go = hand.button('Continue with Microsoft');
      part.hear(page);
      const asks = async (address: string) => { await page.getByLabel('Email address').fill(address); await hand.press(hand.button('Continue')); await expect(go).toBeVisible(); };
      /** Over to the made-up Microsoft, and one word there. */
      const over = async (there: string) => { await hand.press(go); await page.getByRole('link', { name: there, exact: true }).click(); await expect(page).not.toHaveTitle('Made-up Microsoft'); };
      const looks = async (see: See) => {
        await see('nothing stands over the edge', async () => await page.evaluate(`document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.wrong, .wrong a, .steps')].every((one) => { const { left, right } = one.getBoundingClientRect(); return left >= 0 && right <= innerWidth && one.scrollWidth <= one.clientWidth + 1; })`));
        await see(`it is ${theme}`, () => expect(page.locator('html')).toHaveClass(theme));
      };
      await part.step(`The way to connect it: ${on}`, async (see) => {
        await asks(HER.email);
        await see('one goes on at Microsoft, and types no password here', async () => { await expect(page.getByRole('heading', { name: 'Connect Microsoft' })).toBeVisible(); await expect(page.locator('input[type=password]')).toHaveCount(0); });
        await looks(see);
      }, `microsoft-way-${name}`);
      await part.step(`Nobody agreed: ${on}`, async (see) => {
        await over('Cancel');
        await see('it says so, and what to do', () => expect(no).toContainText('Nobody agreed on the page of Microsoft. Try again.'));
        await looks(see);
      }, `microsoft-nobody-agreed-${name}`);
      await part.step(`An account without a mailbox: ${on}`, async (see) => {
        await asks(NONE);
        await over(`Accept as ${NONE}`);
        await see('it says so, and which account to take', () => expect(no).toContainText('This Microsoft account has no mailbox that we can open. Sign in with the account your mail is in.'));
        await looks(see);
      }, `microsoft-no-mailbox-${name}`);
      await part.step(`The admin of the company comes first: ${on}`, async (see) => {
        it.microsoft.behaviour.adminFirst = true;
        await asks(NONE);
        await over(`Accept as ${NONE}`);
        it.microsoft.behaviour.adminFirst = false;
        await see('it says so, and whom to ask', () => expect(no).toContainText('Your company wants its admin to agree before this app may read your mail. Send this address to the person who runs your company’s Microsoft accounts'));
        await see('the address for the admin stands there', () => expect(no.getByRole('link')).toHaveText(`https://login.microsoftonline.com/organizations/adminconsent?client_id=${it.microsoft.config.id}`));
        await see('nothing is connected so far', () => it.boxes() === 0);
        await looks(see);
      }, `microsoft-admin-first-${name}`);
      await asks(HER.email);
      await over(`Accept as ${HER.email}`);
      const mailbox = await until(() => it.one.store.db.prepare('SELECT id FROM mailboxes').pluck().get() as string | undefined, 'nothing was connected', 20_000);
      await until(() => it.one.store.mailbox(mailbox)!.health.state === 'live', 'it did not fill', 30_000);
      await page.goto(it.url);
      await expect(hand.row(PAPER)).toBeVisible();
      await part.step(`This mailbox is here already: ${on}`, async (see) => {
        await hand.settings();
        await hand.press(hand.button('Connect a mailbox'));
        await asks(HER.email);
        await over(`Accept as ${HER.email}`);
        await see('it says so', () => expect(no).toContainText('This mailbox is here already.'));
        await see('it is connected once', () => it.boxes() === 1);
        await looks(see);
      }, `microsoft-here-already-${name}`);
      await part.step(`Another account than the one of the mailbox: ${on}`, async (see) => {
        // Her password is changed at Microsoft, so she has to sign in again.
        it.microsoft.takeAway(HER.email);
        it.microsoft.account(OTHER, MAYA.name, { personal: true });
        await page.goto(it.url);
        it.one.deps.inside.emit('check', mailbox);
        await hand.press(page.locator('.notice', { hasText: 'is signed out.' }).getByRole('button', { name: 'Sign in again' }));
        await over(`Accept as ${OTHER}`);
        await see('it says which mailbox this is, and as whom to sign in', () => expect(no).toContainText(`This is the mailbox of ${HER.email}, not of another account. Sign in as ${HER.email}`));
        await looks(see);
      }, `microsoft-another-account-${name}`);
      await page.context().close();
      const other = part.page = await signIn(await (await browser.newContext(options)).newPage(), bare.url, 'Maya'), late = new Hand(other, size === 'phone');
      part.hear(other);
      await part.step(`A server without an app at Microsoft: ${on}`, async (see) => {
        await other.getByLabel('Email address').fill(HER.email);
        await late.press(late.button('Continue'));
        await see('it says what is missing, and who can add it', async () => { await expect(other.locator('.steps')).toContainText('takes no passwords'); await expect(other.locator('.steps')).toContainText('can add it. The guide goes through it step by step.'); });
        await see('nothing is offered that does not work here', () => expect(late.button('Continue with Microsoft')).toHaveCount(0));
        await see(`it is ${theme}`, () => expect(other.locator('html')).toHaveClass(theme));
      }, `microsoft-no-app-${name}`);
      await other.context().close();
    } finally { await it.close(); await bare.close(); }
  }
}));
