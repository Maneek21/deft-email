import { lazy, Suspense, useEffect, useLayoutEffect, useState } from 'react';
import { Archive, Clock, CornerUpLeft, EllipsisVertical, Inbox, Menu as MenuIcon, PenLine, Search, SquareCheck } from 'lucide-react';
import { archive, goTo } from '../lib/actions.ts';
import { back, focusSearch, onKey, runCommand } from '../lib/commands.ts';
import { useBackStep } from '../lib/back.ts';
import { notify } from '../lib/notify.ts';
import { calledBefore, framed, get, idle, mail, maySend, maySort, set, theme, toast, unsay, useApp, useMail } from '../lib/store.ts';
import { many, names } from '../lib/text.ts';
import { closeWriting, compose, openDraft } from '../write/index.tsx';
import { Setup } from '../setup/index.tsx';
import { Tooltips, useMedia, usePhone } from './bits.tsx';
import { List, search } from './List.tsx';
import { Sidebar, Toasts } from './Shell.tsx';

// The list is on the screen first. What a thread needs comes right after it.
const later = { thread: () => import('./Thread.tsx'), rail: () => import('./Rail.tsx'), out: () => import('./SignIn.tsx'), overlays: () => import('./Overlays.tsx'), search };
const Asking = lazy(async () => ({ default: (await later.out()).Asking })), SignIn = lazy(async () => ({ default: (await later.out()).SignIn }));
const Thread = lazy(async () => ({ default: (await later.thread()).Thread })), Rail = lazy(async () => ({ default: (await later.rail()).Rail })), Overlays = lazy(async () => ({ default: (await later.overlays()).Overlays }));

function BottomBar({ inThread }: { inThread: boolean }) {
  const current = useApp((s) => s.current), may = useMail((m) => maySort(current, m)), sends = useMail((m) => maySend(current, m)), draft = useMail((m) => (current ? m.drafts.ofThread(current)?.id : undefined)), where = useApp((s) => s.where), search = useApp((s) => s.search !== null), inbox = useMail((m) => (current ? m.book.row(current)?.places.includes('inbox') : true));
  const item = (Icon: typeof Inbox, label: string, run: () => void, on = false) => <button type="button" onClick={run} aria-current={on ? 'page' : undefined}><Icon size={20} strokeWidth={1.5} aria-hidden="true" /><span>{label}</span></button>;
  if (inThread && !may) return <nav className="bottom" aria-label="This thread">{item(SquareCheck, 'Task', () => runCommand('task'))}{item(EllipsisVertical, 'More', () => set({ overlay: { kind: 'more', ids: [current!] } }))}</nav>;
  if (inThread) return <nav className="bottom" aria-label="This thread">{item(Archive, inbox ? 'Archive' : 'To inbox', () => archive())}{item(Clock, 'Snooze', () => runCommand('snooze'))}{sends && <button type="button" className="bottom-main" onClick={() => (draft ? openDraft(draft) : compose('reply'))}><CornerUpLeft size={20} strokeWidth={1.7} aria-hidden="true" /><span>{draft ? 'Go on' : 'Reply'}</span></button>}{item(SquareCheck, 'Task', () => runCommand('task'))}{item(EllipsisVertical, 'More', () => set({ overlay: { kind: 'more', ids: [current!] } }))}</nav>;
  return <nav className="bottom" aria-label="Main actions">{item(Inbox, 'Inbox', () => goTo('inbox'), where === 'inbox' && !search)}{item(Search, 'Search', focusSearch, search)}<button type="button" className="bottom-main" onClick={() => compose('new')}><PenLine size={20} strokeWidth={1.7} aria-hidden="true" /><span>Write</span></button>{item(MenuIcon, 'Places', () => set({ overlay: { kind: 'menu' } }))}</nav>;
}

/** What happened without a press, for a screen reader. Presses are said by the messages at the foot. */
function Announcer() {
  const [text, setText] = useState('');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, waiting = new Map<string, string>();
    mail.onArrived = (rows) => {
      notify(rows);
      for (const row of rows) waiting.set(row.id, `${names(row)}: ${row.subject}`);
      clearTimeout(timer);
      timer = setTimeout(() => { const all = [...waiting.values()]; waiting = new Map(); setText(all.length === 1 ? `New mail from ${all[0]}` : `${many(all.length, 'new thread')}. The newest from ${all.at(-1)}`); }, 600);
    };
    return () => { clearTimeout(timer); mail.onArrived = () => {}; };
  }, []);
  return <p className="sr-only" role="status" aria-live="polite" data-announcer>{text}</p>;
}

