import { createRoot } from 'react-dom/client';
import './src/styles/fonts.css';
import './src/styles/tokens.css';
import './src/styles/controls.css';
import './src/styles/mail.css';
import { Trouble } from './src/data/client.ts';
import { SESSION } from './src/data/session.ts';
import { addressOf, start, startInFrame } from './src/data/start.ts';
import { show } from './src/lib/actions.ts';
import { framed, get, mail, set } from './src/lib/store.ts';
import { arriving, comesBack } from './src/setup/arrive.ts';
import { leaveMailbox } from './src/team/gone.ts';
import { App } from './src/ui/App.tsx';

document.documentElement.className = get().dark ? 'dark' : 'light';
createRoot(document.getElementById('root')!).render(<App />);

mail.onGone = leaveMailbox;
addEventListener('online', () => mail.network(true));
addEventListener('offline', () => mail.network(false));
addEventListener('storage', (event) => { if (event.key === SESSION || event.key === null) mail.outElsewhere(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { mail.checkAge(); if (!mail.line.up) mail.network(true); } });
setInterval(() => mail.checkAge(), 3_600_000);

/** `/t/<id>` and `#/t/<id>` open one thread: a link from a task, or from Deft. */
const openNamed = () => { const id = /^#?\/t\/(.+)$/.exec(location.hash || location.pathname)?.[1]; if (!id || mail.phase !== 'in') return; const url = new URL(location.href); url.hash = ''; if (!location.hash) url.pathname = '/'; url.searchParams.delete('press'); history.replaceState(history.state, '', url); show(decodeURIComponent(id.replace(/\?.*$/, '')), true); };
addEventListener('hashchange', openNamed);
// Back from Deft: to the place that was left, with what Deft had to say.
const returned = new URLSearchParams(location.search).get('state');
let problem: { text: string; fix: string | null } | null = null;
const stop = mail.subscribe(() => { if (mail.phase === 'in' && mail.me) { stop(); setTimeout(() => { if (returned || problem) void import('./src/deft/allow.ts').then(({ comeBack }) => comeBack(returned, problem)); if (arriving()) set({ setup: 'connect' }); else openNamed(); }, 0); } });

if (framed) {
  const written = document.querySelector<HTMLMetaElement>('meta[name="deft-address"]')?.content || null;
  mail.hide();
  addressOf(mail, written).then((deft) => startInFrame(mail, deft, { self: window, parent: window.parent })).catch((error: unknown) => { mail.signInAgain = () => location.reload(); if (error instanceof Trouble) mail.leave('new', error); else mail.hide('Email cannot be reached.', 'Open it again in a moment.'); });
} else {
  const clean = () => { const url = new URL(location.href); for (const one of ['code', 'state', 'error', 'error_description', 'iss']) url.searchParams.delete(one); if (url.pathname === '/signed-in') url.pathname = '/'; history.replaceState(null, '', url); };
  // From the page of a mail provider, to a mailbox that is being connected.
  if (comesBack(location.search)) clean();
  // A way back from Deft that nobody here asked for.
  else if (location.pathname === '/signed-in' && !mail.asked(new URLSearchParams(location.search).get('state') ?? '')) clean();
  void start(mail, { search: location.search, clean, go: (url) => location.assign(url), said: (one) => { problem = one; } });
}
