/**
 * Works beside the page, also when none is open: it opens the page without a line, and shows that new mail has come.
 * Its store holds the files of the page and nothing else. No mail, no answer of the server and no file of a mail goes in or out here: what a person reads without a line the page itself keeps (src/data/copy.ts).
 * Whatever goes wrong here, the browser asks the server as if this file was not there.
 */
export type {};
declare const self: ServiceWorkerGlobalScope;

/** Both are written by the build (files.ts): the mark of the page this worker belongs to, and its files. */
const MARK = '__PAGE_MARK__', FILES = '__PAGE_FILES__'.split(' ');
const OURS = 'deft-email page ', MINE = OURS + MARK, PAGE = '/index.html';
/** So long the server has for its answer before the page opens from here. */
const PATIENCE = 3000;
const after = (ms: number) => new Promise<null>((done) => { setTimeout(done, ms, null); });

// ── The page without a line ─────────────────────────────────────
/** The page and all of its files, or nothing. The browser has most of them from the page that is open. The page comes last: where it lies, everything it needs is there. */
async function fill(): Promise<void> {
  const page = await fetch(PAGE, { cache: 'no-cache' });
  // The server got a newer page in this very moment: then its worker comes next.
  if (!page.ok || !(await page.clone().text()).includes(MARK)) throw new Error('this is another page');
  const store = await caches.open(MINE);
  try {
    // A proxy that wants a sign-in answers everything with a page of its own.
    await Promise.all(FILES.map(async (file) => { const answer = await fetch(file); if (!answer.ok || /html/.test(answer.headers.get('content-type') ?? '')) throw new Error('a file is not there'); await store.put(file, answer); }));
    await store.put(PAGE, page);
  } catch (error) { await caches.delete(MINE); throw error; }
}
/** The files of the page before stay as well: one that is still open asks for its parts when it needs them. */
async function tidy(): Promise<void> {
  const others = (await caches.keys()).filter((name) => name.startsWith(OURS) && name !== MINE);
  await Promise.all(others.slice(0, -1).map((name) => caches.delete(name)));
}

/** What the browser does without waking this file, where it can do that. So nothing is slower than without it. */
const PAST = [
  ...['/api/*', '/mcp', '/signed-in'].map((pathname) => ({ condition: { urlPattern: { pathname } }, source: 'network' })),
  { condition: { requestMode: 'navigate', requestDestination: 'iframe' }, source: 'network' },
  // From the store, and from the server what is not in it.
  { condition: { urlPattern: { pathname: '/assets/*' } }, source: 'cache' },
];
type Routed = { addRoutes?: (rules: typeof PAST) => Promise<void> };
/** Null when this file was started anew since: then it is known only whether the browser has the word for it. */
let past: boolean | null = null;

self.addEventListener('install', (event) => {
  const routed = event as unknown as Routed;
  event.waitUntil(Promise.all([fill(), Promise.resolve().then(() => routed.addRoutes!(PAST)).then(() => { past = true; }, () => { past = false; })]));
  void self.skipWaiting();
});
/** The browser can ask the server for the page while this file is still waking up. It asks a second time for whatever is not answered here, so it may do that only when all of that goes past. */
async function ahead(): Promise<void> {
  const its = self.registration.navigationPreload, can = past ?? 'addRoutes' in ((self as unknown as { InstallEvent?: { prototype: Routed } }).InstallEvent?.prototype ?? {});
  await (can ? its?.enable() : its?.disable());
}
self.addEventListener('activate', (event) => event.waitUntil(Promise.all([tidy(), ahead()]).catch(() => {})));

/** The inbox, a thread, and the window that Deft has opened. The way back from Deft, a file of a mail and everything else is for the server alone. */
const isPage = (path: string) => path === '/' || path === PAGE || path === '/for' || path.startsWith('/t/');
self.addEventListener('fetch', (event) => {
  const { request } = event, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  // In a frame of Deft the page comes from the server, as if this file was not there.
  if (request.mode === 'navigate') { if (request.destination === 'document' && isPage(url.pathname)) event.respondWith(open(event)); return; }
  if (url.pathname.startsWith('/assets/') && !url.search) event.respondWith(file(request));
});

