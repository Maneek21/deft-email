/**
 * The page of one message, inside a frame of its own. The client shows it, the tests of the server send hostile mail at it: both use this file, and it needs nothing around it.
 * It runs no script and loads nothing from outside, whatever the HTML in it says. Three walls: the server's cleaning (`server/content/html.ts`), DOMPurify with `CLEAN_AGAIN`, and this page.
 * The page around the frame must have a policy of its own as a header (`img-src 'self'` and so on, as `http.ts` sends it). The frame takes it over from its first moment, before it reads the one in here.
 *
 *   frame.sandbox = FRAME_SANDBOX;
 *   doc.write(messagePage({ paper, dark, origin }))   // empty, and then the cleaned mail goes into `#mail`: it is there and measured before the first paint
 *   frame.srcdoc = messagePage({ html, dark, origin })  // or everything at once
 *   frame.style.height = `${fit(doc)}px`;              // again when a picture arrives and when the width changes
 */

/** Same origin, so that the page can measure and catch clicks. Never add `allow-scripts`: the two together open the frame. */
export const FRAME_SANDBOX = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox';

/** The pictures that may stand in an address themselves: the kinds that the server lets through, and no SVG. DOMPurify lets every kind through in a picture, whatever its settings say, so the page asks this too. */
export const DATA_PICTURE = /^data:image\/(?:png|jpe?g|gif|webp|bmp)[;,]/i;
/**
 * Settings for DOMPurify. Tested on every sample mail: it finds nothing to take out of what the server cleaned, and the markers stay.
 * Its rule for addresses is asked about every attribute, so the last part of it lets plain values like `_blank` through.
 */
