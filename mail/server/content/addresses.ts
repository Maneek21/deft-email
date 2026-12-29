/** Who a mail is from and to: reading lists of addresses in every form they come in, and comparing them. */
import { domainToASCII } from 'node:url';
import { getDomain, parse } from 'tldts';
import type { Address } from '../../shared/types.ts';
import { strip } from './ends.ts';
import { cleanLine, decodeWords, HIDDEN } from './headers.ts';
import { LIMITS } from './limits.ts';

type Piece = { name: string; email: string | null; /** It was read by the rules, and stays as it is. */ sure: boolean; angle: boolean; quoted: boolean };

/** Reads a raw header value (folds already joined). Never throws; what is no address is kept as a name, so that nothing disappears in silence. */
export function readAddresses(raw: string | null): Address[] {
  if (!raw) return [];
  const out: Address[] = [];
  let waiting: string[] = [];
  const add = (name: string, email: string) => {
    if (out.length < LIMITS.addresses && (name || email)) out.push({ name: name.slice(0, 300).toWellFormed(), email: short(email, 320).toWellFormed() });
  };
  for (const piece of pieces(raw)) {
    if (piece.email === null) { if (piece.name) waiting.push(piece.name); continue; }
    // `Doe, Pat <pat@a.example>` without quotes, and `Support Team, <x@a.example>`: the comma belongs to the name.
    if (waiting.length && piece.angle && !piece.quoted) { piece.name = [...waiting, piece.name].filter(Boolean).join(', '); waiting = []; }
    for (const name of waiting) add(...localOrName(name));
    waiting = [];
    const email = cleanEmail(piece.email, piece.sure);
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
  // What is far away is looked for once and remembered. `open`: the words end without a space. `named`: they hold an @ that is not in quotation marks.
  let words = '', open = false, named = false, comment = '', angle: string | null = null, bare: string | null = null, sure = false, fresh = true, quotedName = false, at = 0, comma = -1, semicolon = -1, unclosed = false, left = LOOKED_AT;
  const lastAngle = raw.lastIndexOf('>');
  const say = (text: string, quoted = false) => { if (text) { words += text; open = !/\s/.test(text.at(-1)!); named ||= !quoted && text.includes('@'); } };
  const silence = () => { words = ''; open = named = false; };
  const next = (mark: string, from: number) => { const found = raw.indexOf(mark, from); return found === -1 ? Infinity : found; };
  const take = (): Piece | null => {
    // No name and no address is this long. What is longer was made to cost time.
    let name = words.slice(0, 4000).replace(/\s+/g, ' ').trim(), email = bare ?? angle;
    if (email) email = short(email, 1000);
    const side = decodeWords(comment.slice(0, 4000).trim());
    if (email === null && !quotedName) {
      const plain = decodeWords(name);
      const found = /(?<![^\s<>()[\],;:"])[^\s<>()[\],;:"]+@[^\s<>()[\],;"]+/.exec(plain);
      if (found) {
        email = found[0];
        name = plain.replace(found[0], ' ').replace(/\s+/g, ' ').trim().replace(/^mailto:$/i, '');
      }
    } else if (email === null && /^[^\s@]+@[^\s@]+$/.test(name)) { email = name; name = ''; }
    const piece = { name: decodeWords(name) || side, email, sure, angle: angle !== null, quoted: quotedName };
    silence(); comment = ''; angle = bare = null; quotedName = sure = false;
    // A remark names somebody only when it stands beside an address.
    return name || email ? piece : null;
  };
  while (at < raw.length) {
    const letter = raw[at]!;
    // The one that begins here is an address and nothing else, or it has a name before a <.
    if (fresh) {
      fresh = false;
      const one = whole(raw.slice(at, at + left), ',;');
      if ((left -= one.length) <= 0) return yield GAVE_UP;
      if (one.email) { bare = one.email; sure = true; comment = one.remark; at += one.length; continue; }
    }
    if (letter === '"') {
      // When one never closes, no later one does.
      const end = unclosed ? -1 : closing(raw, at, '"');
      if (end === -1) { unclosed = true; at++; continue; }
      const inside = plainly(raw.slice(at + 1, end));
      // `"pat smith"@a.example`: the quotes belong to the address.
      if (raw[end + 1] === '@') { const rest = /^@[^\s,;<>]+/.exec(raw.slice(end + 1, end + 400)); angle = raw.slice(at, end + 1) + (rest?.[0] ?? ''); sure = false; silence(); at = end + 1 + (rest?.[0].length ?? 0); continue; }
      say((open ? ' ' : '') + inside, true);
      quotedName = true; at = end + 1;
    } else if (letter === '(') {
      const end = closing(raw, at, ')');
      if (end === -1) { say(raw.slice(at)); at = raw.length; continue; }
      comment += `${comment ? ' ' : ''}${plainly(raw.slice(at + 1, end))}`;
      at = end + 1;
    } else if (letter === '<') {
      while (/[<\s]/.test(raw[at + 1] ?? '')) at++;
      let end = at > lastAngle ? -1 : raw.indexOf('>', at);
      if (comma < at) comma = next(',', at);
      if (semicolon < at) semicolon = next(';', at);
      const mark = Math.min(comma, semicolon);
      // The first > can stand in quotation marks or in a remark, and the address goes on behind it.
      const one = end === -1 ? null : whole(raw.slice(at + 1, at + 1 + left), '>');
      if (one && (left -= one.length) <= 0) return yield GAVE_UP;
      if (one?.email) end = at + 1 + one.length;
      if (end === -1) end = Math.min(mark, raw.length);
      const inside = one?.email ?? raw.slice(at + 1, end);
      if (inside.includes('@') || angle === null) { angle = inside; sure = Boolean(one?.email); }
      at = end + 1;
      while (raw[at] === '>') at++;
      if (raw[at - 1] !== '>' && mark !== Infinity) at = end;
    } else if (letter === ',' || letter === ';') {
      const piece = take();
      if (piece) yield piece;
      at++; fresh = true;
    } else if (letter === ':' && angle === null && !named && !(words.length < 100 && /^\s*mailto$/i.test(words))) {
      // `Friends: a@a.example, b@b.example;` is a group. Its people count, its name does not.
      if (semicolon < at) semicolon = next(';', at);
      if (semicolon !== Infinity) { silence(); quotedName = false; fresh = true; }
      at++;
    } else { say(letter); at++; }
  }
  const piece = take();
  if (piece) yield piece;
}

/** So many letters of one line are looked at to find where its addresses end. A line that was made to need more names nobody behind that: what it seems to say could be wrong. */
const LOOKED_AT = 2_000_000, GAVE_UP: Piece = { name: '…', email: null, sure: false, angle: false, quoted: false };
/** Words with dots between them, where what stood in quotation marks is only a number: "0". It touches no other letters, so that a quotation mark too many never makes one of two people. Between two dots there may be nothing: some providers gave out such names. */
const LETTER = '[^\\s"@.,:;<>()[\\]\\\\]', WHOLE = new RegExp(`^(?:"\\d+"|${LETTER}+)(?:\\.(?:"\\d+"|${LETTER}*))*@(?:\\[\\d+\\]|${LETTER}+(?:\\.${LETTER}+)*\\.?)$`);
/**
 * An address by the rules of RFC 5322 with its old forms, up to one of `ends` that does not stand in quotation marks or in a remark. `email` is without remarks and blanks.
 * Null: it is no whole address, and is read as well as it goes. `length`: so many letters were looked at.
 */
function whole(text: string, ends: '>' | ',;'): { email: string | null; remark: string; length: number } {
  const kept: string[] = [];
  let email = '', remark = '', first = '', blank = true, i = 0;
  for (; ; i++) {
    const letter = text[i] ?? '';
    if (letter ? ends.includes(letter) : ends !== '>') {
      // `@a.example,@b.example:pat@c.example` is an old way to write through whom it goes.
      if (first) email = email.replace(/ ?([.@]) ?/g, '$1').trim().replace(/^(?:@[^\s"@:,]+[ ,]*)+: ?/, '');
      return { email: first && WHOLE.test(email) ? email.replace(/["[](\d+)["\]]/g, (_all, n) => kept[n]!) : null, remark, length: i };
    }
    // A : is there only behind an old route. Before it, in a list, stands the name of a group.
    if (!letter || letter === '<' || letter === ';' || ((letter === ',' || letter === ':') && first && first !== '@')) break;
    const mark = letter === '"' ? '"' : letter === '(' ? ')' : letter === '[' ? ']' : '', end = mark ? closing(text, i, mark) : i;
    if (end === -1) { i = text.length; break; }
    // A remark goes. Between two words it leaves a blank, so that they never become one.
    if (letter === '(' || /\s/.test(letter)) { if (!blank) email += ' '; blank = true; }
    else if (letter !== ',' || first) { email += mark ? `${letter}${kept.push(text.slice(i, end + 1)) - 1}${mark}` : letter; first ||= letter; blank = false; }
    if (letter === '(') remark += `${remark ? ' ' : ''}${plainly(text.slice(i + 1, end))}`;
    i = end;
  }
  return { email: null, remark, length: i };
}
const plainly = (text: string): string => text.replace(/\\(.)/g, '$1');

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

function cleanEmail(raw: string, sure: boolean): string {
  let email = sure ? raw.replace(HIDDEN, '').toWellFormed() : cleanLine(decodeWords(raw)).replace(/^mailto:/i, '');
  // An old route: `<@relay.example:pat@a.example>`.
  if (email.startsWith('@') && email.includes(':')) email = email.slice(email.lastIndexOf(':') + 1);
  // No host ends with a quotation mark, so 'pat@a.example' stands in two of them.
  if (sure) { email = email.replace(/\.$/, ''); if (email.endsWith("'")) email = strip(email, "'"); }
  else if (!email.startsWith('"')) email = strip(email.replace(/\s+/g, ''), '"\'', '"\'>.,;');
  const at = email.lastIndexOf('@');
  return at < 0 ? email : `${email.slice(0, at)}@${email.slice(at + 1).toLowerCase()}`;
}

/** What is too long loses letters before the @, and of a host only the first ones: its end says whose mail it is. */
function short(email: string, most: number): string {
  if (email.length <= most) return email;
  const at = email.lastIndexOf('@');
  if (at < 0) return email.slice(0, most);
  const host = `@${email.slice(at + 1).slice(1 - most)}`;
  return email.slice(0, most - host.length) + host;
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
