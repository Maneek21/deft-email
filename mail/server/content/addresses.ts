/** Who a mail is from and to: reading lists of addresses in every form they come in, and comparing them. */
import { domainToASCII } from 'node:url';
import { getDomain, parse } from 'tldts';
import type { Address } from '../../shared/types.ts';
import { strip } from './ends.ts';
import { cleanLine, decodeWords } from './headers.ts';
import { LIMITS } from './limits.ts';

type Piece = { name: string; email: string | null; angle: boolean; quoted: boolean };

/** Reads a raw header value (folds already joined). Never throws; what is no address is kept as a name, so that nothing disappears in silence. */
export function readAddresses(raw: string | null): Address[] {
  if (!raw) return [];
  const out: Address[] = [];
  let waiting: string[] = [];
  const add = (name: string, email: string) => {
    if (out.length < LIMITS.addresses && (name || email)) out.push({ name: name.slice(0, 300).toWellFormed(), email: email.slice(0, 320) });
  };
  for (const piece of pieces(raw)) {
    if (piece.email === null) { if (piece.name) waiting.push(piece.name); continue; }
    // `Doe, Pat <pat@a.example>` without quotes, and `Support Team, <x@a.example>`: the comma belongs to the name.
    if (waiting.length && piece.angle && !piece.quoted) { piece.name = [...waiting, piece.name].filter(Boolean).join(', '); waiting = []; }
    for (const name of waiting) add(...localOrName(name));
    waiting = [];
    const email = cleanEmail(piece.email);
    let name = tidyName(piece.name);
    if (name.toLowerCase() === email.toLowerCase()) name = '';
    add(name, email);
  }
  for (const name of waiting) add(...localOrName(name));
  return out;
}

/** `root` alone is an address of a machine. `Undisclosed recipients` is only words. */
const localOrName = (text: string): [string, string] => /^[a-z0-9._+-]+$/i.test(text) ? ['', text] : [tidyName(text), ''];