export function App() {
  const phase = useMail((m) => m.phase), dark = useApp((s) => s.dark), look = useMail((m) => m.me?.settings.theme);
  useLayoutEffect(() => { document.documentElement.className = dark ? 'dark' : 'light'; }, [dark]);
  useEffect(() => { if (look) theme(look); }, [look]);
  useEffect(() => { const view = window.visualViewport; if (!view) return; const fit = () => document.documentElement.style.setProperty('--app-height', `${Math.round(view.height * view.scale)}px`); fit(); view.addEventListener('resize', fit); return () => view.removeEventListener('resize', fit); }, []);
  // Whoever comes in next starts at the inbox, without anything of the one before.
  useEffect(() => { if (phase === 'signed-out' || phase === 'asking') set({ where: 'inbox', box: null, label: null, current: null, opened: false, writing: null, selected: new Set(), search: null, overlay: null, toasts: [], asking: null, setup: null, above: 0, news: null }); }, [phase]);
  if (phase === 'signed-out' || phase === 'asking') return <Suspense fallback={null}>{phase === 'asking' ? <Asking /> : <SignIn />}</Suspense>;
  return <Home />;
}

function Home() {
  const phone = usePhone(), wide = useMedia('(min-width: 1181px)'), empty = useMail((m) => m.me !== null && m.me.mailboxes.length === 0);
  const opened = useApp((s) => s.opened), current = useApp((s) => s.current), writing = useApp((s) => s.writing), rail = useApp((s) => s.rail), several = useApp((s) => s.selected.size > 1), known = useMail((m) => Boolean(current && m.book.row(current))), fresh = useMail((m) => writing !== null && !m.drafts.all.get(writing)?.body.thread), overlay = useApp((s) => s.overlay !== null), chosen = useApp((s) => s.setup);
  const setup = chosen ?? (empty ? 'connect' : null);
  useEffect(() => { addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey); }, []);
  useEffect(() => { idle(() => { void later.thread(); void later.out(); void later.overlays(); void later.rail(); void later.search(); }); }, []);
  useEffect(() => {
    mail.onSay = ({ text, fix, not, needs, draft }) => { if (not) unsay(not); if (draft && draft === get().writing) return; toast(text, { fix: fix ?? null, action: needs ? { label: 'Allow in Deft', run: () => void import('../deft/allow.ts').then(({ allowFor }) => allowFor(needs.for, needs.ask, needs.thread)) } : undefined }); };
    // The thread on the screen is one with another now. It stays open under its new name.
    mail.onJoined = (from, to) => { if (get().current === from) { calledBefore.set(to, calledBefore.get(from) ?? from); set({ current: to }); } };
    mail.onRestored = ({ lost, kept, not }) => { unsay(not); set({ current: get().current, writing: null, news: { title: 'Email was brought back from a backup.', text: `${lost}${kept ? `${kept === 1 ? 'What you were writing is' : `${kept} things you were writing are`} kept in Drafts. It may have gone out already, so look in Sent before you send it.` : lost ? 'Look at your mail and do it again.' : 'What happened in the last hours before that may be missing.'}` } }); };
  }, []);
  // On a phone the system's own back gesture leaves a menu, the editor, then the thread, not the page.
  useBackStep(phone && opened && !(writing && fresh), () => { if (get().setup) set({ setup: null, opened: false }); else back(); });
  useBackStep(phone && writing !== null, closeWriting);
  useBackStep(phone && overlay, () => set({ overlay: null }));

  return (
    <div className="app" data-phone={phone || undefined} data-frame={framed || undefined}>
      {!phone && !framed && <Sidebar />}
      <main className="panel">
        {setup && (phone || empty) ? <Setup what={setup} /> : <>
          {(!phone || !opened) && <List />}
          {(!phone || opened) && <div className="reader">{setup ? <Setup what={setup} /> : <Suspense fallback={null}><Thread /></Suspense>}</div>}
          {wide && rail && known && !several && !fresh && !setup && <aside className="rail" aria-label="Details"><Suspense fallback={null}><Rail /></Suspense></aside>}
        </>}
        {phone && !writing && !setup && <BottomBar inThread={opened && Boolean(current)} />}
      </main>
      <Toasts />{overlay && <Suspense fallback={null}><Overlays /></Suspense>}<Tooltips /><Announcer />
    </div>
  );
}
