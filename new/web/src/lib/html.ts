/**
 * The page of one message in a frame of its own, from the client's side: the server's cleaned HTML is cleaned once more and written into the page that `shared/message-page.ts` makes.
 */
import DOMPurify from 'dompurify';
import regular from '@fontsource/instrument-sans/files/instrument-sans-latin-400-normal.woff2?url';
import bold from '@fontsource/instrument-sans/files/instrument-sans-latin-600-normal.woff2?url';
import { letters } from './letters.ts';
import { CLEAN_AGAIN, coloursOf, DATA_PICTURE, fillIn as fillPlace, messagePage, ready, type Colours, type Kind } from '../../../shared/message-page.ts';

export type Clean = { body: DocumentFragment; plain: Colours; /** The mail's own pictures that are shown in it. */ files: string[] };

const kept = new Map<string, Clean>();
/** Cleans a message. Those that were read last are kept, as the same thread is opened again and again. */
export function clean(html: string): Clean {
  const known = kept.get(html);
  if (known) { kept.delete(html); kept.set(html, known); return known; }
  const { html: marked, files } = ready(html), body = DOMPurify.sanitize(marked, { ...CLEAN_AGAIN, RETURN_DOM_FRAGMENT: true }) ?? document.createDocumentFragment();
  for (const el of body.querySelectorAll<HTMLElement>('img, a[href]')) {
    if (el.tagName === 'A') {
      // An address without a site would lead into this page.
      if (!/^(https?:\/\/|mailto:|tel:)/i.test(el.getAttribute('href')!)) { el.removeAttribute('href'); continue; }
      el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer nofollow');
      continue;
    }
    const marker = el.dataset.file ?? el.dataset.picture;
    if (marker || !DATA_PICTURE.test(el.getAttribute('src') ?? '')) el.removeAttribute('src');
    const width = el.getAttribute('width') ?? '', wide = parseInt(width, 10), high = parseInt(el.getAttribute('height') ?? '', 10);
    if (!marker || !(wide > 2) || width.includes('%')) continue;
    // Room for a picture that is still on its way, so that nothing jumps.
    if (high > 2) el.style.aspectRatio = `${wide} / ${high}`;
    // As wide as the sender says, but never wider than its column: a picture that is not shown yet would hold a table open.
    if (!el.style.width) el.style.width = `min(100%, ${wide}px)`;
  }
  const one: Clean = { body, files, plain: coloursOf(html) };
  if (kept.size > 200) kept.delete(kept.keys().next().value!);
  kept.set(html, one);
  return one;
}
/** Nothing of a mail stays here when its reader leaves. */
export const forgetCleaned = () => kept.clear();

let faces: FontFace[] = [];
/** The two faces of our own text, for frames: they are lent, so that each message has them from its first moment. */
export const facesReady = Promise.all([[regular, '400'], [bold, '600']].map(async ([url, weight]) => new FontFace('Instrument Sans', await (await fetch(url!)).arrayBuffer(), { weight: weight! }))).then((all) => { faces = all; }).catch(() => {});
export const lend = (doc: Document) => { for (const face of faces) try { doc.fonts.add(face); } catch { /* another face will do */ } };

/** Each line runs the way of its own letters. */
const LINES = 'p,div,li,blockquote,h1,h2,h3{unicode-bidi:plaintext}';
/** A picture that is not here shows its words on a plain ground, without the browser's sign for something broken. Before anybody asked for the pictures (`data-off`) it takes little room. */
const CLEAR = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const places = (ground: string, words: string) => `img:not([src]){position:relative}img:not([src])::after{content:attr(alt);position:absolute;inset:0;padding:6px 10px;border-radius:inherit;background:${ground};color:${words}}img:not([src])[alt=""]{padding:0;background:${ground};content:url("${CLEAR}")}:root[data-off] img[data-picture]:not([src]){max-height:96px!important}`;

/** Empties the frame and gives it its head. `ours`: our colours and type. Without it: white paper, as the sender expects. The mail goes into `page`. */
export function prepare(frame: HTMLIFrameElement, ours: boolean, dark: boolean, bleed = false): { doc: Document; page: HTMLElement } {
  const doc = frame.contentDocument!, style = getComputedStyle(document.documentElement), colour = (name: string) => style.getPropertyValue(name).trim();
  doc.open();
  doc.write(messagePage({
    paper: !ours, dark, bleed, origin: location.origin,
    look: { text: colour('--on-surface'), quiet: colour('--on-surface-variant'), link: colour('--primary'), quote: colour('--quote-bg'), line: colour('--ghost-border'), font: "'Instrument Sans',-apple-system,BlinkMacSystemFont,sans-serif", size: matchMedia('(max-width: 45em)').matches ? `${16 * letters()}px/1.5` : `${14.5 * letters()}px/1.58` },
  }));
  doc.close();
  const more = doc.createElement('style');
  more.textContent = ours ? LINES + places(colour('--surface-container-high'), colour('--on-surface-variant')) : places('#e5e3de', '#57524a');
  doc.head.append(more);
  // A mail in letters that run from right to left stands on their side. What its sender drew has a side of its own.
  if (ours) doc.getElementById('mail')!.dir = 'auto';
  lend(doc);
  return { doc, page: doc.getElementById('mail')! };
}
/** Puts an address where a marker was. */
export const fillIn = (doc: Document, kind: Kind, id: string, address: string, at?: HTMLElement) => fillPlace(doc, kind, id, new URL(address, location.href).href, at);
