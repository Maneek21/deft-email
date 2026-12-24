import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import type { Message } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { ask } from '../lib/actions.ts';
import { clean, facesReady, fillIn, lend, prepare } from '../lib/html.ts';
import { mail, useApp, useMail } from '../lib/store.ts';
import { compose } from '../write/index.tsx';

/**
 * One message in a frame of its own: no scripts, its looks stay inside, nothing loads from outside. The text is written into the
 * frame and measured from here before the browser paints, so it is there at once and nothing jumps.
 */
export function MessageFrame({ message, html, title }: { message: Message; html: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null), dark = useApp((s) => s.dark), always = useMail((m) => m.me?.settings.pictures === 'show'), [asked, setAsked] = useState(false);
  const part = useMemo(() => clean(html), [html]), ours = part.plain === 'always' || (part.plain === 'light' && !dark), outside = html.includes('mail-picture:'), show = outside && (always || asked);
  const page = useRef<Document | null>(null);

  useLayoutEffect(() => {
    const el = frame.current!, first = part.body.firstElementChild, bleed = !ours && Boolean((first?.matches('table') ? first : first?.querySelector(':scope > table'))?.matches('[width="100%"], [bgcolor]'));
    const { doc, page: inside } = prepare(el, ours, dark, bleed), urls: string[] = [];
    let width = 0, height = 0, going = true;
    page.current = doc;
    inside.append(doc.importNode(part.body, true));
    const fit = () => {
      if (!el.isConnected || !inside.isConnected) return;
      if (el.clientWidth !== width) {
        // A mail made for a wide screen is drawn smaller, down to half. What is wider still can be moved sideways.
        width = el.clientWidth;
        inside.style.removeProperty('zoom');
        const needs = doc.body.scrollWidth;
        if (width && needs > width + 1) inside.style.setProperty('zoom', String(Math.max(0.5, width / needs)), 'important');
      }
      const next = Math.ceil(inside.getBoundingClientRect().height) + (doc.body.scrollWidth > width + 1 ? 16 : 0);
      if (next !== height) { height = next; el.style.height = `${next}px`; }
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(inside); watch.observe(el);
    if (!doc.fonts.size) void facesReady.then(() => { if (going) { lend(doc); fit(); } });
    doc.addEventListener('load', fit, true);
    // Keys work here too, and a mail address opens the editor. Other links are the browser's own.
    doc.addEventListener('keydown', (event) => { const same = new KeyboardEvent('keydown', { key: event.key, code: event.code, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, bubbles: true, cancelable: true }); if (!el.dispatchEvent(same)) event.preventDefault(); });
    doc.addEventListener('click', (event) => {
      const href = (event.target as Element).closest?.('a')?.getAttribute('href') ?? '';
      if (!/^mailto:/i.test(href)) return;
      event.preventDefault();
      const email = decodeURIComponent(href.slice(7).split('?')[0]!);
      if (email) compose('new', { to: [{ name: '', email }] });
    });
    if (part.files.length) void mail.pictures(message, part.files, (file, blob) => { if (!going) return; const url = URL.createObjectURL(blob); urls.push(url); fillIn(doc, 'file', file, url); }).catch(() => { /* the words are there; the pictures come the next time */ });
    return () => { going = false; watch.disconnect(); urls.forEach((url) => URL.revokeObjectURL(url)); page.current = null; };
  }, [part, ours, dark, message.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!show) return;
    const doc = page.current;
    void ask(mail.call('addresses', { at: { id: message.id }, in: { outside: true } }).catch((error: unknown) => { setAsked(false); if (always && error instanceof Trouble && error.passing) return null; throw error; }))
      .then((one) => { if (one && doc && doc === page.current) for (const [id, url] of Object.entries(one.pictures)) fillIn(doc, 'picture', id, url); });
  }, [show, always, message.id, part, ours, dark]);

  return <div className="html-mail" data-paper={!ours || undefined}>
    {outside && !show && <div className="line-note"><ImageOff size={14} strokeWidth={1.5} aria-hidden="true" /><span className="grow">Pictures are off, so the sender does not learn that you opened this.</span><button type="button" className="btn ghost small" onClick={() => setAsked(true)}>Show pictures</button></div>}
    <iframe ref={frame} title={title} className="mail-frame" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" />
  </div>;
}
