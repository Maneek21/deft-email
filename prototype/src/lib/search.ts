import type { Thread } from './types';
import { client, mailbox, person } from '../data/people';
import { oneLine } from './html';
import { dateIn, now } from './time';

export type Query = { words: string[]; tests: { key: string; value: string; not: boolean }[] };
/** The words before a colon that mean something. Gmail's own names work too. */
export const OPERATORS: { key: string; example: string; says: string }[] = [
  { key: 'from', example: 'from:amara', says: 'who wrote it' },
  { key: 'to', example: 'to:felix', says: 'who got it' },
  { key: 'subject', example: 'subject:invoice', says: 'words in the subject' },
  { key: 'has', example: 'has:file', says: 'with an attachment' },
  { key: 'is', example: 'is:unread', says: 'unread, or snoozed' },
  { key: 'client', example: 'client:kestrel', says: 'a client in Contacts' },
  { key: 'in', example: 'in:archive', says: 'a place or a mailbox' },
  { key: 'before', example: 'before:"December 1"', says: 'older than a day' },
  { key: 'after', example: 'after:"December 4"', says: 'newer than a day' },
];
const KEYS = new Set(OPERATORS.map((one) => one.key));

export function parse(text: string): Query {
  const query: Query = { words: [], tests: [] };
  for (const hit of text.matchAll(/(-?)([a-z]+):("[^"]*"?|\S*)|"([^"]*)"?|(\S+)/gi)) {
    const key = hit[2]?.toLowerCase();
    if (key && KEYS.has(key)) { const value = hit[3].replace(/"/g, '').toLowerCase(); if (value) query.tests.push({ key, value, not: hit[1] === '-' }); }
    else { const word = (hit[4] ?? hit[5] ?? hit[0]).replace(/"/g, '').toLowerCase(); if (word) query.words.push(word); }
  }
  return query;
}

type Index = { all: string; from: string; to: string; files: boolean };
const index = new WeakMap<Thread, Index>();
function indexOf(thread: Thread): Index {
  let made = index.get(thread);
  if (!made) {
    const name = (id: string) => { const one = person(id); return `${one.name} ${one.email} ${one.org ?? ''}`; };
    const from = thread.msgs.map((one) => name(one.from)).join(' '), to = thread.msgs.flatMap((one) => [...one.to, ...(one.cc ?? [])]).map(name).join(' ');
    made = { from: from.toLowerCase(), to: to.toLowerCase(), files: thread.msgs.some((one) => one.files?.length), all: `${thread.subject} ${from} ${client(thread.client)?.name ?? ''} ${thread.msgs.map((one) => `${oneLine(one.html)} ${one.files?.map((file) => file.name).join(' ') ?? ''}`).join(' ')}`.toLowerCase() };
    index.set(thread, made);
  }
  return made;
}
const dates = new Map<string, number | null>();
function dateOf(value: string): number | null {
  if (!dates.has(value)) {
    const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00`).getTime() : null;
    const short = value.replace(/^(jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*(\d)/i, (_, m: string, d: string) => `${['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'].find((one) => one.startsWith(m.toLowerCase()))} ${d}`);
    const named = dateIn(short, now());
    let t = iso ?? (named ? new Date(named.at).setHours(0, 0, 0, 0) : null);
    // A search looks back: "October 1" is the last one, and so is "friday".
    if (t !== null && iso === null && t > now()) { const d = new Date(t); if (/\d/.test(value)) d.setFullYear(d.getFullYear() - 1); else if (value !== 'tomorrow') d.setDate(d.getDate() - 7); t = d.getTime(); }
    dates.set(value, t);
  }
  return dates.get(value)!;
}
export function matches(thread: Thread, query: Query): boolean {
  const made = indexOf(thread);
  // Spam and the bin only when they are asked for, as everywhere.
  if ((thread.place === 'spam' || thread.place === 'bin') && !query.tests.some((one) => one.key === 'in' && one.value === thread.place)) return false;
  for (const word of query.words) if (!made.all.includes(word)) return false;
  for (const { key, value, not } of query.tests) if (test(thread, made, key, value) === not) return false;
  return true;
}
function test(thread: Thread, made: Index, key: string, value: string): boolean {
  const last = thread.msgs[thread.msgs.length - 1].at;
  switch (key) {
    case 'from': return made.from.includes(value) || (value === 'me' && thread.msgs.some((one) => one.from === 'ines'));
    case 'to': return made.to.includes(value);
    case 'subject': return thread.subject.toLowerCase().includes(value);
    case 'has': return /^(file|files|attachment|attachments)$/.test(value) ? made.files : value === 'invitation' ? thread.msgs.some((one) => one.invite) : false;
    case 'is': return value === 'unread' ? thread.unread : value === 'read' ? !thread.unread : value === 'snoozed' ? thread.place === 'snoozed' : false;
    case 'client': return (client(thread.client)?.name ?? '').toLowerCase().includes(value);
    case 'in': return thread.place === value || (value === 'anywhere') || (value === 'bin' && thread.place === 'bin') || mailbox(thread.box).name.toLowerCase() === value || mailbox(thread.box).email.startsWith(value);
    case 'before': { const t = dateOf(value); return t !== null && last < t; }
    case 'after': { const t = dateOf(value); return t !== null && last >= t; }
    default: return false;
  }
}