/** The server comes first, so nobody ever sees an old page while it answers. Mostly the browser has asked it already, before this file was awake (`ahead`). */
async function open(event: FetchEvent): Promise<Response> {
  const asked = Promise.resolve(event.preloadResponse as Promise<Response | undefined>).then((answer) => answer ?? fetch(event.request));
  // Somebody who never answers does not hold up the next worker.
  event.waitUntil(Promise.race([asked.catch(() => {}), after(2 * PATIENCE)]));
  try {
    const answer = await Promise.race([asked, after(PATIENCE)]);
    if (answer && answer.status < 500) return answer;
  } catch { /* no line */ }
  return await caches.match(PAGE, { cacheName: MINE }).catch(() => undefined) ?? asked;
}
/** A file has the mark of its content in its name, so the one here is the one that is asked for, also by an older page that is still open. */
const file = async (request: Request): Promise<Response> => await caches.match(request, { ignoreVary: true }).catch(() => undefined) ?? fetch(request);
/** A page asks which one this worker belongs to. */
self.addEventListener('message', (event) => { if ((event.data as { is?: unknown } | null)?.is === 'mark') event.ports[0]?.postMessage(MARK); });

// ── New mail, and threads that are back ─────────────────────────
/** What the server sends (server/push/notices.ts). */
type Notice = { tag: string; title: string; body: string; threads: string[]; back?: string[]; where?: 'drafts'; drafts?: string[]; quiet?: true; needs: number } | { clear: string[]; needs: number };
/** Pages of ours with a window of their own, the one that was looked at last first. */
const windows = async () => (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).filter((one) => one.frameType !== 'nested' && isPage(new URL(one.url).pathname));
/** Safari ends the whole thing when a push shows nothing, also while somebody looks at the page. */
const mustShow = /Safari/.test(navigator.userAgent) && !/Chrom|Android/.test(navigator.userAgent);

self.addEventListener('push', (event) => {
  let notice: Notice;
  try { notice = event.data!.json() as Notice; } catch { return; }
  event.waitUntil(tell(notice));
});
async function tell(notice: Notice): Promise<void> {
  const { needs } = notice, icon = navigator as WorkerNavigator & { setAppBadge?: (n: number) => Promise<void> };
  await icon.setAppBadge?.(needs).catch(() => {});
  if ('clear' in notice) { for (const one of await self.registration.getNotifications()) if (notice.clear.includes(one.tag)) one.close(); return; }
  // Whoever looks at the page sees the mail come in, but not where they have to sign in first. The address that a worker is told can be the one a window began with, so the page says it.
  // One that is just being closed says nothing, and the browser can still count it. So it is looked for once more.
  const looked = async () => (await windows()).find((one) => one.focused && one.visibilityState === 'visible'), seen = mustShow ? undefined : await looked();
  if (seen && !(await ask(seen, { is: 'waits' }, 500)) && (await looked())?.id === seen.id) return;
  const { title, body, tag, threads, back, where, drafts, quiet } = notice;
  await self.registration.showNotification(title, { body, tag, renotify: true, ...(quiet ? { silent: true } : {}), icon: '/app/icon-192.png', badge: '/app/badge-96.png', data: { threads, back, where, drafts } } as NotificationOptions);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { threads = [], where } = (event.notification.data ?? {}) as { threads?: string[]; where?: 'drafts' };
  event.waitUntil(go(threads.length === 1 ? threads[0]! : null, where));
});
/** Opens the thread, or the list when there are several, or the drafts, in the window that is there, or in a new one. */
async function go(thread: string | null, where?: 'drafts'): Promise<void> {
  // One press brings one window to the front, or opens one. A window where somebody has to sign in first would use that up.
  // One that sleeps says nothing, and then its address counts.
  for (const one of await windows()) if (!(await ask(one, { is: 'waits' }, 500, new URL(one.url).pathname === '/for')) && await one.focus().then(() => true, () => true) && await heard(one, thread, where)) return;
  await self.clients.openWindow(thread ? `/t/${encodeURIComponent(thread)}` : where ? `/#/${where}` : '/');
}
/** Whether a page has taken it. One that does not answer is on its way out. */
const heard = (page: WindowClient, thread: string | null, where?: 'drafts') => ask(page, { is: 'open', thread, where }, 1500);
/** Whether a page says yes to it in this time. `silent`: what it means when it says nothing. */
const ask = (page: WindowClient, what: object, ms: number, silent = false) => new Promise<boolean>((done) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = ({ data }) => done(data === true);
  setTimeout(done, ms, silent);
  page.postMessage(what, [port2]);
});
