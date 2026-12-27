/**
 * Email at hand like an app: the worker that opens the page without a line, the number on the icon, the colour of the window, and notices that go when their mail was read.
 * It comes after the first list. Without any of it everything goes on as it is.
 */
import { nameOf } from '../data/copy.ts';
import { seen as onScreen } from '../lib/actions.ts';
import { get, idle, isPhone, mail, PHONE, subscribe } from '../lib/store.ts';
import { begins } from '../write/index.tsx';
import { kept } from './early.ts';
import { silence, takeAway, upkeep, worker } from './push.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, RENEWED = 'deft-email:renewed';
const quietly = (work: Promise<unknown>) => void work.catch(() => { /* it is tried again the next time */ });
/** Runs once after a while without a change. */
const later = (ms: number, run: () => void) => { let clock: ReturnType<typeof setTimeout> | undefined; return () => { clearTimeout(clock); clock = setTimeout(run, ms); }; };

/** The bar of the window has the colour of the page under it, also when the page has other colours than the device. */
function paint(): void { const { backgroundColor } = getComputedStyle(document.body); document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]').forEach((one) => { one.content = backgroundColor; }); }

// ── The number on the icon ──────────────────────────────────────
type Icon = Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
const icon = navigator as Icon, NEEDS = { where: 'inbox', group: 'needs' } as const;
let shown: number | null = null, asked = 0, soon: ReturnType<typeof setTimeout> | undefined;
async function number(): Promise<void> {
  if (!icon.setAppBadge || mail.phase === 'starting') return;
  let n = 0;
  if (mail.phase === 'in') {
    // The page counts what is on the screen. With one mailbox chosen that is not all of it.
    if (get().box === null) { const list = mail.book.list(NEEDS); if (!list.read) return; n = mail.book.total(NEEDS).count; }
    else {
      if (!mail.line.up) return;
      // Not with every change, and in any case after the last one.
      const rest = asked + MINUTE / 2 - Date.now();
      if (rest > 0) { clearTimeout(soon); soon = setTimeout(() => quietly(number()), rest); return; }
      asked = Date.now(); n = (await mail.call('threads', { in: { ...NEEDS, limit: 1 } })).total;
    }
  }
  if (n === shown) return;
  shown = n;
  await (n ? icon.setAppBadge(n) : icon.clearAppBadge?.());
}

// ── A newer page ────────────────────────────────────────────────
const mark = document.querySelector<HTMLMetaElement>('meta[name="page-mark"]')?.content ?? '';
const markOf = (one: ServiceWorker) => new Promise<string | null>((done) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = ({ data }) => done(data as string); setTimeout(done, 5000, null); one.postMessage({ is: 'mark' }, [port2]); });
let newer: string | null = null;
const mailboxes = () => mail.me?.mailboxes.length ?? 0;
/** Nobody looks, nothing is open that somebody would miss, and everything that was written or pressed is with the server. Without a mailbox the page to connect one is open. */
function rests(): boolean {
  const s = get(), row = s.current ? mail.book.row(s.current) : undefined;
  return document.visibilityState === 'hidden' && mail.phase === 'in' && mailboxes() > 0 && mail.line.up && mail.atRisk() === 0 && mail.unsent() === 0 && mail.begun().size === 0 && s.toasts.length === 0 && s.writing === null && Object.keys(s.typed).length === 0 && !begins.soon && s.overlay === null && s.setup === null && s.search === null && s.asking === null && s.news === null && s.selected.size === 0
    && s.where === 'inbox' && s.box === null && s.label === null && !row?.unread;
}
/** The server has another page by now. It is loaded once, while nobody looks. Whatever comes of that, none that was here is loaded a second time by itself, also when two servers answer by turns. */
function renew(): void {
  if (!newer || !rests()) return;
  try { const had = sessionStorage.getItem(RENEWED)?.split(' ') ?? []; if (had.includes(newer)) return; sessionStorage.setItem(RENEWED, [...had, mark, newer].join(' ')); } catch { return; }
  const { current, opened } = get();
  if (current && (opened || !isPhone())) location.replace(`/t/${encodeURIComponent(current)}`); else location.reload();
}
/** The worker of a newer page takes its place as soon as it has all of its files. */
function follow(one: ServiceWorker | null): void {
  const ask = () => { if (one!.state === 'activated') quietly(markOf(one!).then((its) => { newer = its && its !== mark ? its : null; renew(); })); };
  one?.addEventListener('statechange', ask);
  if (one) ask();
}
/** The one that is on its way: it still gets its files, or has them and waits for its turn. */
const coming = (at: ServiceWorkerRegistration) => at.installing ?? at.waiting;
/** Asks the server for a newer one. When none is on its way, the one that is here belongs to the page the server has now. It can have come before anybody here listened. */
async function check(at: ServiceWorkerRegistration): Promise<void> { await at.update(); follow(coming(at) ?? at.active); }

