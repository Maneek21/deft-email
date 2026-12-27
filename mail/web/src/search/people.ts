/** People one can write to or look for: from the mail on this device at once, then from the server. */
import { useEffect, useState } from 'react';
import type { Address } from '../../../shared/types.ts';
import { callName, mail, whoHas } from '../lib/store.ts';
import { answering } from '../team/give.ts';
import { nameOf } from '../lib/text.ts';
import { isAddress } from '../write/address.ts';

type Known = Address & { team: boolean; count: number };
let known: { rev: number; all: Map<string, Known> } | null = null, whose = '';
const heard = new Map<string, Known[]>();
mail.onForget(() => { known = null; heard.clear(); });
/** What one person knows is not for the next one who signs in here. */
function forWhom(): string { const now = mail.me?.person.id ?? ''; if (now !== whose) { whose = now; known = null; heard.clear(); } return now; }
/** Everyone this device has mail from, and the colleagues. Enough to offer someone before the server has answered, and without a line. */
function here(): Map<string, Known> {
  forWhom();
  if (known && mail.book.rev - known.rev < 50) return known.all;
  const all = new Map<string, Known>(), ours = new Set(mail.me?.mailboxes.map((one) => one.email.toLowerCase()));
  const add = (one: Address, team: boolean, count: number) => { const key = one.email.toLowerCase(), old = all.get(key); if (!isAddress(one.email) || ours.has(key)) return; all.set(key, { name: old?.name || one.name, email: one.email, team: team || (old?.team ?? false), count: (old?.count ?? 0) + count }); };
  for (const one of mail.deft?.people ?? []) add(one, true, 1);
  for (const row of mail.book.base.values()) for (const one of row.people) if (!one.me) add(one, one.team, 1);
  known = { rev: mail.book.rev, all };
  return all;
}
const fits = (one: Address, q: string) => [...one.name.toLowerCase().split(/[\s.]+/), one.name.toLowerCase(), one.email.toLowerCase(), one.email.toLowerCase().split('@')[1] ?? ''].some((part) => part.startsWith(q));
/** People for these letters: at once from this device, then what the server knows. */
export function usePeople(text: string): Known[] {
  const q = text.trim().toLowerCase(), [, again] = useState(0);
  useEffect(() => {
    const who = forWhom();
    if (!q || heard.has(q) || !mail.line.up) return;
    let mine = true;
    // Not for each letter of a quick hand. A server that cannot answer is no reason to say anything: the people of this device are there.
    const timer = setTimeout(() => void mail.call('people', { in: { q } }).then(({ people }) => { if (who !== forWhom()) return; if (heard.size > 200) heard.clear(); heard.set(q, people); if (mine) again((n) => n + 1); }, () => {}), 120);
    return () => { mine = false; clearTimeout(timer); };
  }, [q]);
  if (!q) return [];
  const all = new Map<string, Known>();
  for (const one of [...heard.get(q) ?? [], ...[...here().values()].filter((one) => fits(one, q))]) { const key = one.email.toLowerCase(), old = all.get(key); if (!old || one.count > old.count) all.set(key, one); }
  const mine = new Set([mail.me?.person.email ?? '', ...(mail.me?.mailboxes ?? []).map((one) => one.email)].map((one) => one.toLowerCase()));
  // The server may find people by words this page does not know. Whoever begins with these letters comes first.
  return [...all.values()].filter((one) => !mine.has(one.email.toLowerCase())).sort((a, b) => Number(fits(b, q)) - Number(fits(a, q)) || Number(b.team) - Number(a.team) || b.count - a.count || nameOf(a).localeCompare(nameOf(b)));
}
/** The name that belongs to an address, when this device knows one. */
export const nameHere = (email: string): string => here().get(email.toLowerCase())?.name ?? '';
/** Who has something in a shared mailbox, for `with:`. With no letters yet it begins with oneself and with nobody. `alone`: no "with:" stands there, so only colleagues are meant, and one of them is enough. */
export function holders(text: string, alone: boolean): { name: string; says: string }[] {
  const q = text.trim().toLowerCase(), me = mail.me?.person.id, all = [...new Map((mail.me?.mailboxes ?? []).flatMap((box) => answering(box).map((one) => [one.id, one] as const))).values()].filter((one) => one.id !== me);
  const them = all.filter((one) => fits(one, q)).map((one) => ({ name: callName(one.id)!, says: whoHas(one.id) }));
  return alone ? (q.length > 1 ? them.slice(0, 1) : []) : [...('me'.startsWith(q) ? [{ name: 'me', says: 'You have it' }] : []), ...('nobody'.startsWith(q) ? [{ name: 'nobody', says: 'Nobody has it' }] : []), ...them].filter((one) => one.name.toLowerCase() !== q).slice(0, 5);
}
