/** The way out of a list, as the list itself writes it. Nothing here leaves a list by itself: a person presses first. */
import type { Message } from '../../shared/types.ts';
import { looksLikeEmail } from './addresses.ts';
import { webAddress } from './html.ts';
import type { Headers } from './headers.ts';

export type WayOut = NonNullable<Message['unsubscribe']> & {
  /** For `press` and `page`. */
  url: string | null;
  /** For `mail`: what the sending session sends, from the address the list knows. */
  mail: { to: string; subject: string; text: string } | null;
};

export function wayOut(headers: Headers): WayOut | null {
  const raw = headers.all('list-unsubscribe').join(', ');
  if (!raw) return null;
  let addresses = [...raw.slice(0, 20_000).matchAll(/<([^<>]+)>/g)].map((found) => found[1]!.replace(/\s+/g, '')).filter(Boolean);
  if (!addresses.length) addresses = raw.slice(0, 20_000).split(',').map((one) => one.trim()).filter((one) => /^(https?|mailto):/i.test(one));
  const pages = addresses.map((one) => /^https?:/i.test(one) ? webAddress(one) : null).filter((one) => one !== null);
  const safe = pages.find((one) => one.startsWith('https:'));
  const press = headers.all('list-unsubscribe-post').some((one) => one.replace(/\s+/g, '').toLowerCase() === 'list-unsubscribe=one-click');
  if (press && safe) return { way: 'press', to: new URL(safe).hostname, url: safe, mail: null };
  for (const one of addresses) {
    const mail = readMailto(one);
    if (mail) return { way: 'mail', to: mail.to, url: null, mail: { to: mail.to, subject: mail.subject || 'unsubscribe', text: mail.text || 'unsubscribe' } };
  }
  const page = safe ?? pages[0];
  return page ? { way: 'page', to: new URL(page).hostname, url: page, mail: null } : null;
}

/** Only the first address, the subject and the text count. A list cannot make us write to anyone else. */
export function readMailto(address: string): { to: string; subject: string; text: string } | null {
  if (!/^mailto:/i.test(address)) return null;
  try {
    const url = new URL(address);
    const to = decodeURIComponent(url.pathname).split(',')[0]!.trim();
    if (!looksLikeEmail(to)) return null;
    const line = (name: string, limit: number) => (url.searchParams.get(name) ?? '').slice(0, limit);
    return { to, subject: line('subject', 500).replace(/\s+/g, ' ').trim(), text: line('body', 5000).trim() };
  } catch { return null; }
}
