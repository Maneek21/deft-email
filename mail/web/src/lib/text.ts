import type { Address, ThreadRow } from '../../../shared/types.ts';
import { sinceDay } from './time.ts';

export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
export const nameOf = (who: Address) => who.name || who.email;
export function firstName(who: Address): string {
  if (!who.name || who.name.includes('@')) return who.name || who.email.split('@')[0]!;
  const parts = who.name.split(/\s+/);
  return /^(dr|prof|mr|mrs|ms)\.?$/i.test(parts[0]!) && parts.length > 1 ? `${parts[0]} ${parts.at(-1)}` : parts[0]!;
}
/** Who a row is about: people from outside first, the latest writer before the others. */
export function names(row: ThreadRow): string {
  const people = [...row.people].reverse(), others = people.filter((one) => !one.me), outside = others.filter((one) => !one.team);
  // We wrote and nobody answered: what counts is who it went to.
  if (others.length && row.places.every((one) => one === 'sent')) return `To ${(outside.length ? outside : others).map(nameOf).join(', ')}`;
  if (!others.length) return people[0] ? 'Me' : 'Nobody';
  if (people.length === 1) return nameOf(people[0]!);
  const [first, ...rest] = outside.length ? [...outside, ...people.filter((one) => !outside.includes(one))] : people;
  return [first!.me ? 'Me' : nameOf(first!), ...rest.map((one) => (one.me ? 'me' : firstName(one)))].join(', ');
}
/** Why a thread came back, for the one who waits. */
export const unanswered = (waits: NonNullable<ThreadRow['waits']>): string => `${waits.automatic ? 'Only an automatic reply' : 'Nobody has answered'} since ${sinceDay(waits.since)}`;
/** The first words that say something: a list has no room for "Hi Ines,". */
export function gist(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim(), rest = line.replace(/^((hi|hello|dear|good morning|morning|bonjour|hey)\b[^,.!?]{0,34}[,.!]\s+)+/i, '');
  return rest.length > 8 ? rest[0]!.toUpperCase() + rest.slice(1) : line;
}
export const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`);
export type FileKind = 'image' | 'pdf' | 'sheet' | 'zip' | 'doc';
export const fileKind = (type: string, name = ''): FileKind => (/^image\//.test(type) ? 'image' : /pdf/.test(type) ? 'pdf' : /sheet|excel|csv/.test(type) ? 'sheet' : /zip|compressed|tar/.test(type) || /\.(zip|rar|7z|gz)$/i.test(name) ? 'zip' : 'doc');
export const capital = (text: string) => (text ? text[0]!.toUpperCase() + text.slice(1) : text);
/** The thread that an address names, or null when it means nothing. */
export function threadIn({ hash, pathname }: { hash: string; pathname: string }): string | null { try { const id = /^#?\/t\/([^?]+)/.exec(hash || pathname)?.[1]; return id ? decodeURIComponent(id) : null; } catch { return null; } }
/** The server puts the words that a search found between two marks. */
export const pieces = (text: string): [string, boolean][] => text.split(/\u0001([^\u0001\u0002]*)\u0002/).map((one, i): [string, boolean] => [one.replace(/[\u0001\u0002]/g, ''), i % 2 === 1]).filter(([one]) => one);
