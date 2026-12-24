/** Plain words and the HTML of a draft, both ways. For as long as the editor writes only plain text. */
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export const toHtml = (text: string): string => (text.trim() ? text.replace(/\s+$/, '').split(/\n{2,}/).map((part) => `<p>${escape(part).replace(/\n/g, '<br>')}</p>`).join('') : '');
export function toText(html: string): string {
  const page = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, '$&\n\n'), 'text/html');
  return (page.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim();
}
