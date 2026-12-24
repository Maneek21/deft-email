/** A thread on paper: all its messages, unfolded, each with its own looks. */
import type { Address, Thread } from '../../../shared/types.ts';
import { clean, fillIn, prepare } from './html.ts';
import { mail } from './store.ts';
import { whenFull } from './time.ts';

const people = (all: Address[]) => all.map((one) => (one.name ? `${one.name} <${one.email}>` : one.email)).join(', ');
export async function printThread(thread: Thread): Promise<void> {
  const frame = document.createElement('iframe'), urls: string[] = [];
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.className = 'print-frame'; frame.title = 'For the printer'; frame.setAttribute('aria-hidden', 'true'); frame.tabIndex = -1;
  document.body.append(frame);
  const { doc, page } = prepare(frame, false, false, true), el = (tag: string, text: string, style: string) => { const one = doc.createElement(tag); one.textContent = text; one.style.cssText = style; return one; };
  doc.title = thread.subject;
  // On paper it runs over as many pages as it needs.
  page.remove();
  doc.documentElement.style.cssText = ''; doc.body.style.cssText = 'margin:0;font:14px/1.5 Arial,Helvetica,sans-serif;color:#222';
  doc.body.append(el('h1', thread.subject, 'font:400 22px/1.3 Georgia,serif;margin:0 0 8px'));
  for (const [i, message] of thread.messages.entries()) {
    // What the first one quotes stands nowhere else in the thread. Under the later ones it is what stands above them.
    const parts = [message.html, ...(i === 0 && message.quoted ? [message.quoted] : [])].map(clean), box = doc.createElement('section');
    box.style.cssText = 'border-top:1px solid #bbb;padding:10px 0 14px';
    box.append(el('p', people([message.from]), 'margin:0;font-weight:700'), el('p', `${whenFull(message.at)}. To ${people(message.to)}${message.cc.length ? `. Cc ${people(message.cc)}` : ''}`, 'margin:0 0 10px;font-size:12px;color:#555'));
    const pages = parts.map((part, n) => { const inside = el('div', '', n ? 'margin-top:10px;padding-left:10px;border-left:2px solid #ccc' : ''), shadow = inside.attachShadow({ mode: 'open' }); shadow.append(doc.importNode(part.body, true)); box.append(inside); return shadow; });
    const shown = [...new Set(parts.flatMap((part) => part.files))], files = message.files.filter((one) => !shown.includes(one.id));
    if (files.length) box.append(el('p', `Files: ${files.map((one) => one.name).join(', ')}`, 'margin:10px 0 0;font-size:12px;color:#555'));
    doc.body.append(box);
    // The files of two mails can have the same name, so an address counts only inside of its own message.
    if (shown.length) await mail.pictures(message, shown, (file, blob) => { const url = URL.createObjectURL(blob); urls.push(url); for (const one of pages) for (const img of one.querySelectorAll<HTMLImageElement>('img[data-file]')) if (img.dataset.file === file) img.src = url; fillIn(doc, 'file', file, url, box); }).catch(() => {});
  }
  await Promise.all([...doc.querySelectorAll('section > div')].flatMap((one) => [...one.shadowRoot?.querySelectorAll('img[src]') ?? []].map((img) => (img as HTMLImageElement).decode().catch(() => {}))));
  const view = frame.contentWindow!, away = () => { frame.remove(); urls.forEach((url) => URL.revokeObjectURL(url)); };
  view.addEventListener('afterprint', () => setTimeout(away, 0));
  view.focus();
  view.print();
  // Some browsers never say that they are done.
  setTimeout(away, 600_000);
}
