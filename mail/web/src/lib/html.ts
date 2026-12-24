/**
 * The page of one message: the server's cleaned HTML, cleaned once more here, in a frame of its own. Three walls:
 * the server, DOMPurify, and a frame that runs no script and loads nothing from outside.
 */
import DOMPurify from 'dompurify';
import regular from '@fontsource/instrument-sans/files/instrument-sans-latin-400-normal.woff2?url';
import bold from '@fontsource/instrument-sans/files/instrument-sans-latin-600-normal.woff2?url';

export type Clean = { body: DocumentFragment; /** Without colours and looks of its own: it takes ours, also the dark ones. */ plain: 'always' | 'light' | 'never'; /** The mail's own pictures that are shown in it. */ files: string[] };

const MARK = /mail-(file|picture):([\w.-]+)/, CSS_MARK = /url\(\s*['"]?mail-(file|picture):([\w.-]+)['"]?\s*\)/g;
const kept = new Map<string, Clean>();
/** Cleans a message. The last ones are kept, as the same thread is opened again and again. */
export function clean(html: string): Clean {
  const known = kept.get(html);
  if (known) return known;
  const files = new Set<string>(), body = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true }, RETURN_DOM_FRAGMENT: true, FORCE_BODY: true, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
    FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select', 'option', 'label', 'dialog', 'video', 'audio', 'source', 'track', 'picture', 'map', 'area', 'slot', 'template'], FORBID_ATTR: ['srcset', 'ping', 'autofocus', 'tabindex', 'contenteditable', 'popover', 'action', 'poster', 'background', 'cite'],
    // Also asked for every value that is no address, so plain words and numbers pass.
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:|mail-file:|mail-picture:|data:image\/(?:png|jpe?g|gif|webp|bmp|svg\+xml)[;,]|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
  }) ?? document.createDocumentFragment();
  // A marker in a look becomes a value that is filled in later, and is nothing until then.
  const later = (css: string) => css.replace(CSS_MARK, (_, kind: string, id: string) => { if (kind === 'file') files.add(id); return `var(--mail-${kind}-${id.replace(/\W/g, '_')},none)`; });
  let colours = false, grounds = false;
  for (const el of body.querySelectorAll<HTMLElement>('*')) {
    const style = el.getAttribute('style');
    // The server's own note behind a link that lies. It brings its colours and says nothing about the mail.
    if (el.tagName === 'SMALL' && style?.startsWith('all:')) continue;
    if (style) { if (/background/i.test(style)) grounds = true; if (/(^|[\s;])color\s*:/i.test(style)) colours = true; if (style.includes('mail-')) el.setAttribute('style', later(style)); }
    if (el.hasAttribute('bgcolor')) grounds = true;
    if (el.hasAttribute('color')) colours = true;
    if (el.tagName === 'STYLE') { grounds = true; el.textContent = later(el.textContent ?? ''); }
    if (el.tagName === 'IMG') {
      const src = el.getAttribute('src') ?? '', mark = MARK.exec(src);
      if (!mark && !src.startsWith('data:')) el.removeAttribute('src');
      if (mark) { el.removeAttribute('src'); el.dataset[mark[1]!] = mark[2]!; if (mark[1] === 'file') files.add(mark[2]!); }
      const wide = parseInt(el.getAttribute('width') ?? '', 10), high = parseInt(el.getAttribute('height') ?? '', 10);
      // Room for a picture that is still on its way, so that nothing jumps.
      if (mark && wide > 2 && high > 2 && !el.getAttribute('width')!.includes('%')) el.style.aspectRatio = `${wide} / ${high}`;
      // As wide as the sender says, but never wider than its column: a picture that is not shown yet would hold a table open.
      if (mark && wide > 2 && !el.getAttribute('width')!.includes('%') && !el.style.width) el.style.width = `min(100%, ${wide}px)`;
    }
    if (el.tagName === 'A' && el.hasAttribute('href')) {
      // An address without a site would lead into this page.
      if (!/^(https?:\/\/|mailto:|tel:)/i.test(el.getAttribute('href')!)) { el.removeAttribute('href'); continue; }
      el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer nofollow');
    }
  }
  const one: Clean = { body, files: [...files], plain: grounds ? 'never' : colours ? 'light' : 'always' };
  if (kept.size > 200) kept.delete(kept.keys().next().value!);
  kept.set(html, one);
  return one;
}

