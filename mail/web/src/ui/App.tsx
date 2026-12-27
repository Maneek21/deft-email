import { useEffect, useLayoutEffect, useState } from 'react';
import { Archive, Clock, CornerUpLeft, EllipsisVertical, Inbox, Menu as MenuIcon, PenLine, Search, SquareCheck } from 'lucide-react';
import { fetched } from '../data/client.ts';
import { archive, archiveWord, goTo } from '../lib/actions.ts';
import { leaveThread } from '../lib/back.ts';
import { focusSearch, onKey, runCommand } from '../lib/commands.ts';
import { calledBefore, closeOverlay, framed, get, idle, isPhone, mail, mainName, maySend, maySort, set, theme, toast, unsay, useApp, useMail, useToday, WIDE, WIDER } from '../lib/store.ts';
import { isRead } from '../lib/lists.ts';
import { many, names } from '../lib/text.ts';
import { compose, openDraft } from '../write/index.tsx';
import { bringSetup, Setup } from '../setup/index.tsx';
import { bringMenus, useMedia, usePhone } from './bits.tsx';
import { ChosenBar, List, Results } from './List.tsx';
import { Broken, BrokenWindow, Fence, part } from './Part.tsx';
import { Sidebar, Toasts, useWideMenu } from './Shell.tsx';

// The list is on the screen first. What a thread needs comes right after it, and then what the settings need.
const Thread = part(() => import('./Thread.tsx'), (it) => it.Thread, { say: (it) => <Broken {...it} back={isPhone() ? leaveThread : null} /> }), Rail = part(() => import('./Rail.tsx'), (it) => it.Rail, { wait: <span className="skeleton" /> }), SignIn = part(() => import('./SignIn.tsx'), (it) => it.SignIn), Asking = part(() => import('./SignIn.tsx'), (it) => it.Asking), Gate = part(() => import('./SignIn.tsx'), (it) => it.Gate);
const Overlays = part(() => import('./Overlays.tsx'), (it) => it.Overlays, { say: (it) => <BrokenWindow {...it} onClose={closeOverlay} /> }), Tooltips = part(() => import('./Floating.tsx'), (it) => it.Tooltips, { say: () => null });

function BottomBar({ inThread }: { inThread: boolean }) {
  const current = useApp((s) => s.current), here = useMail((m) => Boolean(current && (m.book.row(current) || m.threads.has(current)))), may = useMail((m) => maySort(current, m)), sends = useMail((m) => maySend(current, m)), draft = useMail((m) => (current ? m.drafts.ofThread(current)?.id : undefined)), where = useApp((s) => s.where), search = useApp((s) => s.search !== null), word = useMail(() => (current && archiveWord([current]) !== 'Archive' ? 'To inbox' : 'Archive'));
  const item = (Icon: typeof Inbox, label: string, run: () => void, on = false) => <button type="button" onClick={run} aria-current={on ? 'page' : undefined}><Icon size={20} strokeWidth={1.5} aria-hidden="true" /><span>{label}</span></button>;
  // Nobody has it here, so there is nothing to do with it but to go back.
  if (inThread && !here) return null;
  if (inThread && !may) return <nav className="bottom" aria-label="This thread">{item(SquareCheck, 'Task', () => runCommand('task'))}{item(EllipsisVertical, 'More', () => set({ overlay: { kind: 'more', ids: [current!] } }))}</nav>;
  if (inThread) return <nav className="bottom" aria-label="This thread">{item(word === 'Archive' ? Archive : Inbox, word, () => archive())}{item(Clock, 'Snooze', () => runCommand('snooze'))}{sends && <button type="button" className="bottom-main" onClick={() => (draft ? openDraft(draft) : compose('reply'))}><CornerUpLeft size={20} strokeWidth={1.7} aria-hidden="true" /><span>{draft ? 'Go on' : 'Reply'}</span></button>}{item(SquareCheck, 'Task', () => runCommand('task'))}{item(EllipsisVertical, 'More', () => set({ overlay: { kind: 'more', ids: [current!] } }))}</nav>;
  return <nav className="bottom" aria-label="Main actions">{item(Inbox, 'Inbox', () => goTo('inbox'), where === 'inbox' && !search)}{item(Search, 'Search', focusSearch, search)}<button type="button" className="bottom-main" onClick={() => compose('new')}><PenLine size={20} strokeWidth={1.7} aria-hidden="true" /><span>Write</span></button>{item(MenuIcon, 'Places', () => set({ overlay: { kind: 'menu' } }))}</nav>;
}

/** What happened without a press, for a screen reader. Presses are said by the messages at the foot. */
function Announcer() {
  const [text, setText] = useState('');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, waiting = new Map<string, string>();
    mail.onArrived = (rows) => {
      void import('../lib/notify.ts').then(({ notify }) => notify(rows)).catch(() => { /* it stands in the list */ });
      for (const row of rows) waiting.set(row.id, `${names(row)}: ${row.subject}`);
      clearTimeout(timer);
      timer = setTimeout(() => { const all = [...waiting.values()]; waiting = new Map(); setText(all.length === 1 ? `New mail from ${all[0]}` : `${many(all.length, 'new thread')}. The newest from ${all.at(-1)}`); }, 600);
    };
    return () => { clearTimeout(timer); mail.onArrived = () => {}; };
  }, []);
  return <p className="sr-only" role="status" aria-live="polite" data-announcer>{text}</p>;
}

