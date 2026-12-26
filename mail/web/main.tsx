import { createRoot } from 'react-dom/client';
import './src/styles/fonts.css';
import './src/styles/tokens.css';
import './src/styles/controls.css';
import './src/styles/mail.css';
import { fetched, Trouble } from './src/data/client.ts';
import { forgetDoor, takeDoor } from './src/data/door.ts';
import { SESSION } from './src/data/session.ts';
import { addressOf, start, startInFrame } from './src/data/start.ts';
import { kept, pressedLink, takeLink, whenPressed } from './src/hand/early.ts';
import { goTo, show } from './src/lib/actions.ts';
import { followHistory } from './src/lib/back.ts';
import { into } from './src/lib/commands.ts';
import { framed, get, idle, mail, set, toast } from './src/lib/store.ts';
import { threadIn } from './src/lib/text.ts';
import { arriving, comesBack } from './src/setup/arrive.ts';
import { leaveMailbox } from './src/team/gone.ts';
import { App } from './src/ui/App.tsx';

takeDoor();
document.documentElement.className = get().dark ? 'dark' : 'light';
createRoot(document.getElementById('root')!).render(<App />);

mail.onGone = leaveMailbox;
addEventListener('online', () => mail.network(true));
addEventListener('offline', () => mail.network(false));
addEventListener('storage', (event) => { if (event.key === SESSION || event.key === null) mail.outElsewhere(); });
document.addEventListener('visibilitychange', () => mail.seen(document.visibilityState === 'visible'));
setInterval(() => mail.checkAge(), 3_600_000);

/** `/t/<id>` and `#/t/<id>` open one thread: a link from a task, or from Deft. Any other address means nothing, and there the inbox is. */
const openNamed = (at: Pick<URL, 'pathname' | 'hash'> = location) => {
  if (mail.phase !== 'in') return;
  const id = threadIn(at), url = new URL(location.href), lost = Boolean(at.hash) && id === null;
  url.hash = ''; if (!/\.html$/.test(url.pathname)) url.pathname = '/'; url.searchParams.delete('press');
  if (url.href !== location.href) history.replaceState(history.state, '', url);
  if (id !== null) { into.named = id; show(id, true); } else if (lost) goTo('inbox');
};
/** An address that was pressed in another program. */
const openLink = () => { const link = mail.phase === 'in' ? pressedLink() : null; if (link) void fetched(() => import('./src/hand/link.ts')).then((it) => it.openLink(link)).catch(() => {}); };
// What the event says: by now the browser can stand somewhere else again.
addEventListener('hashchange', (event) => { if (takeDoor()) location.reload(); else if (takeLink()) openLink(); else openNamed(new URL(event.newURL)); });
/** One thread, or the list of all when several are new. What the person has begun here is not taken from them: then a message leads there. */
const toNew = (thread: string | null) => {
  const { writing, overlay, setup, unsaved } = get(), begun = unsaved > 0 || (thread ? setup !== null && setup !== 'settings' : writing !== null || overlay !== null || setup !== null), go = () => { if (thread) location.hash = `/t/${encodeURIComponent(thread)}`; else goTo('inbox', { box: null }); };
  if (begun) toast('New mail is in the inbox.', { action: { label: 'Open', run: go } }); else go();
};
// Before anybody is signed in the thread waits in the address.
whenPressed((thread) => { if (thread || mail.phase === 'in') toNew(thread); });
let phase = mail.phase;
mail.subscribe(() => { if (phase === mail.phase) return; ({ phase } = mail); if (phase === 'signed-out' && !framed) { kept.over(mail.out.why === 'ended' || mail.out.why === 'new'); void import('./src/hand/index.ts').then(({ lock }) => lock()).catch(() => {}); } });
// Back from Deft: to the place that was left, with what Deft had to say.
const returned = new URLSearchParams(location.search).get('state');
let problem: { text: string; fix: string | null } | null = null;
const stop = mail.subscribe(() => { if (mail.phase === 'in' && mail.me) { stop(); forgetDoor(); setTimeout(() => { if (returned || problem) void fetched(() => import('./src/deft/allow.ts')).then(({ comeBack }) => comeBack(returned, problem)); if (arriving()) set({ setup: 'connect' }); else openNamed(); openLink(); followHistory(); if (!framed) setTimeout(() => idle(() => void import('./src/hand/index.ts').then(({ begin }) => begin()).catch(() => {})), 2000); }, 0); } });

if (framed) {
  const written = document.querySelector<HTMLMetaElement>('meta[name="deft-address"]')?.content || null;
  mail.hide();
  addressOf(mail, written).then((deft) => startInFrame(mail, deft, { self: window, parent: window.parent })).catch((error: unknown) => { mail.signInAgain = () => location.reload(); if (error instanceof Trouble) mail.leave('new', error); else mail.hide('Email cannot be reached.', 'Open it again in a moment.'); });
} else {
  const clean = () => { const url = new URL(location.href); for (const one of ['code', 'state', 'error', 'error_description', 'iss']) url.searchParams.delete(one); if (url.pathname === '/signed-in') url.pathname = '/'; history.replaceState(null, '', url); };
  // From the page of a mail provider, to a mailbox that is being connected.
  if (comesBack(location.search)) clean();
  // A way back from Deft that nobody here asked for.
  else if (location.pathname === '/signed-in' && !mail.keeper.asked(Date.now(), new URLSearchParams(location.search).get('state') ?? '')) clean();
  void start(mail, { search: location.search, clean, go: (url) => location.assign(url), said: (one) => { problem = one; } });
}
