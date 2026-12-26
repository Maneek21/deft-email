/** The words of an automatic reply. The page has them plain; some providers keep them as HTML. */
import { textOf } from '../content/text.ts';
import { escapeHtml, readHtml } from '../content/tree.ts';

/** So much of what stands at a provider is read. It takes no more from us. */
const LONG = 200_000;
export const wordsIn = (html: string): string => textOf(readHtml(html.slice(0, LONG)).root).trim();
export const asHtml = (text: string): string => (text ? `<html><body>${text.split('\n').map((line) => `<div>${escapeHtml(line) || '<br>'}</div>`).join('')}</body></html>` : '');
