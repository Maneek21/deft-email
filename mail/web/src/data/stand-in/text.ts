export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\[picture:([\w-]+)\]/g, '<img src="mail-file:$1" alt="" width="480" height="270">');
/** Plain text with blank lines, "- " lists and **bold**, as the few tags a mail uses. */
export const md = (text: string) => text.split(/\n{2,}/).map((block) => {
  const lines = block.split('\n');
  return lines.every((line) => line.startsWith('- ')) ? `<ul>${lines.map((line) => `<li>${inline(line.slice(2))}</li>`).join('')}</ul>` : `<p>${lines.map(inline).join('<br>')}</p>`;
}).join('');
export const plain = (html: string) => html.replace(/<style>[^]*?<\/style>/g, '').replace(/<\/(p|li|div|h\d|tr)>|<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
