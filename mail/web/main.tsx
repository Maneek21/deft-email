import { createRoot } from 'react-dom/client';
import './src/styles/fonts.css';
import './src/styles/tokens.css';
import './src/styles/controls.css';
import './src/styles/mail.css';
import { SESSION } from './src/data/session.ts';
import { addressOf, start, startInFrame } from './src/data/start.ts';
import { show } from './src/lib/actions.ts';
import { framed, get, mail } from './src/lib/store.ts';
import { App } from './src/ui/App.tsx';

document.documentElement.className = get().dark ? 'dark' : 'light';
createRoot(document.getElementById('root')!).render(<App />);

addEventListener('online', () => mail.network(true));
addEventListener('offline', () => mail.network(false));
addEventListener('storage', (event) => { if (event.key === SESSION || event.key === null) mail.outElsewhere(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { mail.checkAge(); if (!mail.line.up) mail.network(true); } });
setInterval(() => mail.checkAge(), 3_600_000);

/** `#/t/<id>` opens one thread: a link from a task, or from Deft. */
const openNamed = () => { const id = /^#\/t\/(.+)$/.exec(location.hash)?.[1]; if (!id || mail.phase !== 'in') return; history.replaceState(history.state, '', location.pathname + location.search); show(decodeURIComponent(id), true); };
addEventListener('hashchange', openNamed);
const stop = mail.subscribe(() => { if (mail.phase === 'in' && mail.me) { stop(); setTimeout(openNamed, 0); } });

if (framed) {
  const written = document.querySelector<HTMLMetaElement>('meta[name="deft-address"]')?.content || null;
  mail.hide();
  addressOf(mail, written).then((deft) => startInFrame(mail, deft, { self: window, parent: window.parent })).catch(() => mail.hide('Email cannot be reached.', 'Open it again in a moment.'));
} else {
  const clean = () => { const url = new URL(location.href); url.searchParams.delete('code'); url.searchParams.delete('state'); history.replaceState(null, '', url); };
  void start(mail, { search: location.search, clean, go: (url) => location.assign(url) });
}