function* pieces(raw: string): Generator<Piece> {
  // What is far away is looked for once and remembered. `open`: the words end without a space. `named`: they hold an @.
  let words = '', open = false, named = false, comment = '', angle: string | null = null, quotedName = false, at = 0, comma = -1, semicolon = -1, unclosed = false, looked = 0;
  const lastAngle = raw.lastIndexOf('>');
  const say = (text: string) => { if (text) { words += text; open = !/\s/.test(text.at(-1)!); named ||= text.includes('@'); } };
  const silence = () => { words = ''; open = named = false; };
  const next = (mark: string, from: number) => { const found = raw.indexOf(mark, from); return found === -1 ? Infinity : found; };
  const take = (): Piece | null => {
    // No name and no address is this long. What is longer was made to cost time.
    let name = words.slice(0, 4000).replace(/\s+/g, ' ').trim(), email: string | null = angle?.slice(0, 1000) ?? null;
    const side = decodeWords(comment.slice(0, 4000).trim());
    if (email === null && !quotedName) {
      const plain = decodeWords(name);
      const found = /(?<![^\s<>()[\],;:"])[^\s<>()[\],;:"]+@[^\s<>()[\],;"]+/.exec(plain);
      if (found) {
        email = found[0];
        name = plain.replace(found[0], ' ').replace(/\s+/g, ' ').trim().replace(/^mailto:$/i, '');
      }
    } else if (email === null && /^[^\s@]+@[^\s@]+$/.test(name)) { email = name; name = ''; }
    const piece = { name: decodeWords(name) || side, email, angle: angle !== null, quoted: quotedName };
    silence(); comment = ''; angle = null; quotedName = false;
    return piece.name || piece.email ? piece : null;
  };
  while (at < raw.length) {
    const letter = raw[at]!;
    if (letter === '"') {
      // When one never closes, no later one does.
      const end = unclosed ? -1 : closing(raw, at, '"');
      if (end === -1) { unclosed = true; at++; continue; }
      const inside = raw.slice(at + 1, end).replace(/\\(.)/g, '$1');
      // `"pat smith"@a.example`: the quotes belong to the address.
      if (raw[end + 1] === '@') { const rest = /^@[^\s,;<>]+/.exec(raw.slice(end + 1, end + 400)); angle = raw.slice(at, end + 1) + (rest?.[0] ?? ''); silence(); at = end + 1 + (rest?.[0].length ?? 0); continue; }
      say((open ? ' ' : '') + inside);
      quotedName = true; at = end + 1;
    } else if (letter === '(') {
      const end = closing(raw, at, ')');
      if (end === -1) { say(raw.slice(at)); at = raw.length; continue; }
      comment += `${comment ? ' ' : ''}${raw.slice(at + 1, end).replace(/\\(.)/g, '$1')}`;
      at = end + 1;
    } else if (letter === '<') {
      let end = at > lastAngle ? -1 : raw.indexOf('>', at);
      if (comma < at) comma = next(',', at);
      if (semicolon < at) semicolon = next(';', at);
      const mark = Math.min(comma, semicolon);
      // The first > can stand in quotation marks or in a remark, and the address goes on behind it.
      const whole = end !== -1 && /["(]/.test(raw.slice(at + 1, Math.min(end, at + LONGEST))) && looked++ < LIMITS.addresses ? inBrackets(raw.slice(at + 1, at + LONGEST)) : null;
      if (whole) end = at + 1 + whole.length;
      if (end === -1) end = Math.min(mark, raw.length);
      const inside = whole?.email ?? raw.slice(at + 1, end).replace(/^[<\s]+/, '');
      if (inside.includes('@') || angle === null) angle = inside;
      at = end + 1;
      while (raw[at] === '>') at++;
      if (raw[at - 1] !== '>' && mark !== Infinity) at = end;
    } else if (letter === ',' || letter === ';') {
      const piece = take();
      if (piece) yield piece;
      at++;
    } else if (letter === ':' && angle === null && !named && !(words.length < 100 && /^\s*mailto$/i.test(words))) {
      // `Friends: a@a.example, b@b.example;` is a group. Its people count, its name does not.
      if (semicolon < at) semicolon = next(';', at);
      if (semicolon !== Infinity) { silence(); quotedName = false; }
      at++;
    } else { say(letter); at++; }
  }
  const piece = take();
  if (piece) yield piece;
}

/** Longer than any address with a remark in it. */
const LONGEST = 1000;
/** What stands behind a <, up to the > that belongs to it. Null: it is no whole address, and is read as well as it goes. */
function inBrackets(text: string): { email: string; length: number } | null {
  // What is in quotation marks waits here, and only its number stands in `email` meanwhile: "0".
  const quoted: string[] = [];
  let email = '';
  for (let i = 0; i < text.length; i++) {
    const letter = text[i]!;
    if (letter === '>') {
      // `@a.example,@b.example:pat@c.example` is an old way to write through whom it goes.
      email = email.replace(/\s*([.@])\s*/g, '$1').trim().replace(/^(?:@[^\s"@:,]+[\s,]*)+:\s*/, '');
      return /^(?:"\d+"|[^\s"@])+@[^\s"@]+$/.test(email) ? { email: email.replace(/"(\d+)"/g, (_all, n) => quoted[n]!), length: i } : null;
    }
    if (letter === '<' || letter === ';' || (letter === ',' && !/^\s*@/.test(email))) return null;
    if (letter !== '"' && letter !== '(') { email += letter; continue; }
    const end = closing(text, i, letter === '"' ? '"' : ')');
    if (end === -1) return null;
    // A remark goes. Between two words it leaves a space, so that they never become one.
    email += letter === '"' ? `"${quoted.push(text.slice(i, end + 1)) - 1}"` : ' ';
    i = end;
  }
  return null;
}

function closing(text: string, at: number, mark: string): number {
  let depth = 1;
  for (let i = at + 1; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === mark) { if (--depth === 0) return i; }
    else if (mark === ')' && text[i] === '(') depth++;
  }
  return -1;
}

function tidyName(name: string): string {
  let out = cleanLine(name);
  for (let i = 0; i < 3 && /^(["'“‘«]).*(["'”’»])$/.test(out) && out.length > 1; i++) out = out.slice(1, -1).trim();
  return out;
}

function cleanEmail(raw: string): string {
  let email = cleanLine(decodeWords(raw)).replace(/^mailto:/i, '');
  // An old route: `<@relay.example:pat@a.example>`.
  if (email.startsWith('@') && email.includes(':')) email = email.slice(email.lastIndexOf(':') + 1);
  if (!email.startsWith('"')) email = strip(email.replace(/\s+/g, ''), '"\'', '"\'>.,;');
  const at = email.lastIndexOf('@');
  return at < 0 ? email : `${email.slice(0, at)}@${email.slice(at + 1).toLowerCase()}`;
}

/** The part after the @, as machines write it. Empty when there is none. */
export function domainOf(email: string): string {
  const at = email.lastIndexOf('@');
  return at < 0 ? '' : hostName(email.slice(at + 1));
}
export const hostName = (host: string): string => domainToASCII(host.replace(/\.$/, '').toLowerCase());

/**
 * The name someone registered: `news.shop.example` and `shop.example` are the same site, `a.github.io` and `b.github.io` are two.
 * It comes from the public suffix list, with its private part. The list is in the package and nothing is fetched.
 */
export function siteOf(host: string): string {
  const name = hostName(host);
  return getDomain(name, { allowPrivateDomains: true, extractHostname: false, validateHostname: false }) ?? name;
}

/** Does this name end like one that can be on the internet: `bank.com`, and not `7.30pm`? Others have their names under `gov.uk`, and it is a site of its own too. */
export function hasRealEnding(host: string): boolean {
  const { domain, publicSuffix, isIcann } = parse(hostName(host), { extractHostname: false, validateHostname: false });
  return isIcann === true && (domain !== null || publicSuffix?.includes('.') === true);
}

/** `www.gov.uk` is the site `gov.uk`, though others have their names under that. `www.github.io` stays as it is: anybody can be `www` there. */
export function withoutWww(host: string): string {
  const name = hostName(host), bare = name.replace(/^www\./, ''), { domain, isIcann } = parse(bare, { extractHostname: false, validateHostname: false });
  return domain === null && isIcann === true ? bare : name;
}

/** Two spellings of one mailbox. Only the sure rule: capitals do not count. */
export const sameEmail = (a: string, b: string): boolean => emailKey(a) === emailKey(b);
export function emailKey(email: string): string {
  const at = email.lastIndexOf('@');
  return at < 0 ? email.toLowerCase() : `${email.slice(0, at).toLowerCase()}@${domainOf(email) || email.slice(at + 1).toLowerCase()}`;
}
/** Good enough to send to: one @, a name before it, a host after it, no spaces or control marks. */
export const looksLikeEmail = (email: string): boolean => email.length <= 254 && /^(?:"[^"\p{Cc}]+"|[^\s@"<>()[\],;:\\\p{Cc}]+)@[^\s@<>()[\],;:\\\p{Cc}]+$/u.test(email) && /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(domainOf(email)) && !email.includes('..');
