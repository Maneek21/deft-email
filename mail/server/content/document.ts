/**
 * The document that shows one mail, for the `srcdoc` of a frame. The page and the server can both use this file: it needs nothing around it.
 * It runs no script and loads nothing from outside, whatever the HTML in it says: the HTML is cleaned first (`html.ts`), and this is the wall behind that.
 * The page around it must have a policy of its own as a header (`img-src 'self'` and so on, as `http.ts` sends it). The frame takes it over from its first moment, before it reads the one in here.
 *
 *   frame.sandbox = FRAME_SANDBOX;
 *   frame.srcdoc = frameDocument({ html, theme, origin: location.origin, files, pictures });
 *   // Give the page itself the same `color-scheme` as the theme, otherwise browsers put a plain colour behind the frame.
 *   frame.onload = () => frame.style.height = `${frameHeight(frame.contentDocument)}px`;   // again when a picture arrives and when the width changes
 */

/** Same origin, so that the page can measure and catch clicks. Never add `allow-scripts`: the two together open the frame. */
export const FRAME_SANDBOX = 'allow-same-origin allow-popups allow-popups-to-escape-sandbox';

/**
 * Settings for DOMPurify, for a page that cleans the HTML once more: `purify.sanitize(html, CLEAN_AGAIN)`. Tested: it finds nothing to take out, and our markers stay.
 * Its rule for addresses is asked about every attribute, so the last part of it lets plain values like `_blank` through.
 */
export const CLEAN_AGAIN = { FORCE_BODY: true, ADD_ATTR: ['target'], ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|mail-file|mail-picture):|data:image\/|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i };

export type FrameMail = {
  /** Cleaned HTML with the markers of the contract. */
  html: string;
  theme: 'light' | 'dark';
  /** Where our own server is: `https://mail.example`. Pictures come only from there. */
  origin: string;
  /** What `addresses` answered, or addresses of a local copy (`blob:`). A picture without one shows its description. */
  files?: Record<string, string>; pictures?: Record<string, string>;
  /** The page's own colours and letters. */
  look?: { text?: string; link?: string; font?: string; size?: string };
};

export function frameDocument(mail: FrameMail): string {
  const own = ownColours(mail.html), dark = mail.theme === 'dark' && !own;
  const text = plain(mail.look?.text) ?? (dark ? '#e9e7e2' : '#1c1c1a'), link = plain(mail.look?.link) ?? (dark ? '#8fb8ff' : '#1756c4');
  const font = plain(mail.look?.font) ?? 'system-ui,-apple-system,"Segoe UI",Roboto,"Noto Sans","Noto Sans Devanagari",sans-serif', size = plain(mail.look?.size) ?? '15px';
  // A mail with colours of its own was made for white paper. In the dark it gets that paper, so that nothing in it becomes unreadable.
  const paper = mail.theme === 'dark' && own;
  const colours = paper ? 'background:#fff;color:#1c1c1a;padding:16px;border-radius:8px' : `background:transparent;color:${text}`;
  return `<!DOCTYPE html><html style="${BARE}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy(mail.origin)}"><meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off"><meta name="viewport" content="width=device-width"><base target="_blank"><style>
:root{color-scheme:${dark ? 'dark' : 'light'}}
#mail{${colours};font:${size}/1.5 ${font};overflow-wrap:break-word}
a{color:${paper ? '#1756c4' : link}}
p{margin:0 0 1em}p:last-child{margin-bottom:0}
blockquote{margin:0 0 0 .6em;padding-left:.8em;border-left:2px solid #9a988f}
pre{white-space:pre-wrap}
table{max-width:100%;font-size:inherit}
img{max-width:100%;box-sizing:border-box}
img:not([src]):not([alt=""]){display:inline-block;padding:2px 6px;border:1px dashed #9a988f;font-size:12px;height:auto}
@media (max-width:600px){table{max-width:100%!important;min-width:0!important;table-layout:auto!important}td,th,div,p,center,section{max-width:100%!important;min-width:0!important;box-sizing:border-box!important}
:is(table,td,th,col):is([width],[style*="width:"]):not([width$="%"],[style*="%"]){width:auto!important}img{max-width:100%!important;height:auto!important}}
</style></head><body style="${BARE}"><div id="mail" style="${WRAP}">${withAddresses(breakLongWords(withoutSets(mail.html)), mail.files ?? {}, mail.pictures ?? {})}</div></body></html>`;
}