/** Nobody is signed in here, also when the page has only just been opened: what stands in a notice is locked with the rest, no other one comes, and the icon has no number. When somebody else is signed in by now, the address stays only if it is theirs. */
export function lock(): Promise<unknown> {
  const now = mail.kept(), one = kept.get();
  return Promise.allSettled([takeAway(), !now || (one && now.who && one.who !== nameOf(now.who)) ? silence() : null, number()]);
}

/** Called once, when the first list stands. Never in a frame of Deft. */
export function begin(): void {
  paint();
  let { dark } = get();
  subscribe(() => { if (get().dark !== dark) { ({ dark } = get()); paint(); } });
  matchMedia(PHONE).addEventListener('change', paint);

  const count = later(1000, () => quietly(number()));
  count(); subscribe(count);
  // A notice goes when all of its mail was read or put away, or is not open to the person any more. A thread that came back was read long ago mostly: it goes when somebody has it before them, or is done with it.
  const isOver = (id: string, back: boolean) => { const row = mail.book.row(id); return row ? !(row.places.includes('inbox') && (back ? !(onScreen() === id && document.visibilityState === 'visible') : row.unread)) : mail.me !== null && !mail.me.mailboxes.some((box) => id.startsWith(`${box.id}.`)); };
  // A new mail that an agent asks about stands in no thread. Its notice goes when the question is over, or its draft is not there any more. Before the drafts were read nobody can say.
  const isDone = (id: string) => mail.drafted && !mail.drafts.byDraft(id)?.draft?.askedToSend;
  const tidy = later(1000, () => { if (kept.get() && mail.phase === 'in') quietly(takeAway(({ threads, back, drafts }) => threads.length + drafts.length > 0 && threads.every((id) => isOver(id, back.includes(id))) && drafts.every(isDone))); });
  let { phase } = mail, some = mailboxes() > 0;
  mail.subscribe(() => {
    count(); tidy();
    if (mail.me?.mailboxes.length === 0) kept.over(true);
    if (mail.phase === phase && some === mailboxes() > 0) return;
    ({ phase } = mail); some = mailboxes() > 0;
    if (phase === 'in' && some) idle(() => quietly(upkeep()));
  });
  tidy(); subscribe(tidy);
  // Only a page that was built has a worker.
  if (!('serviceWorker' in navigator) || !/^[0-9a-f]{16}$/.test(mark)) return;

  let looked = Date.now();
  const look = () => { if (Date.now() - looked < 10 * MINUTE) return; looked = Date.now(); quietly(worker().then((at) => at && check(at))); };
  let seen = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { look(); renew(); return; }
    // What came back while nobody looked lies open before them now.
    tidy();
    // It can have been ended on another device since.
    if (Date.now() - seen > 10 * MINUTE) { seen = Date.now(); quietly(upkeep()); }
  });
  setInterval(() => { look(); renew(); }, HOUR);
  quietly(navigator.serviceWorker.register('/worker.js', { updateViaCache: 'none' }).then(async (at) => {
    follow(coming(at));
    at.addEventListener('updatefound', () => follow(at.installing));
    await navigator.serviceWorker.ready;
    quietly(check(at));
    await upkeep();
  }));
}
