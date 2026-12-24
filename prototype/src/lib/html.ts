export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
/** Plain text with blank lines, "- " lists and **bold** to the few tags a message uses. */
export function md(text: string): string {
  return text.split(/\n{2,}/).map((block) => {
    const lines = block.split('\n');
    if (lines.every((line) => line.startsWith('- '))) return `<ul>${lines.map((line) => `<li>${inline(line.slice(2))}</li>`).join('')}</ul>`;
    return `<p>${lines.map(inline).join('<br>')}</p>`;
  }).join('');
}
const plain = new Map<string, string>();
/** The words of a message, for the list, search and Defty. Kept, as the list asks for the same ones again and again. */
export function toText(html: string): string {
  let text = plain.get(html);
  if (text === undefined) {
    text = html.replace(/<\/(p|li|div|h\d|blockquote)>|<br\s*\/?>/g, ' \n').replace(/<[^>]+>/g, '').replace(/&nbsp;|\u00a0/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').trim();
    if (plain.size > 12000) plain.clear();
    plain.set(html, text);
  }
  return text;
}
export const oneLine = (html: string) => toText(html).replace(/\s+/g, ' ');
/** The first words that say something: a list has no room for "Hi Ines,". */
export const gist = (html: string) => { const text = oneLine(html), rest = text.replace(/^(hi|hello|dear|good morning|morning|bonjour|hey)\b[^,.!?]{0,34}[,.!]\s+/i, ''); return rest.length > 8 ? rest[0].toUpperCase() + rest.slice(1) : text; };

const ALLOWED = new Set(['P', 'BR', 'DIV', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'A', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'SPAN']);
/** What a person pastes or writes, cut down to the tags a message may hold. */
export function clean(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const walk = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return esc(node.textContent ?? '');
    if (!(node instanceof Element)) return '';
    const inside = [...node.childNodes].map(walk).join('');
    if (['SCRIPT', 'STYLE', 'TITLE', 'META', 'LINK'].includes(node.tagName)) return '';
    if (/^H[1-6]$/.test(node.tagName)) return `<p><strong>${inside}</strong></p>`;
    if (!ALLOWED.has(node.tagName)) return inside;
    const tag = node.tagName.toLowerCase();
    if (tag === 'br') return '<br>';
    if (tag === 'span') return inside;
    if (tag === 'a') { const href = node.getAttribute('href') ?? ''; return /^(https?:|mailto:)/i.test(href) ? `<a href="${esc(href)}">${inside}</a>` : inside; }
    return `<${tag}>${inside}</${tag}>`;
  };
  // Words that stand on their own get a paragraph, as every other line has one.
  const out: string[] = [];
  let loose = '';
  const flush = () => { if (loose.trim()) out.push(`<p>${loose}</p>`); loose = ''; };
  for (const node of doc.body.childNodes) { if (node instanceof Element && /^(P|DIV|UL|OL|BLOCKQUOTE|H[1-6])$/.test(node.tagName)) { flush(); out.push(walk(node)); } else loose += walk(node); }
  flush();
  return out.join('');
}
export const isEmpty = (html: string) => toText(html).trim() === '';
export const size = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