/** How high the frame has to be to show everything. */
export function frameHeight(document: { getElementById(id: string): { getBoundingClientRect(): { height: number } } | null } | null): number {
  return Math.ceil(document?.getElementById('mail')?.getBoundingClientRect().height ?? 0);
}

// On the elements themselves, because the styles of the mail come later and must not win.
const BARE = 'display:block!important;position:static!important;margin:0!important;padding:0!important;width:auto!important;height:auto!important;min-height:0!important;max-height:none!important;float:none!important;opacity:1!important;visibility:visible!important';
const WRAP = 'display:flow-root!important;position:relative!important;margin:0!important;width:auto!important;max-width:none!important;height:auto!important;min-height:0!important;max-height:none!important;float:none!important;overflow-x:auto!important;overflow-y:hidden!important;box-sizing:border-box!important;opacity:1!important;visibility:visible!important';

function policy(origin: string): string {
  const own = /^https?:\/\/[\w.:[\]-]+$/.test(origin) ? `${origin}/api/signed/ ` : '';
  return `default-src 'none'; script-src 'none'; img-src ${own}data: blob:; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'`;
}

const plain = (value: string | undefined): string | null => value && !/[<>{};]/.test(value) ? value : null;

/** The mail chose a colour or a background somewhere. The note behind a link that lies is ours and does not count. */
function ownColours(html: string): boolean {
  return /[\s;"{](?:background(?:-color|-image)?|color)\s*:|\s(?:bgcolor|color|background)="/i.test(html.replace(/<small style="all:[^"]*">/g, ''));
}

/** Puts real addresses in the place of the markers. Without one a picture loses its address, so the browser asks for nothing. */
export function withAddresses(html: string, files: Record<string, string>, pictures: Record<string, string>): string {
  const find = (kind: string, id: string): string | null => {
    const from = kind === 'mail-file' ? files : pictures;
    const address = Object.hasOwn(from, id) ? from[id]! : '';
    return /^(?:https?:\/\/|\/(?!\/)|blob:|data:image\/)[^\s"'<>()\\]+$/.test(address) ? address : null;
  };
  return html
    .replace(/\ssrc="(mail-file|mail-picture):([\w.-]+)"/g, (_all, kind: string, id: string) => { const address = find(kind, id); return address ? ` src="${address.replaceAll('&', '&amp;')}"` : ''; })
    .replace(/url\((?:&quot;|["'])?(mail-file|mail-picture):([\w.-]+)(?:&quot;|["'])?\)/g, (_all, kind: string, id: string) => {
      const address = find(kind, id);
      // Written the way that is right in a style element and in an attribute alike.
      return address ? `url(${address.replaceAll('&', '\\26 ')})` : 'none';
    });
}

/**
 * Firefox fetches the pictures of a `srcset` before it has read the policy in the head, so the policy cannot stop them. Cleaned HTML has none.
 * Should one ever get here, its name is broken: written like this it is no attribute any more, and as a word in the text it still reads the same.
 */
const withoutSets = (html: string): string => html.replace(/srcset/gi, (word) => `${word.slice(0, 3)}&#${word.charCodeAt(3)};${word.slice(4)}`);

/** A word of forty letters and more, mostly an address, gets places where it may be broken. Without them one word makes the whole mail wide. */
function breakLongWords(html: string): string {
  return html.replace(/<style[^]*?<\/style>|<(?:[^>"']|"[^"]*"|'[^']*')*>|[!-;=-~]{41,}/gi, (piece) => piece.startsWith('<') ? piece : piece.replace(/(?:&[^;]{1,31};|[^&]|&){20}/g, '$&<wbr>'));
}
