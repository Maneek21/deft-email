import { createRoot } from 'react-dom/client';
import './src/styles/fonts.css';
import './src/styles/tokens.css';
import './src/styles/controls.css';
import './src/styles/mail.css';
import { fetched, load } from './src/data/client.ts';
import { forgetDoor, takeDoor } from './src/data/door.ts';
import { takeNames } from './src/data/names.ts';
import { SESSION } from './src/data/session.ts';
import { start } from './src/data/start.ts';
import { kept, pressedLink, takeLink, whenPressed } from './src/hand/early.ts';
import { goTo, show, toNew } from './src/lib/actions.ts';
import { followHistory } from './src/lib/back.ts';
import { into } from './src/lib/commands.ts';
import { framed, get, idle, mail, set } from './src/lib/store.ts';
import { threadIn } from './src/lib/text.ts';
import { arriving, comesBack } from './src/setup/arrive.ts';
import { App } from './src/ui/App.tsx';

takeDoor();
document.documentElement.className = get().dark ? 'dark' : 'light';
document.documentElement.toggleAttribute('data-framed', framed);
createRoot(document.getElementById('root')!).render(<App />);

// It comes with the settings, right after the first list. A page that can not get it is an old one, and must not show what is gone.
mail.onGone = (box, told) => void fetched(() => import('./src/team/gone.ts')).then((it) => it.leaveMailbox(box, told), () => location.reload());
addEventListener('online', () => mail.network(true));
addEventListener('offline', () => mail.network(false));
addEventListener('storage', (event) => { if (event.key === SESSION || event.key === null) mail.outElsewhere(); });
document.addEventListener('visibilitychange', () => mail.seen(document.visibilityState === 'visible'));
setInterval(() => mail.checkAge(), 3_600_000);

/** `/t/<id>` and `#/t/<id>` open one thread: a link from a task, or from Deft. `#/drafts` opens the drafts: a notice about them. Any other address means nothing, and there the inbox is. */
const openNamed = (at: Pick<URL, 'pathname' | 'hash'> = location) => {
  if (mail.phase !== 'in') return;
  const id = threadIn(at), url = new URL(location.href), lost = Boolean(at.hash) && id === null, where = at.hash === '#/drafts' ? 'drafts' : 'inbox';
  url.hash = ''; if (!/\.html$/.test(url.pathname)) url.pathname = '/'; url.searchParams.delete('press');
  if (url.href !== location.href) history.replaceState(history.state, '', url);
  if (id !== null) { into.named = id; show(id, true); } else if (lost) goTo(where);
};
/** An address that was pressed in another program. */
const openLink = () => { const link = mail.phase === 'in' ? pressedLink() : null; if (link) void fetched(() => import('./src/hand/link.ts')).then((it) => it.openLink(link)).catch(() => {}); };
// What the event says: by now the browser can stand somewhere else again.
// Names that come to a window which stands at `/for` already load nothing by themselves.
addEventListener('hashchange', (event) => { if (takeDoor() || (location.pathname === '/for' && takeNames())) location.reload(); else if (takeLink()) openLink(); else openNamed(new URL(event.newURL)); });
// Before anybody is signed in the thread waits in the address.
whenPressed((thread, where) => { if (thread || mail.phase === 'in') toNew(thread, where); });
/** The notices of whoever was signed in here end on this device. `again`: they come back with the same person. */
const silent = (again: boolean) => { kept.over(again); return import('./src/hand/index.ts').then(({ lock }) => lock()).catch(() => {}); };
let phase = mail.phase;
mail.subscribe(() => { if (phase === mail.phase) return; ({ phase } = mail); if (phase === 'signed-out') void silent(mail.out.why === 'ended' || mail.out.why === 'new'); });
// Back from Deft: to the place that was left, with what Deft had to say.
const returned = new URLSearchParams(location.search).get('state');
let problem: { text: string; fix: string | null } | null = null;
const stop = mail.subscribe(() => { if (mail.phase === 'in' && mail.me) { stop(); forgetDoor(); setTimeout(() => { if (returned || problem) void fetched(() => import('./src/deft/allow.ts')).then(({ comeBack }) => comeBack(returned, problem)); const on = arriving(); if (on) set({ setup: on.again && mail.mailbox(on.again) ? { reconnect: on.again } : 'connect' }); else openNamed(); openLink(); followHistory(); if (!framed) setTimeout(() => idle(() => void import('./src/hand/index.ts').then(({ begin }) => begin()).catch(() => {})), 2000); }, 0); } });

const broken = () => { mail.gate = null; mail.hide('Email cannot be reached.', 'Open it again in a moment.'); };
if (framed) { mail.hide(); void fetched(() => import('./src/lib/inside.ts')).then(({ begin }) => begin()).catch(broken); } else {
  const names = takeNames(), clean = () => { const url = new URL(location.href); for (const one of ['code', 'state', 'error', 'error_description', 'iss']) url.searchParams.delete(one); if (url.pathname === '/signed-in') url.pathname = names ? '/for' : '/'; history.replaceState(null, '', url); };
  const place = { search: location.search, clean, go: (url: string) => location.assign(url), said: (one: typeof problem) => { problem = one; }, other: () => silent(true) };
  // Deft has opened this window for somebody. Back from Deft by the button of the browser it stands there as it was left, and is on no way any more.
  if (names) { mail.hide(); addEventListener('pageshow', (event) => { if (event.persisted && !mail.is('in')) location.reload(); }); void load(() => import('./src/data/for.ts')).then(({ startFor }) => startFor(mail, names, place)).catch(broken); }
  // From the page of a mail provider, to a mailbox that is being connected.
  else if (comesBack(location.search)) clean();
  // A way back from Deft that nobody here asked for.
  else if (location.pathname === '/signed-in' && !mail.keeper.asked(Date.now(), new URLSearchParams(location.search).get('state') ?? '')) clean();
  if (!names) void start(mail, place);
}
