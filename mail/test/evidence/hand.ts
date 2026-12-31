/** What a person does with the page, with a mouse or with a finger. */
import { expect, type Locator, type Page } from '@playwright/test';

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export class Hand {
  readonly page: Page; readonly touch: boolean;
  /** In a film: where the mouse or the finger is seen. */
  screen: { point(x: number, y: number, ms?: number): Promise<void>; down(x: number, y: number): Promise<void>; up(): void } | null = null;
  constructor(page: Page, touch = false) { this.page = page; this.touch = touch; }
  /** `button`: the right one of a mouse. `modifiers`: the keys that are held meanwhile. */
  async press(what: Locator, how: { delay?: number; button?: 'right'; modifiers?: ('Shift' | 'Control')[] } = {}): Promise<void> {
    if (this.screen) {
      await what.scrollIntoViewIfNeeded();
      const box = await what.boundingBox();
      if (box) await (this.touch ? this.screen.down(box.x + box.width / 2, box.y + box.height / 2) : this.screen.point(box.x + box.width / 2, box.y + box.height / 2));
    }
    if (this.touch && !how.delay) await what.tap(); else await what.click(how);
    if (this.touch) this.screen?.up();
  }
  /** The mouse goes there and rests. */
  async over(what: Locator): Promise<void> { const { x, y, width, height } = (await what.boundingBox())!; await this.screen?.point(x + width / 2, y + height / 2); await this.page.mouse.move(x + width / 2, y + height / 2); }
  button(name: string | RegExp, within: Page | Locator = this.page): Locator { return within.getByRole('button', { name, ...(typeof name === 'string' ? { exact: true } : {}) }); }
  async type(text: string): Promise<void> { await this.page.keyboard.type(text, { delay: 22 }); }
  /** Writes into a field, in place of what stands there. */
  async fill(field: Locator, text: string): Promise<void> { await this.press(field); await this.page.keyboard.press('ControlOrMeta+a'); await this.type(text); }

  // ── The list and a thread ───────────────────────────────────────
  row(subject: string): Locator { return this.page.locator('.row[data-row]', { has: this.page.locator('.row-subject', { hasText: new RegExp(`^${literal(subject)}`) }) }); }
  get rows(): Locator { return this.page.locator('.row[data-row]'); }
  get thread(): Locator { return this.page.locator('.thread'); }
  get messages(): Locator { return this.page.locator('.thread .message'); }
  get toasts(): Locator { return this.page.getByRole('region', { name: 'What just happened' }); }
  title(name: string): Locator { return this.page.getByRole('heading', { level: 1, name }); }
  /** Words in the mail that is open last. They stand in a frame of their own. */
  words(text: string | RegExp): Locator { return this.page.locator('.mail-frame').last().contentFrame().getByText(text).first(); }
  async open(subject: string): Promise<void> {
    await this.press(this.row(subject).locator('[data-main]'));
    await expect(this.thread).toHaveAttribute('aria-label', subject);
    await expect(this.page.locator('.mail-frame').first()).toBeVisible();
  }
  get bar(): Locator { return this.touch ? this.page.getByRole('navigation', { name: 'This thread' }) : this.page.locator('.thread-bar'); }
  /** Something out of a menu that is open. */
  async choose(name: string | RegExp): Promise<void> { await this.press(this.page.getByRole('menuitem', { name }).or(this.page.getByRole('menuitemcheckbox', { name })).or(this.page.locator('.menu').getByRole('button', { name })).first()); }
  /** Something out of "More" of the open thread. */
  async more(name: string | RegExp): Promise<void> { await this.press(this.button('More', this.bar)); await this.choose(name); }
  /** A place, a mailbox or a label out of the menu. */
  async goTo(name: string): Promise<void> {
    await this.press(this.touch ? this.button('Places') : this.button('All places, mailboxes and labels'));
    const menu = this.page.getByRole('dialog', { name: 'Places', exact: true }), one = menu.getByRole('button', { name: new RegExp(`^${literal(name)}`) }).first();
    await expect(menu).toBeVisible();
    if (!await one.count()) await this.press(this.button('More', menu));
    await this.press(one);
    await expect(this.title(name)).toBeVisible();
  }
  /** The finger goes along a row, slowly enough to be seen. */
  async swipe(row: Locator, by: number): Promise<void> { const box = (await row.boundingBox())!; await this.drag(box.x + (by > 0 ? 60 : box.width - 60), box.y + box.height / 2, by, 0); }
  /** The finger rests on it for a while, which chooses a row. */
  async rest(what: Locator): Promise<void> {
    const box = (await what.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2, line = await this.page.context().newCDPSession(this.page);
    await this.screen?.down(x, y);
    await line.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await this.page.waitForTimeout(700);
    await line.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    this.screen?.up();
    await line.detach();
  }
  async drag(fromX: number, fromY: number, byX: number, byY: number): Promise<void> {
    const line = await this.page.context().newCDPSession(this.page), steps = 24;
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) => line.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined || y === undefined ? [] : [{ x, y }] });
    await this.screen?.down(fromX, fromY);
    await touch('touchStart', fromX, fromY);
    for (let i = 1; i <= steps; i++) { const x = fromX + byX * i / steps, y = fromY + byY * i / steps; await Promise.all([touch('touchMove', x, y), this.screen?.point(x, y, 25)]); }
    await this.page.waitForTimeout(350);
    await touch('touchEnd');
    this.screen?.up();
    await line.detach();
  }
  /** The settings, out of the menu of the person. */
  async settings(): Promise<void> {
    if (this.touch) { await this.press(this.button('Places')); await this.press(this.page.getByRole('dialog').getByRole('button', { name: 'More options' })); } else await this.press(this.button(/more options/));
    await this.choose('Settings');
    await expect(this.title('Settings')).toBeVisible();
  }
  /** The settings, as far down as "This device". */
  async thisDevice(): Promise<void> { await this.settings(); await this.down('This device'); }
  /** The settings, as far down as "Agents". */
  async agents(): Promise<void> { await this.settings(); await this.down('Agents', 12); }
  /** So far down in the settings that this part stands at the top, with so much room above it. */
  async down(name: string, room = 40): Promise<void> {
    const part = this.page.getByRole('region', { name, exact: true });
    // What stands above it may still come, and would move it.
    if (name === 'Agents') await expect(this.button('Add an agent', part)).toBeVisible();
    if (this.touch) { await part.evaluate((one: { scrollIntoView(how: object): void }) => one.scrollIntoView({ behavior: 'smooth', block: 'start' })); await this.page.waitForTimeout(700); return; }
    const top = (await this.title('Settings').boundingBox())!, { x, y } = { x: top.x + 300, y: top.y + 300 };
    await this.screen?.point(x, y);
    await this.page.mouse.move(x, y);
    await this.page.mouse.wheel(0, (await part.boundingBox())!.y - top.y - top.height - room);
    await expect(part.getByRole('heading', { name, exact: true })).toBeInViewport();
  }
  async undo(): Promise<void> { await this.press(this.toasts.getByRole('button', { name: 'Undo' }).last()); }

  // ── Writing ─────────────────────────────────────────────────────
  get editor(): Locator { return this.page.getByRole('textbox', { name: 'Message' }); }
  get composer(): Locator { return this.page.locator('.composer'); }
  get files(): Locator { return this.page.getByRole('list', { name: 'Files of this mail' }); }
  async answer(everyone = false): Promise<void> {
    await this.press(this.button(everyone ? 'Reply all' : 'Reply', this.touch ? this.bar : this.page.locator('.thread-foot')));
    await expect(this.editor).toBeFocused();
  }
  async say(...lines: string[]): Promise<void> { for (const [i, line] of lines.entries()) { if (i) await this.page.keyboard.press('Enter'); await this.type(line); } }
  /** Marks one word of what is written, with two quick presses on it. What is typed next takes its place. */
  async word(word: string): Promise<void> {
    const box = await this.editor.evaluate((field, word) => {
      const { document, NodeFilter } = globalThis as any, walk = document.createTreeWalker(field, NodeFilter.SHOW_TEXT), whole = new RegExp(`\\b${word}\\b`);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const at = node.textContent.search(whole);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at); range.setEnd(node, at + word.length);
        const { x, y, width, height } = range.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };
      }
      return null;
    }, word) as { x: number; y: number } | null;
    if (!box) throw new Error(`“${word}” is not written there`);
    await this.screen?.point(box.x, box.y);
    await this.page.mouse.dblclick(box.x, box.y);
    await expect.poll(() => this.page.evaluate('getSelection().toString().trim()')).toBe(word);
  }
  /** The server has every word. */
  async saved(): Promise<void> { await expect(this.page.locator('.saved').first()).toHaveText(/^Saved (?!on this device)/); }
  async send(): Promise<void> { await this.press(this.button('Send', this.composer)); }
}
