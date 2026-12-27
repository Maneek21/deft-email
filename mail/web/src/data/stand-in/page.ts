/**
 * The page with made-up mail and no server: `/stand-in.html`. Not in the built client.
 * What it shows is chosen in the address: `?rows=5000`, `?slow=50`, `?theme=dark`, `?defty`, `?asks` (permissions are asked for first), `?away` (Deft can not be reached), `?state=` with one of the names below.
 * In the console and in tests `standIn` has the switches: `standIn.turn('offline', true)`, `standIn.turn('arrive')`, `standIn.slow = 500`, `standIn.refuseNext = {...}`.
 */
import { SESSION } from '../session.ts';
import { StandIn, type Entry, type Turn } from './server.ts';
import { through } from './xhr.ts';

const query = new URLSearchParams(location.search), KEY = 'stand-in';
const entries = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Entry[] | null, journal = entries ?? [];
const theme = query.get('theme');
if (!entries) {
  // A new tab begins at the beginning, whatever an earlier one left on this device.
  localStorage.clear();
  for (const { name } of await indexedDB.databases()) if (name) await new Promise<void>((done) => { const ask = indexedDB.deleteDatabase(name); ask.onsuccess = ask.onerror = ask.onblocked = () => done(); });
  if (theme) localStorage.setItem('deft-email:look', JSON.stringify({ theme }));
  if (query.get('state') !== 'signed-out') localStorage.setItem(SESSION, JSON.stringify({ session: 'stand-in', until: Date.now() + 90 * 86_400_000, who: null, name: '' }));
}
// What the server writes into the page.
if (query.has('deft')) document.head.append(Object.assign(document.createElement('meta'), { name: 'deft-address', content: query.get('deft')! }));
const home = new URL(location.href);
home.searchParams.delete('state'); home.hash = '';
export const standIn = new StandIn({
  rows: Number(query.get('rows') ?? 0), slow: Number(query.get('slow') ?? 0), defty: query.has('defty'), asks: query.has('asks'), away: query.has('away'), home: home.href, ...(query.has('deft') ? { deft: query.get('deft')! } : {}), ...(theme === 'dark' || theme === 'light' ? { theme } : {}),
  note: (entry) => { journal.push(entry); sessionStorage.setItem(KEY, JSON.stringify(journal)); },
});
standIn.replay(journal);
const real = window.fetch.bind(window);
window.fetch = (input, init) => (/^\/api\//.test(String(input)) ? standIn.fetch(input, init) : real(input, init));
Object.assign(window, { standIn, XMLHttpRequest: through(() => standIn) });

const fill = (steps: number) => { standIn.turn('fillStart'); let n = 0; const go = () => { standIn.turn('fillStep', 2); if (++n < steps) setTimeout(go, 170); }; setTimeout(go, 350); };
const STATES: Record<string, () => void> = {
  offline: () => setTimeout(() => standIn.turn('offline', true), 1500), expired: () => standIn.turn('mailboxOut', 'accounts'), trouble: () => standIn.turn('trouble', 'hello'), empty: () => standIn.turn('empty'),
  filling: () => fill(Number(query.get('steps') ?? 30)), 'first-run': () => standIn.turn('noMailboxes'), writing: () => { const one = setInterval(() => { if (!standIn.listening) return; clearInterval(one); standIn.turn('writingOn', 'po', 'tomas'); }, 50); }, arriving: () => setInterval(() => standIn.turn('arrive'), 4000),
};
if (!entries) { sessionStorage.setItem(KEY, '[]'); STATES[query.get('state') ?? '']?.(); }
await import('../../../main.tsx');
export type { Turn };
