/** What a saved reply is on its way into a mail and out of one. It only ever becomes words in the text: nothing here sends, and nothing here changes who is written to. */
import type { Address, Reply } from '../../../shared/types.ts';
import { cleanPaste } from '../write/clean.ts';

/** A page of its own that shows and loads nothing. */
const still = document.implementation.createHTMLDocument('');
export const pageOf = (html: string): HTMLElement => { const page = still.createElement('div'); page.innerHTML = html; return page; };

/** Those that can be called in a mail out of this mailbox: a person's own first, then the ones that are kept for everybody who sends from it. */
export const forBox = (all: Reply[] | null, box: string): Reply[] => (all ?? []).filter((one) => one.mailbox === null || one.mailbox === box);
/** By some letters of the name. A name that begins with them stands first. */
export function matching(all: Reply[], letters: string): Reply[] {
  const what = letters.trim().toLowerCase(), begins = (one: Reply) => one.name.toLowerCase().startsWith(what);
  return all.filter((one) => one.name.toLowerCase().includes(what)).sort((a, b) => Number(begins(b)) - Number(begins(a)));
}
/** Its first words, for a list. */
export const glance = ({ html }: Reply): string => pageOf(html.replace(/<(?:br|\/(?:div|p|li|td|h\d))\b[^>]*>/gi, '$& ')).textContent!.replace(/\s+/g, ' ').trim() || 'A picture';

const TITLE = /^(?:dr|prof|mr|mrs|ms|mx|herr|frau)\.?$/i;
/** The first name of the first one of the To line, or nothing when it is not known. "Reyes, Tomás" is Tomás, and of "Dr. Quist" nobody knows it. */
export function calledBy(to: Address[]): string {
  const whole = to[0]?.name.trim() ?? '', parts = (/^[^,]+,\s*(\S.*)$/.exec(whole)?.[1] ?? whole).split(/\s+/), at = parts.findIndex((one) => !TITLE.test(one));
  return !whole || whole.includes('@') || at === -1 || (at > 0 && at === parts.length - 1) ? '' : parts[at]!;
}
/** `{first name}` becomes the name. When it is not known it goes, and the space before it goes along. */
function named(page: HTMLElement, name: string): void {
  page.normalize();
  const walk = still.createTreeWalker(page, NodeFilter.SHOW_TEXT), line = (text: Text) => text.parentElement!.closest('div, p, li, td');
  for (let before: Text | null = null; walk.nextNode();) {
    const text = walk.currentNode as Text;
    // The space can stand before a word that is bold.
    if (!name && before && /^\{first[ \u00a0]name\}/i.test(text.data) && line(before) === line(text)) before.data = before.data.replace(/[ \u00a0]$/, '');
    text.data = text.data.replace(/([ \u00a0]?)\{first[ \u00a0]name\}/gi, (_, space: string) => (name ? `${space}${name}` : ''));
    before = text;
  }
}
const toFile = (data: string): File => { const [head = '', body = ''] = data.split(','), type = head.slice(5, head.indexOf(';')); return new File([Uint8Array.from(atob(body), (one) => one.charCodeAt(0))], `picture.${type.split('/')[1] === 'jpeg' ? 'jpg' : type.split('/')[1]}`, { type }); };
/** A reply as it goes into the text of a mail, cleaned like anything that is pasted. Each picture becomes a file of the draft: `add` takes it and says what it is called there. */
export function ready(html: string, to: Address[], add: (picture: File) => string): string {
  const page = pageOf(cleanPaste(html).html);
  named(page, calledBy(to));
  for (const img of page.querySelectorAll('img')) img.setAttribute('src', `mail-file:${add(toFile(img.getAttribute('src')!))}`);
  // One line goes into the line where the cursor stands.
  return page.children.length === 1 && page.childNodes.length === 1 && page.firstElementChild!.localName === 'div' ? page.firstElementChild!.innerHTML : page.innerHTML;
}

const toData = (bytes: Blob) => new Promise<string>((done, wrong) => { const read = new FileReader(); read.onload = () => done(read.result as string); read.onerror = () => wrong(read.error as Error); read.readAsDataURL(bytes); });
/** Words out of a mail as a reply keeps them: its pictures stand in it. `bytes` gives what a picture of the draft is made of. `lost`: how many could not come along, because they are not here. */
export async function kept(html: string, bytes: (file: string) => Promise<Blob | null>): Promise<{ html: string; lost: number }> {
  const page = pageOf(html);
  let lost = 0;
  // What a mail program put there: the signature and the mail that was answered are no part of the text.
  for (const el of page.querySelectorAll('.gmail_quote, .gmail_signature')) el.remove();
  for (const img of page.querySelectorAll('img')) {
    const src = img.getAttribute('src') ?? '', file = /^mail-file:(.+)$/.exec(src)?.[1];
    if (/^data:image\//i.test(src)) continue;
    const found = file ? await bytes(file) : null;
    if (found) img.setAttribute('src', await toData(found)); else { img.remove(); lost++; }
  }
  return { html: page.textContent!.trim() || page.querySelector('img') ? page.innerHTML : '', lost };
}
/** So long can one be. The server says the same (`REPLY_SIZE`). */
export const REPLY_MOST = 500_000;
export const tooMuch = (html: string): string => (html.length <= REPLY_MOST ? '' : /<img/i.test(html) ? 'The pictures are too big for a saved reply. Take one out, or make it smaller.' : 'This is too long for a saved reply. Make it shorter.');
