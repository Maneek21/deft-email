/** Mail addresses as people type and paste them. */
import type { Address } from '../../../shared/types.ts';

/** Good enough to try. Whether somebody is there, only their mail server knows. */
export function isAddress(email: string): boolean {
  const at = email.lastIndexOf('@'), name = email.slice(0, at), host = email.slice(at + 1);
  return at > 0 && email.length <= 320 && /^[^\s@,;:<>()[\]\\"]+$/.test(name) && !/^\.|\.$|\.\./.test(name) && /^(?!-)[\p{L}\p{M}\p{N}-]+(?<!-)(\.(?!-)[\p{L}\p{M}\p{N}-]+(?<!-))+$/u.test(host);
}
/** In a draft of an assistant the names are its own choice, and say nothing about where the mail goes. So there everybody stands with their address. */
export const withAddress = ({ name, email }: Address) => (name && name !== email ? `${name} (${email})` : email);
export const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** Those who are not in `there` yet, each once. */
export function newOnes(people: Address[], there: Address[]): Address[] {
  const seen = new Set(there.map((one) => one.email.toLowerCase()));
  return people.filter((one) => { const key = one.email.toLowerCase(), first = !seen.has(key); seen.add(key); return first; });
}

const tidy = (name: string) => name.replace(/^["'\s]+|["'\s]+$/g, '').replace(/\s+/g, ' ');
/** Every address in a text: one that was typed, or a list from a mail, a table or a page. What is no address is kept as it stands, so that the person sees it. */
export function readList(text: string): Address[] {
  const out: Address[] = [];
  // A name before an address in a list from a table, or `Lee, Ann <ann@x.example>`: it waits for its address.
  let waiting: { name: string; end: string }[] = [];
  const add = (name: string, email: string) => { const clean = tidy(name); out.push({ name: same(clean, email) ? '' : clean.slice(0, 300), email: email.slice(0, 320) }); };
  const drop = () => { for (const { name } of waiting) add('', name); waiting = []; };
  for (const [, piece = '', end = ''] of text.matchAll(/((?:"[^"]*"|<[^<>]*>|[^,;\n\r\t"<]|["<])*)([,;\n\r\t]|$)/g)) {
    const one = piece.trim(), angle = /^(.*?)<\s*(?:mailto:)?([^<>]*?)\s*>$/is.exec(one);
    if (!one) continue;
    if (angle) {
      const quoted = angle[1]!.includes('"'), before = !quoted && waiting.length && angle[1]!.trim() && waiting.every((x) => x.end === ',') ? waiting.map((x) => x.name) : [];
      if (before.length) waiting = [];
      drop();
      add([...before, angle[1]!.trim()].join(', '), angle[2]!);
      continue;
    }
    const words = one.replace(/\bmailto:/gi, '').split(/\s+/), found = words.filter((word) => word.includes('@'));
    if (!found.length) { waiting.push({ name: tidy(one), end }); continue; }
    if (found.length === 1) {
      const before = waiting.at(-1)?.end === '\t' ? waiting.pop()!.name : '';
      drop();
      add(words.filter((word) => word !== found[0]).join(' ') || before, found[0]!);
    } else { drop(); found.forEach((email) => add('', email)); }
  }
  drop();
  return out;
}