export function App() {
  const phase = useMail((m) => m.phase), gate = useMail((m) => m.gate !== null), dark = useApp((s) => s.dark), look = useMail((m) => m.me?.settings.theme);
  useToday();
  useLayoutEffect(() => { document.documentElement.className = dark ? 'dark' : 'light'; }, [dark]);
  useEffect(() => { if (look) theme(look); }, [look]);
  // The keyboard of a phone takes its part of the screen, and some browsers slide the page under it. The page, its windows and its messages keep to what is left. Somebody who enlarges the page has no keyboard there.
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const fit = () => {
      const high = Math.round(view.height * view.scale), top = view.scale > 1.01 ? 0 : Math.max(0, Math.round(view.offsetTop)), { style } = document.documentElement;
      for (const [name, px] of [['--app-height', high], ['--view-height', high], ['--view-top', top], ['--under', Math.max(0, innerHeight - top - high)]] as const) style.setProperty(name, `${px}px`);
    };
    fit();
    view.addEventListener('resize', fit); view.addEventListener('scroll', fit);
    return () => { view.removeEventListener('resize', fit); view.removeEventListener('scroll', fit); };
  }, []);
  // Whoever comes in next starts at the inbox, without anything of the one before.
  useEffect(() => { if (phase === 'signed-out' || phase === 'asking') set({ where: 'inbox', box: null, label: null, current: null, opened: false, writing: null, selected: new Set(), search: null, overlay: null, toasts: [], asking: null, setup: null, above: 0, news: null }); }, [phase]);
  if (phase === 'signed-out' || phase === 'asking') return gate ? <Gate /> : phase === 'asking' ? <Asking /> : <SignIn />;
  return <Home />;
}

function Home() {
  const phone = usePhone(), named = useWideMenu().wide && !framed, room = [useMedia(WIDE), useMedia(WIDER)], wide = room[Number(named)], empty = useMail((m) => m.me !== null && m.me.mailboxes.length === 0);
  const opened = useApp((s) => s.opened), current = useApp((s) => s.current), writing = useApp((s) => s.writing), rail = useApp((s) => s.rail), several = useApp((s) => s.selected.size > 1), known = useMail((m) => Boolean(current && m.book.row(current))), fresh = useApp((s) => s.alone), overlay = useApp((s) => s.overlay !== null), chosen = useApp((s) => s.setup);
  const setup = chosen ?? (empty ? 'connect' : null), over = setup !== null && (phone || empty), canAsk = useMail((m) => Boolean(m.deft?.defty));
  // The panel of Defty has the question and what was typed. While it is open its mail stays under the settings, out of sight.
  const under = useApp((s) => s.asking !== null) && setup !== null;
  useLayoutEffect(() => { addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey); }, []);
  const [calm, setCalm] = useState(false);
  useEffect(() => { idle(() => { for (const one of [Thread, ChosenBar, SignIn, Overlays, Rail, Results]) one.ahead(); bringMenus(); setCalm(true); }); }, []);
  // Once there is something to read, so that nothing of it makes the first list wait.
  const stands = useMail((m) => m.me !== null && (m.book.base.size > 0 || empty || isRead(m, get())));
  useEffect(() => { if (stands) idle(bringSetup); }, [stands]);
  // As long as Defty is not offered, whoever comes back to this page can have turned it on in Deft, whatever is open here.
  useEffect(() => {
    if (canAsk) return;
    const back = () => void fetched(() => import('../deft/allow.ts')).then(({ lookForDefty }) => lookForDefty(true), () => {});
    addEventListener('focus', back);
    return () => removeEventListener('focus', back);
  }, [canAsk]);
  useEffect(() => {
    mail.onSay = ({ text, fix, not, needs, draft }) => { if (not) unsay(not); 
      // In the editor it is said beside Send, with the way to both.
      const { writing } = get();
      if (draft && writing && [writing, mail.drafts.all.now(writing), ...mail.drafts.twins(writing).map((one) => one.id)].includes(mail.drafts.all.now(draft))) return;
      toast(text, { fix: fix ?? null, action: needs ? { label: 'Allow in Deft', run: () => void fetched(() => import('../deft/allow.ts')).then(({ allowFor }) => allowFor(needs.for, needs.ask, needs.thread)) } : undefined }); };
    // The thread on the screen is one with another now. It stays open under its new name.
    mail.onJoined = (from, to) => { if (get().current === from) { calledBefore.set(to, calledBefore.get(from) ?? from); set({ current: to, ...(get().asking === from ? { asking: to } : {}) }); } };
    mail.onRestored = ({ lost, kept, not }) => { unsay(not); set({ current: get().current, writing: null, news: { title: 'Email was brought back from a backup.', text: `${lost}${kept ? `${kept === 1 ? 'What you were writing is' : `${kept} things you were writing are`} kept in Drafts. It may have gone out already, so look in Sent before you send it.` : lost ? 'Look at your mail and do it again.' : 'What happened in the last hours before that may be missing.'}` } }); };
  }, []);

  return (
    <div className="app" data-phone={phone || undefined} data-frame={framed || undefined}>
      {!phone && !framed && <Fence><Sidebar /></Fence>}
      <main className="panel" aria-label={mainName}>
        {over && <Setup what={setup} />}
        {!over && (!phone || !opened) && <Fence><List /></Fence>}
        {!over && setup && <div className="reader"><Setup what={setup} /></div>}
        {(!phone || opened) && (!setup || under) && <div className="reader" data-under={under || undefined}><Thread on={`${current} ${writing}`} /></div>}
        {wide && rail && known && !several && !fresh && !setup && <aside className="rail" aria-label="Details"><Rail on={current} /></aside>}
        {phone && !writing && !setup && <BottomBar inThread={opened && Boolean(current)} />}
      </main>
      <Toasts />{overlay && <Overlays />}{calm && <Tooltips />}<Announcer />
    </div>
  );
}