export const CLEAN_AGAIN = {
  USE_PROFILES: { html: true }, FORCE_BODY: true, ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, ADD_ATTR: ['target', 'data-file', 'data-picture'],
  FORBID_TAGS: ['form', 'input', 'button', 'textarea', 'select', 'option', 'label', 'dialog', 'video', 'audio', 'source', 'track', 'picture', 'map', 'area', 'slot', 'template'],
  FORBID_ATTR: ['srcset', 'ping', 'autofocus', 'tabindex', 'contenteditable', 'popover', 'action', 'poster', 'background', 'cite'],
  ALLOWED_URI_REGEXP: /^(?:https?:|mailto:|tel:|mail-file:|mail-picture:|data:image\/(?:png|jpe?g|gif|webp|bmp)[;,]|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
};

/** The colours and letters of the page around it, for a mail that has none of its own. */
export type Look = { text: string; quiet: string; link: string; quote: string; line: string; font: string; size: string };
const LIGHT: Look = { text: '#1c1c1a', quiet: '#57524a', link: '#1756c4', quote: 'rgba(127,120,110,.1)', line: '#e6e0d6', font: 'system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans","Noto Sans Devanagari",sans-serif', size: '15px/1.5' };
const DARK: Look = { ...LIGHT, text: '#e9e7e2', quiet: '#b5b0a6', link: '#8fb8ff', line: '#3b382f' };

export type Colours = 'always' | 'light' | 'never';
/**
 * When a mail takes our look: `always` when it has no colours of its own, `light` when it only colours some words (they were chosen for white paper),
 * `never` when it brings a ground or styles. What does not take ours stands on white paper, as its sender expects.
 */
export function coloursOf(html: string): Colours {
  // The note behind a link that lies is ours and says nothing about the mail.
  const own = html.replace(/<small style="all:[^"]*">/g, ''), tags = own.match(/<style[\s>]|<[a-z](?:[^>"']|"[^"]*"|'[^']*')*>/gi) ?? [];
  if (tags.some((tag) => /^<style/i.test(tag) || /[\s"]style="[^"]*background/i.test(tag) || /\s(?:bgcolor|background)=/i.test(tag))) return 'never';
  return tags.some((tag) => /[\s"]style="(?:[^"]*[;\s])?color\s*:/i.test(tag) || /\scolor=/i.test(tag)) ? 'light' : 'always';
}
export const takesOurs = (colours: Colours, dark: boolean): boolean => colours === 'always' || (colours === 'light' && !dark);

export type Kind = 'file' | 'picture';
const ID = /^[\w.-]+$/;
/** The name under which a picture in a look waits for its address. */
const waiting = (kind: string, id: string) => `--mail-${kind}-${id.replace(/\W/g, '_')}`;
/** A style with everything in it, or one tag. */
const TAGS = /<style[^]*?<\/style>|<(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
/**
 * Makes cleaned HTML ready for the page: a marker becomes a place that waits for its address (`fillIn`) and is nothing until then,
 * and a word of forty letters and more, mostly an address, gets places where it may be broken. Without them one word makes the whole mail wide.
 */
export function ready(html: string): { html: string; /** The mail's own pictures that are shown in it. */ files: string[] } {
  const files = new Set<string>(), note = (kind: string, id: string) => { if (kind === 'file') files.add(id); };
  const looks = (css: string) => css.replace(/url\(\s*(?:&quot;|["'])?mail-(file|picture):([\w.-]+)(?:&quot;|["'])?\s*\)/g, (_all, kind: string, id: string) => { note(kind, id); return `var(${waiting(kind, id)},none)`; });
  // Only in a tag and in a style. A person can write such words too, and they would hide a file from the list.
  const marked = html.replace(TAGS, (piece) => /^<style/i.test(piece) ? looks(piece) : piece
    .replace(/\ssrc="mail-(file|picture):([\w.-]+)"/g, (_all, kind: string, id: string) => { note(kind, id); return ` data-${kind}="${id}"`; }).replace(/\sstyle="[^"]*"/g, looks));
  return { html: breakLongWords(withoutSets(marked)), files: [...files] };
}
/**
 * Firefox fetches the pictures of a `srcset` before it has read the policy in the head, so the policy cannot stop them. Cleaned HTML has none.
 * Should one ever get here, its name is broken: written like this it is no attribute any more, and as a word in the text it still reads the same.
 */
const withoutSets = (html: string): string => html.replace(/srcset/gi, (word) => `${word.slice(0, 3)}&#${word.charCodeAt(3)};${word.slice(4)}`);
function breakLongWords(html: string): string {
  return html.replace(/<style[^]*?<\/style>|<(?:[^>"']|"[^"]*"|'[^']*')*>|[!-;=-~]{41,}/gi, (piece) => piece.startsWith('<') ? piece : piece.replace(/(?:&[^;]{1,31};|[^&]|&){20}/g, '$&<wbr>'));
}

export type MessagePage = {
  /** Cleaned HTML with the markers of the contract. Left out: the page is empty, and its mail is put into `#mail` afterwards. */
  html?: string;
  /** The page around it is dark. */
  dark: boolean;
  /** White paper in place of our look. Worked out from `html` when it is there; `takesOurs` says it for an empty page. */
  paper?: boolean; look?: Look;
  /** Where our own server is: `https://mail.example`. Pictures come only from there. */
  origin: string;
  /** What `addresses` answered, or addresses of a local copy (`blob:`), when they are known already. The rest waits for `fillIn`. */
  files?: Record<string, string>; pictures?: Record<string, string>;
  /** The mail brings paper of its own that reaches from edge to edge. */
  bleed?: boolean;
};

export function messagePage({ html = '', dark, paper = !takesOurs(coloursOf(html), dark), look = dark ? DARK : LIGHT, origin, files = {}, pictures = {}, bleed = false }: MessagePage): string {
  const own = paper ? null : safe(look), scheme = own && dark ? 'dark' : 'light', known = ([['file', files], ['picture', pictures]] as const)
    .flatMap(([kind, all]) => Object.entries(all).flatMap(([id, url]) => { const address = safeAddress(url); return address && ID.test(id) ? [{ kind, id, address }] : []; }));
  const filled = known.reduce((all, { kind, id, address }) => all.replaceAll(` data-${kind}="${id}"`, ` data-${kind}="${id}" src="${address.replaceAll('&', '&amp;')}"`), html && ready(html).html);
  const looks = own
    ? `#mail{font:400 ${own.size} ${own.font};color:${own.text};-webkit-font-smoothing:antialiased}p,ul,ol,blockquote,pre{margin:0}p+*,ul+*,ol+*,blockquote+*,*+blockquote,pre+*{margin-top:11px}ul,ol{padding-left:20px}li+li{margin-top:3px}
a{color:${own.link};text-underline-offset:2px}strong,b{font-weight:600}blockquote{padding:8px 12px;border-radius:10px;background:${own.quote};color:${own.quiet}}hr{border:0;border-top:1px solid ${own.line};margin:14px 0}pre,code{font-size:13px}img{border-radius:8px}`
    : `html,#mail{background:#fff}#mail{color:#1c1c1a;font:14px/1.5 Arial,Helvetica,"Noto Sans","Noto Sans Devanagari",sans-serif;${bleed ? '' : 'padding:14px 16px'}}a{color:#1756c4}`;
  // The title and the empty `lang` are for people who hear the page.
  return `<!DOCTYPE html><html lang="" style="${STILL};overflow:hidden!important"><head><meta charset="utf-8"><title>Message</title><meta http-equiv="Content-Security-Policy" content="${policy(origin)}"><meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="${scheme}"><style>
:root{color-scheme:${scheme};-webkit-text-size-adjust:100%${known.map(({ kind, id, address }) => `;${waiting(kind, id)}:url("${address}")`).join('')}}
#mail{overflow-wrap:break-word}pre{white-space:pre-wrap}table{max-width:100%;font-size:inherit}img{max-width:100%;box-sizing:border-box}img:is([data-file],[data-picture]){height:auto}
img:not([src]){display:inline-block;min-height:28px;overflow:hidden;padding:4px 8px;border-radius:6px;background:rgba(127,120,110,.16);font:12px/18px Arial,sans-serif;color:inherit}img:not([src])[alt=""]{background:rgba(127,120,110,.1)}
${looks}
@media (max-width:600px){table{max-width:100%!important;min-width:0!important;table-layout:auto!important}td,th,div,p,center,section{max-width:100%!important;min-width:0!important;box-sizing:border-box!important}:is(table,td,th,col):is([width],[style*="width:"]):not([width$="%"],[style*="%"]){width:auto!important}img{max-width:100%!important;height:auto!important}}
</style></head><body style="${STILL};overflow-x:auto!important;overflow-y:hidden!important"><div id="mail" style="${INSIDE}">${filled}</div></body></html>`;
}

// On the elements themselves, because the styles of the mail come later and must not hide the page, or move it out of the measure.
const STILL = 'display:block!important;position:static!important;margin:0!important;padding:0!important;width:auto!important;min-width:0!important;max-width:none!important;height:auto!important;min-height:0!important;max-height:none!important;float:none!important;opacity:1!important;visibility:visible!important;transform:none!important';
const INSIDE = 'display:flow-root!important;position:relative!important;margin:0!important;width:auto!important;min-width:0!important;max-width:none!important;overflow:visible!important;height:auto!important;min-height:0!important;max-height:none!important;float:none!important;box-sizing:border-box!important;opacity:1!important;visibility:visible!important;transform:none!important';

function policy(origin: string): string {
  const own = /^https?:\/\/[\w.:[\]-]+$/.test(origin) ? `${origin}/api/signed/ ` : '';
  return `default-src 'none'; script-src 'none'; img-src ${own}data: blob:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'`;
}
const safe = (look: Look): Look => Object.fromEntries(Object.entries(look).map(([name, value]) => [name, /[<>{};]/.test(value) ? LIGHT[name as keyof Look] : value])) as Look;
const safeAddress = (address: string): string | null => (/^(?:https?:\/\/|\/(?!\/)|blob:|data:image\/)[^\s"'<>()\\]+$/.test(address) ? address : null);

/** What is needed of a browser's document. The server's part of the code does not know a browser. */
type Styled = { style: { setProperty(name: string, value: string, important?: string): void; removeProperty(name: string): string } };
type Doc = {
  documentElement: Styled & { clientWidth: number }; body: { scrollWidth: number } | null;
  getElementById(id: string): (Styled & { getBoundingClientRect(): { height: number } }) | null;
  querySelectorAll(what: string): Iterable<unknown>;
};
/** Puts an address where a marker was. Anything but a plain address is not taken. `at`: the element whose looks wait for it, when the page holds more than one mail. */
export function fillIn(doc: Doc, kind: Kind, id: string, address: string, at: Styled = doc.documentElement): void {
  const url = safeAddress(address);
  if (!url || !ID.test(id)) return;
  for (const img of doc.querySelectorAll(`img[data-${kind}="${id}"]`) as Iterable<{ src: string }>) img.src = url;
  at.style.setProperty(waiting(kind, id), `url("${url}")`);
}
/**
 * Fits the mail into its frame and says how high the frame has to be. A mail made for a wide screen is drawn smaller, down to half; what is wider still can be moved sideways.
 * `anew`: false when only the height can have changed. It uses nothing outside of itself, so that a test can run it in any page.
 */
export function fit(doc: Doc | null, anew = true): number {
  const mail = doc?.getElementById('mail');
  if (!doc?.body || !mail) return 0;
  const width = doc.documentElement.clientWidth;
  if (anew) {
    mail.style.removeProperty('zoom');
    const needs = doc.body.scrollWidth;
    if (width && needs > width + 1) mail.style.setProperty('zoom', String(Math.max(0.5, width / needs)), 'important');
  }
  return Math.ceil(mail.getBoundingClientRect().height) + (doc.body.scrollWidth > width + 1 ? 16 : 0);
}

/**
 * What a `mailto:` address says: everyone in it, the subject and the text. It is read by hand, because a plus is a plus here, and because nothing
 * that is written badly may stop anything: it stays as it is.
 */
export function mailtoOf(address: string): { to: string[]; cc: string[]; bcc: string[]; subject: string; text: string } | null {
  if (!/^mailto:/i.test(address)) return null;
  const read = (text: string) => text.replace(/(?:%[0-9a-f]{2})+/gi, (coded) => { try { return decodeURIComponent(coded); } catch { return coded; } });
  const [people = '', ...rest] = address.slice(7, 20_000).split('?'), fields = new Map<string, string>();
  for (const field of rest.join('?').split('&')) {
    const at = field.indexOf('='), name = read(field.slice(0, Math.max(at, 0))).trim().toLowerCase();
    if (name && !fields.has(name)) fields.set(name, field.slice(at + 1));
  }
  const all = (...lists: string[]) => lists.flatMap((list) => list.split(',')).map((one) => read(one).trim()).filter(Boolean).slice(0, 100);
  return { to: all(people, fields.get('to') ?? ''), cc: all(fields.get('cc') ?? ''), bcc: all(fields.get('bcc') ?? ''), subject: read(fields.get('subject') ?? ''), text: read(fields.get('body') ?? '').replace(/\r\n?/g, '\n') };
}
