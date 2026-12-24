import { useEffect, useLayoutEffect, useState } from 'react';
import { Archive, Clock, CornerUpLeft, EllipsisVertical, Inbox, Menu as MenuIcon, PenLine, Search, SquareCheck } from 'lucide-react';
import { get, patchThread, set, useApp } from '../lib/store';
import { archive, compose, goOffline, goOnline, goTo, openDraft } from '../lib/actions';
import { back, focusSearch, onKey, runCommand } from '../lib/commands';
import { now } from '../lib/time';
import { Tooltips, useMedia, usePhone } from './bits';
import { List } from './List';
import { Thread } from './Thread';
import { Rail } from './Rail';
import { Sidebar, Toasts } from './Shell';
import { Overlays } from './Overlays';
import { FirstRun } from './FirstRun';
import { PAGES } from './Pages';

function BottomBar({ inThread }: { inThread: boolean }) {
  const current = useApp((s) => s.current), draft = useApp((s) => Object.values(s.drafts).find((one) => one.thread === s.current)), where = useApp((s) => s.where), search = useApp((s) => s.search !== null), view = useApp((s) => s.view);
  const item = (Icon: typeof Inbox, label: string, run: () => void, on = false) => <button type="button" onClick={run} aria-current={on ? 'page' : undefined}><Icon size={20} strokeWidth={1.5} aria-hidden="true" /><span>{label}</span></button>;
  if (inThread) return <nav className="bottom" aria-label="This thread">{item(Archive, 'Archive', () => archive())}{item(Clock, 'Snooze', () => runCommand('snooze'))}<button type="button" className="bottom-main" onClick={() => (draft ? openDraft(draft.id) : compose('reply'))}><CornerUpLeft size={20} strokeWidth={1.7} aria-hidden="true" /><span>{draft ? 'Go on' : 'Reply'}</span></button>{item(SquareCheck, 'Task', () => runCommand('task'))}{item(EllipsisVertical, 'More', () => set({ overlay: { kind: 'more', ids: [current!] } }))}</nav>;
  return <nav className="bottom" aria-label="Main actions">{item(Inbox, 'Inbox', () => goTo('inbox'), view === 'mail' && where === 'inbox' && !search)}{item(Search, 'Search', focusSearch, search)}<button type="button" className="bottom-main" onClick={() => compose('new')}><PenLine size={20} strokeWidth={1.7} aria-hidden="true" /><span>Write</span></button>{item(MenuIcon, 'Places', () => set({ overlay: { kind: 'menu' } }))}</nav>;
}
/** Only for showing the phone layout on a computer: a plain keyboard that takes the room a real one takes. */
function StandInKeyboard() {
  const on = useApp((s) => s.keyboard), [focused, setFocused] = useState(false);
  useEffect(() => { if (!on) return; const look = () => setFocused(Boolean(document.activeElement?.matches('input:not([type=checkbox]), textarea, [contenteditable="true"]'))); look(); document.addEventListener('focusin', look); document.addEventListener('focusout', () => setTimeout(look, 0)); return () => document.removeEventListener('focusin', look); }, [on]);
  useLayoutEffect(() => { document.documentElement.style.setProperty('--keyboard', on && focused ? '291px' : '0px'); }, [on, focused]);
  if (!on || !focused) return null;
  return <div className="stand-in-keyboard" aria-hidden="true">{['qwertyuiop', 'asdfghjkl', 'zxcvbnm'].map((line) => <div key={line}>{[...line].map((one) => <span key={one}>{one}</span>)}</div>)}<div><span className="space" /></div></div>;
}

export function App() {
  const phone = usePhone(), wide = useMedia('(min-width: 1181px)');
  const view = useApp((s) => s.view), dark = useApp((s) => s.dark), first = useApp((s) => s.firstRun), opened = useApp((s) => s.opened), current = useApp((s) => s.current), draftOpen = useApp((s) => s.draftOpen), rail = useApp((s) => s.rail), several = useApp((s) => s.selected.size > 1), known = useApp((s) => Boolean(s.current && s.threads[s.current]));
  useLayoutEffect(() => { document.documentElement.className = dark ? 'dark' : 'light'; }, [dark]);
  useEffect(() => { addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey); }, []);
  useEffect(() => { addEventListener('offline', goOffline); addEventListener('online', goOnline); return () => { removeEventListener('offline', goOffline); removeEventListener('online', goOnline); }; }, []);
  // Snoozed mail comes back on its own.
  useEffect(() => { const timer = setInterval(() => Object.values(get().threads).forEach((one) => { if (one.place === 'snoozed' && one.snoozedUntil && one.snoozedUntil <= now()) patchThread(one.id, { place: 'inbox', group: 'needs', snoozedUntil: undefined, why: 'Back from snooze' }); }), 20000); return () => clearInterval(timer); }, []);
  useEffect(() => { const view_ = window.visualViewport; if (!view_) return; const fit = () => document.documentElement.style.setProperty('--app-height', `${view_.height}px`); fit(); view_.addEventListener('resize', fit); return () => view_.removeEventListener('resize', fit); }, []);
  // On a phone the system's own back gesture leaves the thread, not the page.
  const inside = phone && opened;
  useEffect(() => {
    if (!inside) return;
    let gone = false;
    try { history.pushState({ thread: true }, ''); } catch { return; }
    const pop = () => { gone = true; if (get().overlay) set({ overlay: null }); else back(); };
    addEventListener('popstate', pop);
    return () => { removeEventListener('popstate', pop); if (!gone && history.state?.thread) try { history.back(); } catch { /* a page that may not touch history */ } };
  }, [inside]);

  const Page = view === 'mail' ? null : PAGES[view], showList = !phone || !opened, showThread = !phone || opened;
  return (
    <div className="app" data-phone={phone || undefined}>
      {!phone && <Sidebar />}
      <main className="panel">
        {first ? <FirstRun /> : Page ? <Page /> : <>
          {showList && <List />}
          {showThread && <div className="reader"><Thread /></div>}
          {wide && rail && known && !several && !(draftOpen && !current) && <aside className="rail" aria-label="Details"><Rail /></aside>}
        </>}
        {phone && !first && !draftOpen && <BottomBar inThread={view === 'mail' && opened && Boolean(current)} />}
      </main>
      <Toasts /><Overlays /><Tooltips /><StandInKeyboard />
    </div>
  );
}