let faces: FontFace[] = [];
/** The two faces of our own text, for frames: they are lent, so that each message has them from its first moment. */
export const facesReady = Promise.all([[regular, '400'], [bold, '600']].map(async ([url, weight]) => new FontFace('Instrument Sans', await (await fetch(url!)).arrayBuffer(), { weight: weight! }))).then((all) => { faces = all; }).catch(() => {});
export const lend = (doc: Document) => { for (const face of faces) try { doc.fonts.add(face); } catch { /* another face will do */ } };

const LOOK = ['--on-surface', '--on-surface-variant', '--outline', '--primary', '--quote-bg', '--ghost-border', '--surface-container-high'];
// Written on the elements themselves: the styles of the mail come later and must not hide the page, or move it out of the measure.
const STILL = 'display:block!important;position:static!important;margin:0!important;padding:0!important;width:auto!important;height:auto!important;min-height:0!important;max-height:none!important;float:none!important;opacity:1!important;visibility:visible!important;transform:none!important';
const INSIDE = 'display:flow-root!important;position:relative!important;margin:0!important;width:auto!important;max-width:none!important;height:auto!important;min-height:0!important;max-height:none!important;float:none!important;opacity:1!important;visibility:visible!important;transform:none!important';
/** Empties the frame and gives it its head. `ours`: our colours and type. Without it: white paper, as the sender expects. The mail goes into `page`. */
export function prepare(frame: HTMLIFrameElement, ours: boolean, dark: boolean, bleed = false): { doc: Document; page: HTMLElement } {
  const doc = frame.contentDocument!, look = getComputedStyle(document.documentElement), scheme = ours && dark ? 'dark' : 'light';
  const values = ours ? LOOK.map((name) => `${name}:${look.getPropertyValue(name)}`).join(';') : '';
  doc.open();
  doc.write(`<!doctype html><html lang="" style="${STILL};overflow:hidden!important"><head><meta charset="utf-8"><title>Message</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; img-src ${location.origin}/api/signed/ data: blob:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'"><meta name="color-scheme" content="${scheme}"><meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off">
<style>:root{${values};-webkit-text-size-adjust:100%}#mail{overflow-wrap:anywhere}
img{max-width:100%}img[data-file],img[data-picture]{height:auto}img:not([src]){display:inline-block;box-sizing:border-box;min-height:28px;overflow:hidden;padding:4px 8px;border-radius:6px;background:rgba(127,120,110,.16);font:12px/18px Arial,sans-serif;color:inherit}img:not([src])[alt=""]{background:rgba(127,120,110,.1)}
${ours ? `#mail{font:400 ${matchMedia('(max-width: 720px)').matches ? '16px/1.5' : '14.5px/1.58'} 'Instrument Sans',-apple-system,BlinkMacSystemFont,sans-serif;color:var(--on-surface);-webkit-font-smoothing:antialiased}
p,ul,ol,blockquote,pre{margin:0}p+*,ul+*,ol+*,blockquote+*,*+blockquote,pre+*{margin-top:11px}ul,ol{padding-left:20px}li+li{margin-top:3px}a{color:var(--primary);text-underline-offset:2px}strong,b{font-weight:600}
blockquote{padding:8px 12px;border-radius:10px;background:var(--quote-bg);color:var(--on-surface-variant)}hr{border:0;border-top:1px solid var(--ghost-border);margin:14px 0}pre,code{font-size:13px;white-space:pre-wrap}img{border-radius:8px}` : `html{background:#fff}#mail{font:14px/1.5 Arial,Helvetica,sans-serif;color:#222;${bleed ? '' : 'padding:14px 16px'}}
@media (max-width:600px){table{max-width:100%!important;min-width:0!important;table-layout:auto!important}td,th,div,p,center,section{max-width:100%!important;min-width:0!important;box-sizing:border-box!important}:is(table,td,th,col):is([width],[style*="width:"]):not([width$="%"],[style*="%"]){width:auto!important}img{height:auto!important}}`}</style></head><body style="${STILL};overflow-x:auto!important;overflow-y:hidden!important"><div id="mail" style="${INSIDE}"></div></body></html>`);
  doc.close();
  lend(doc);
  return { doc, page: doc.getElementById('mail')! };
}
/** Puts an address where a marker was. */
export function fillIn(doc: Document, kind: 'file' | 'picture', id: string, address: string) {
  const url = new URL(address, location.href).href;
  for (const img of doc.querySelectorAll<HTMLImageElement>(`img[data-${kind}]`)) if (img.dataset[kind] === id) img.src = url;
  doc.documentElement.style.setProperty(`--mail-${kind}-${id.replace(/\W/g, '_')}`, `url("${url.replace(/["\\\n]/g, encodeURIComponent)}")`);
}
