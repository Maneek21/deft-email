import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { fit as fitted, FRAME_SANDBOX, mailtoOf, takesOurs } from '../../../shared/message-page.ts';
import type { Message } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { ask } from '../lib/deeds.ts';
import { clean, facesReady, fillIn, forgetCleaned, lend, prepare } from '../lib/html.ts';
import { mail, useApp, useMail } from '../lib/store.ts';
import { nameOf } from '../lib/text.ts';
import { wordsOf } from '../hand/link.ts';
import { compose } from '../write/index.tsx';

mail.onForget(forgetCleaned);
/** Whether pictures of this sender are shown without a question. Anybody can write a name over a mail, so one whose sender does not add up is asked about all the same. */
export const showsFrom = (m: typeof mail, { from, warning }: Message) => warning === null && m.shows.has(from.email.toLowerCase());

/**
 * One message in a frame of its own: no scripts, its looks stay inside, nothing loads from outside. The text is written into the
 * frame and measured from here before the browser paints, so it is there at once and nothing jumps.
 */
export function MessageFrame({ message, html, title }: { message: Message; html: string; title: string }) {
  const frame = useRef<HTMLIFrameElement>(null), dark = useApp((s) => s.dark), always = useMail((m) => m.me?.settings.pictures === 'show' || showsFrom(m, message)), [asked, setAsked] = useState(false);
  const part = useMemo(() => clean(html), [html]), ours = takesOurs(part.plain, dark), outside = html.includes('mail-picture:'), show = outside && (always || asked);
  const page = useRef<Document | null>(null);

  useLayoutEffect(() => {
    const el = frame.current!, first = part.body.firstElementChild, bleed = !ours && Boolean((first?.matches('table') ? first : first?.querySelector(':scope > table'))?.matches('[width="100%"], [bgcolor]'));
    const { doc, page: inside } = prepare(el, ours, dark, bleed), urls: string[] = [];
    let width = 0, height = 0, going = true;
    page.current = doc;
    doc.documentElement.toggleAttribute('data-off', outside && !show);
    inside.append(doc.importNode(part.body, true));
    const fit = () => {
      if (!el.isConnected || !inside.isConnected) return;
      const next = fitted(doc, el.clientWidth !== width);
      width = el.clientWidth;
      if (next !== height) { height = next; el.style.height = `${next}px`; }
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(inside); watch.observe(el);
    if (!doc.fonts.size) void facesReady.then(() => { if (going) { lend(doc); fit(); } });
    doc.addEventListener('load', fit, true);
    // Keys work here too, and a mail address opens the editor. Other links are the browser's own.
    doc.addEventListener('keydown', (event) => {
      // A link keeps Enter for itself, as everywhere.
      if (/^(Enter| )$/.test(event.key) && (event.target as Element).closest?.('a, summary')) return;
      const same = new KeyboardEvent('keydown', { key: event.key, code: event.code, shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey, altKey: event.altKey, modifierAltGraph: event.getModifierState('AltGraph'), bubbles: true, cancelable: true });
      if (!el.dispatchEvent(same)) event.preventDefault();
    });
    doc.addEventListener('click', (event) => {
      const said = mailtoOf((event.target as Element).closest?.('a')?.getAttribute('href') ?? '');
      if (!said) return;
      event.preventDefault();
      const { subject, text } = said, to = said.to.map((one) => { const [, name = '', email = one] = /^([^<]*)<([^<>]+)>$/.exec(one) ?? []; return { name: name.trim(), email: email.trim() }; });
      compose('new', { to, ...wordsOf({ subject, text }) });
    });
    if (part.files.length) void mail.pictures(message, part.files, (file, blob) => { if (!going) return; const url = URL.createObjectURL(blob); urls.push(url); fillIn(doc, 'file', file, url); }).catch(() => { /* the words are there; the pictures come the next time */ });
    return () => { going = false; watch.disconnect(); urls.forEach((url) => URL.revokeObjectURL(url)); page.current = null; };
  }, [part, ours, dark, message.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!show) return;
    const doc = page.current;
    doc?.documentElement.removeAttribute('data-off');
    void ask(mail.call('addresses', { at: { id: message.id }, in: { outside: true } }).catch((error: unknown) => { setAsked(false); if (always && error instanceof Trouble && error.passing) return null; throw error; }))
      .then((one) => { if (one && doc && doc === page.current) for (const [id, url] of Object.entries(one.pictures)) fillIn(doc, 'picture', id, url); });
  }, [show, always, message.id, part, ours, dark]);

  return <div className="html-mail" data-paper={!ours || undefined}>
    {outside && !show && <div className="line-note"><ImageOff size={14} strokeWidth={1.5} aria-hidden="true" /><span className="grow">Pictures are off for your privacy.</span><button type="button" className="btn ghost small" onClick={() => setAsked(true)}>Show pictures</button>{!message.mine && !message.warning && <button type="button" className="btn ghost small" onClick={() => mail.showFrom(message.from.email, true)}><span className="ellipsis">Always from {nameOf(message.from)}</span></button>}</div>}
    <iframe ref={frame} title={title} className="mail-frame" sandbox={FRAME_SANDBOX} />
  </div>;
}
