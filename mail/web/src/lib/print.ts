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
  for (const message of thread.messages) {
    const box = doc.createElement('section'), inside = doc.createElement('div'), part = clean(message.html);
    box.style.cssText = 'border-top:1px solid #bbb;padding:10px 0 14px';
    box.append(el('p', people([message.from]), 'margin:0;font-weight:700'), el('p', `${whenFull(message.at)}. To ${people(message.to)}${message.cc.length ? `. Cc ${people(message.cc)}` : ''}`, 'margin:0 0 10px;font-size:12px;color:#555'), inside);
    const shadow = inside.attachShadow({ mode: 'open' });
    shadow.append(doc.importNode(part.body, true));
    const files = message.files.filter((one) => !part.files.includes(one.id));
    if (files.length) box.append(el('p', `Files: ${files.map((one) => one.name).join(', ')}`, 'margin:10px 0 0;font-size:12px;color:#555'));
    doc.body.append(box);
    if (part.files.length) await mail.pictures(message, part.files, (file, blob) => { const url = URL.createObjectURL(blob); urls.push(url); for (const img of shadow.querySelectorAll<HTMLImageElement>('img[data-file]')) if (img.dataset.file === file) img.src = url; fillIn(doc, 'file', file, url); }).catch(() => {});
  }
  await Promise.all([...doc.querySelectorAll('section > div')].flatMap((one) => [...one.shadowRoot?.querySelectorAll('img[src]') ?? []].map((img) => (img as HTMLImageElement).decode().catch(() => {}))));
  const view = frame.contentWindow!, away = () => { frame.remove(); urls.forEach((url) => URL.revokeObjectURL(url)); };
  view.addEventListener('afterprint', () => setTimeout(away, 0));
  view.focus();
  view.print();
  // Some browsers never say that they are done.
  setTimeout(away, 600_000);
}
