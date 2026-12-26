/** Finding the older mail under an answer, so that the page can fold it away. When it is not certain, everything stays where it is. */
import { Front, strip } from './ends.ts';
import { BLOCKS, El } from './tree.ts';

const WROTE = `wrote|writes|schrieb|schreibt|a écrit|a ecrit|escribió|escribio|ha scritto|scrisse|escreveu|schreef|het volgende geschreven|skrev|kirjoitti|napisał\\(a\\)|napisała|napisał|pisze|napsal\\(a\\)|napsala|napsal|napísal\\(a\\)|napísala|napísal|ezt írta|a scris|написала|написал\\(а\\)|написал|написа|пишет|написав|написала|пише|έγραψε|şunu yazdı|yazdı|napisao\\/la|napisao|je napisala|pisal|va escriure|rašė|rakstīja|kirjutas|skrifaði|ने लिखा|लिखा|লিখেছেন|写道|写到|のメール|님이 작성`;
const ENDS = new RegExp(`(?:^|[\\s,>)"»”])(?:${WROTE})\\s*(?:\\([^()]{0,80}\\))?\\s*[:：]\\s*$`, 'i');
const MIDDLE = /(?:^|\s)(?:schrieb|schreef|skrev|kirjoitti|escribió|ezt írta|yazdı|heeft)\s./i;
const STARTS = /^\W{0,3}(on|am|le|el|il|em|op|den|w dniu|dnia|dne|dňa|în|pe|на|в|στις|tarihinde|a|kl|\d|[०-९]|mon|tue|wed|thu|fri|sat|sun|ma|di|wo|do|vr|za|zo|to|ke|pe|la|su|пн|вт|ср|чт|пт|сб|вс)[\s.,\d०-९]/i;
/** "On 3 March 2026, Pat Doe <pat@a.example> wrote:" and its sisters. */
export function isAttribution(text: string): boolean {
  const line = text.replace(/[\s\u00a0\u202f]+/g, ' ').replace(/[\u200e\u200f]/g, '').trim();
  if (line.length < 8 || line.length > 400 || !/[:：]$/.test(line) || !/[\d०-९@]/.test(line)) return false;
  if (ENDS.test(line.slice(-140))) return true;
  // The verb first, then the name: only what stands between the last two colons can be that.
  const from = Math.max(line.lastIndexOf(':', line.length - 2), line.lastIndexOf('：', line.length - 2), line.length - 220, 0);
  if (MIDDLE.test(line.slice(from, -1))) return true;
  // Gmail in Russian and Ukrainian leaves the verb out: a time, a name, an address, a colon.
  const address = /<[^<>\s@]+@[^<>\s@]+> ?:$/.exec(line);
  return address !== null && /\d[:.]\d\d\D/.test(line.slice(0, address.index));
}

const FROM = 'from|von|de|da|van|från|fra|lähettäjä|od|feladó|de la|от|от кого|від|από|kimden|gönderen|प्रेषक|से|差出人|发件人|寄件者';
const DATE = 'sent|date|sent at|gesendet|datum|envoyé|enviado|enviado el|enviada em|fecha|data|data invio|inviato|verzonden|skickat|sendt|dato|lähetetty|päivämäärä|wysłano|odesláno|elküldve|dátum|trimis|отправлено|дата|надіслано|στάλθηκε|ημερομηνία|gönderildi|gönderme tarihi|tarih|भेजा गया|दिनांक|तारीख|日時|送信日時|发送时间|日期';
const TO = 'to|an|à|a|para|per|aan|till|til|vastaanottaja|do|komu|címzett|către|кому|προς|kime|alıcı|प्रति|को|pour|destinataire|destinatario|宛先|收件人';
const SUBJECT = 'subject|betreff|objet|asunto|oggetto|assunto|onderwerp|ämne|emne|aihe|temat|předmět|predmet|tárgy|subiect|тема|θέμα|konu|विषय|件名|主题|主旨';
/** The names of a field at the start of a line. The signs in front of it are off already, see `headOf`. */
const field = (names: string) => new RegExp(`^(?:${names})\\s*[*_]*\\s*[:：]`, 'i');
/** The start of a line, as far as a name of a field can reach. The stars around bold words do not count. */
const headOf = (line: string | undefined): string => strip((line ?? '').slice(0, 1000), '*_>', '').slice(0, 60).replace(/\*/g, '');
const [isFrom, isDate, isTo, isSubject] = [field(FROM), field(DATE), field(TO), field(SUBJECT)];
/** Outlook's four lines: From, Sent, To, Subject. Three of the four, starting with the first, are enough. */
function isHeadBlock(lines: string[]): boolean {
  if (!isFrom.test(headOf(lines[0]))) return false;
  const near = lines.slice(1, 9).map(headOf);
  return [isDate, isTo, isSubject].filter((one) => near.some((line) => one.test(line))).length >= 2;
}
const ORIGINAL = /^[-_=*]{2,} ?(original message|original appointment|reply message|ursprüngliche nachricht|ursprünglicher termin|message d[’']origine|message original|mensaje original|messaggio originale|oorspronkelijk bericht|mensagem original|oprindelig meddelelse|ursprungligt meddelande|opprinnelig melding|alkuperäinen viesti|wiadomość oryginalna|původní zpráva|pôvodná správa|eredeti üzenet|mesaj original|исходное сообщение|пересылаемое сообщение|оригинальное сообщение|orijinal mesaj|मूल संदेश) ?[-_=*]{2,}$/i;
const PASSED_ON = /^(?:[-_=*]{3,} ?)?(forwarded message|begin forwarded message|weitergeleitete nachricht|anfang der weitergeleiteten nachricht|message transféré|message transmis|début du message (?:réexpédié|transféré)|mensaje reenviado|inicio del mensaje reenviado|messaggio inoltrato|inizio messaggio inoltrato|doorgestuurd bericht|begin doorgestuurd bericht|mensagem encaminhada|mensagem reencaminhada|vidarebefordrat meddelande|videresendt (?:meddelelse|melding)|välitetty viesti|przekazana wiadomość|přeposlaná zpráva|továbbított üzenet|пересланное сообщение|пересылаемое сообщение|iletilen ileti|अग्रेषित संदेश) ?:? ?(?:[-_=*]{3,})?$/i;
/** A line that says one thing and nothing else. Longer ones are never that. */
const says = (what: RegExp, line: string): boolean => { const text = line.trim(); return text.length < 300 && what.test(text.replace(/\s+/g, ' ')); };
const FORWARD = /^\s*((re|aw|sv|vs|antw|odp|r|rif|res|ynt|отв)\s*:\s*)*(fwd?|wg|tr|rv|i|enc|doorst|vb|pd|vl|vs|továbbítás|ilt|पुनः अग्रेषित)\s*:/i;
export const isForward = (subject: string): boolean => FORWARD.test(subject);

export type Parted<T> = { fresh: T; quoted: T | null };

// ── Plain text ──────────────────────────────────────────────────
export function partText(text: string, subject = ''): Parted<string> {
  const lines = text.split('\n'), whole = { fresh: text, quoted: null };
  const quote = (line: string | undefined) => /^\s?>/.test(line ?? '');
  const blank = (line: string | undefined) => (line ?? '').trim() === '';
  const something = (from: number, to: number) => { for (let i = from; i < to; i++) if (!blank(lines[i])) return true; return false; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (blank(line)) continue;
    if (says(PASSED_ON, line)) return whole;
    const bar = says(/^_{10,}$/, line);
    let after = i + 1;
    while (bar && after < lines.length && blank(lines[after])) after++;
    if (says(ORIGINAL, line) || !quote(line) && isHeadBlock(lines.slice(i, i + 9)) || (bar && isHeadBlock(lines.slice(after, after + 9)))) {
      if (!something(0, i) || (isForward(subject) && i < 40)) return whole;
      return { fresh: lines.slice(0, i).join('\n').trimEnd(), quoted: lines.slice(i).join('\n').trim() };
    }
    let start = -1, body = -1;
    if (quote(line)) { start = i; body = i; }
    else for (let size = 1; size <= 4 && start === -1; size++) {
      if (size > 1 && blank(lines[i + size - 1])) break;
      // The last of its lines ends with a colon. That is quick to see.
      if (!/[:：]/.test(lines[i + size - 1]?.slice(-10) ?? '') || !isAttribution(lines.slice(i, i + size).join(' '))) continue;
      if (firstLine(lines, i, i + size) > i) break;
      body = i + size;
      while (body < lines.length && blank(lines[body])) body++;
      if (quote(lines[body])) start = i;
      else if (STARTS.test(line) && line.length < 200 && body < lines.length && /[@:]\S/.test(lines.slice(i, i + size).join(' ')) && something(0, i)) return { fresh: lines.slice(0, i).join('\n').trimEnd(), quoted: lines.slice(i).join('\n').trim() };
      break;
    }
    if (start === -1) continue;
    let end = body;
    for (let k = body; k < lines.length; k++) if (quote(lines[k])) end = k + 1; else if (!blank(lines[k])) break;
    const quoted = lines.slice(start, end).join('\n').trim();
    const [before, behind] = [something(0, start), something(end, lines.length)];
    if (!before && !behind) return whole;
    if (!behind) return { fresh: lines.slice(0, start).join('\n').trimEnd(), quoted };
    const rest = lines.slice(end);
    // Answers between the lines: folding the quotes away would leave answers without questions.
    if (rest.some(quote)) return whole;
    if (!before) return { fresh: rest.join('\n').trim(), quoted };
    if (isFooter(rest.join('\n'))) return { fresh: `${lines.slice(0, start).join('\n').trimEnd()}\n\n${rest.join('\n').trim()}`, quoted };
    return whole;
  }
  return whole;
}
/**
 * Where "On ... wrote:" begins when it ends before `end`. Of several ways to read it the shortest is right: a sentence that stands right over it is the answer's own.
 * But a name and an address alone may be the end of a line that a program broke in two, so one that begins with "On" or a date comes first.
 */
function firstLine(lines: string[], from: number, end: number): number {
  let shortest = -1;
  for (let i = end - 1; i >= from; i--) {
    if (!isAttribution(lines.slice(i, end).join(' '))) continue;
    if (shortest === -1) shortest = i;
    if (STARTS.test(lines[i]!.trimStart()) && (i === end - 1 || !/[.!?]\s*$/.test(lines[i]!.slice(-20)))) return i;
  }
  return shortest === -1 ? from : shortest;
}
/** What a mailing list puts under every mail. */
const isFooter = (text: string): boolean => /^\s*(--\s*\n|_{5,}|-{5,})/.test(text) || /^\s*(you received this|to unsubscribe|unsubscribe|sent from my|get outlook for|von meinem .{1,30} gesendet|envoyé de mon|enviado (desde|do) m|inviato da)/i.test(text);

// ── HTML ────────────────────────────────────────────────────────
const HOLDERS = new Set(['gmail_quote', 'gmail_quote_container', 'gmail_extra', 'yahoo_quoted', 'protonmail_quote', 'zmail_extra', 'tutanota_quote', 'ms-outlook-mobile-reference-message', 'moz-forward-container', 'mail_quote', 'quoted_mail', 'hey-quote', 'x_gmail_quote']);
const HOLDER_IDS = /^(x_)*(mail-editor-reference-message-container|olk_src_body_section|yahoo_quoted_\d+|isforwardcontent|isreplycontent)$/i;
const CUT_IDS = /^(x_)*(divrplyfwdmsg|appendonsend|stopspelling|reply-intro|orighead)$/i;

/** The node with this number in this element. Nodes are never looked for by what they say: two pieces of text can be the same. */
type Place = { at: El; index: number };
/** `part`: these nodes and nothing else. `end`: from here on to the end. `stays`: a forwarded mail, or answers between the lines. */
type Found = { how: 'part'; at: El; from: number; to: number } | ({ how: 'end' } & Place) | 'stays' | null;

export function partHtml(root: El, subject = ''): Parted<El> {
  const whole = { fresh: root, quoted: null };
  const found = find(root);
  if (!found || found === 'stays') return whole;
  if (found.how === 'end') {
    if (isForward(subject) || !seen(root, found, 'before')) return whole;
    const quoted = cutFrom(root, found);
    withoutEmptyEnd(root);
    return { fresh: root, quoted };
  }
  const last = { at: found.at, index: found.to };
  const [before, behind] = [seen(root, { at: found.at, index: found.from }, 'before'), seen(root, last, 'behind')];
  if (!before && !behind) return whole;
  if (behind && before && !isFooter(wordsBehind(root, last))) return whole;
  if (behind && hasQuote(root, last)) return whole;
  const kids = found.at.kids.splice(found.from, found.to - found.from + 1);
  // What hides words, and what shows them, can stand around them. Then it goes along.
  const quoted = kids.some((kid) => needs(kid, found.at)) ? within(root, found.at.like(kids), found.at) : root.like(kids);
  if (!behind) withoutEmptyEnd(root);
  return { fresh: root, quoted };
}
const needs = (node: El | string, at: El): boolean => typeof node === 'string' ? at.quiet : node.gone || node.quiet || node.shows !== '' || node.kids.some((kid) => needs(kid, node));
/** The empty lines that stood between the words and the older mail say nothing any more. */
function withoutEmptyEnd(el: El): void {
  const blank = (kid: El | string): boolean => typeof kid === 'string' ? !kid.trim() : kid.tag === 'br' || (LINES.has(kid.tag) && kid.kids.every(blank));
  while (el.kids.length && blank(el.kids.at(-1)!)) el.kids.pop();
  const last = el.kids.at(-1);
  if (last && typeof last !== 'string' && LINES.has(last.tag)) withoutEmptyEnd(last);
}
const LINES = new Set(['div', 'p', 'span']);

function find(root: El): Found {
  // Looking at the lines after a "From:" costs time. Real older mail stands behind one of the first.
  let result: Found = null, tries = 40;
  const visit = (el: El): boolean => {
    for (let i = 0; i < el.kids.length; i++) {
      const kid = el.kids[i]!;
      if (typeof kid === 'string') {
        const text = el.quiet ? '' : kid.trim();
        if (!text) continue;
        if (says(ORIGINAL, text)) { result = { how: 'end', ...top(root, { at: el, index: i }) }; return true; }
        if (says(PASSED_ON, text)) { result = 'stays'; return true; }
        if (text.length < 60 && isFrom.test(headOf(`${text}${text.includes(':') ? '' : ':'}`)) && tries-- > 0 && isHeadBlock(linesFrom(root, { at: el, index: i }))) { result = { how: 'end', ...top(root, { at: el, index: i }) }; return true; }
        continue;
      }
      if (kid.gone) continue;
      const holder = kid.classes().some((name) => HOLDERS.has(name)) || HOLDER_IDS.test(kid.attr('id')) || /^messageReplySection$/i.test(kid.attr('name'));
      const cite = kid.tag === 'blockquote' && (/^cite$/i.test(kid.attr('type')) || kid.attrs.cite !== undefined);
      if (holder || cite || kid.tag === 'blockquote') {
        const start = words(kid, 600).trim();
        if (says(PASSED_ON, start.split('\n')[0] ?? '')) { result = 'stays'; return true; }
        if (holder && hasAnswers(kid)) { result = 'stays'; return true; }
        const intro = introBefore(el, i);
        if (holder || cite || intro || isAttribution(start.split('\n').slice(0, 2).join(' '))) {
          result = { how: 'part', at: el, from: i - intro, to: i };
          return true;
        }
      }
      if (CUT_IDS.test(kid.attr('id')) || kid.classes().includes('OutlookMessageHeader')) {
        result = { how: 'end', ...top(root, { at: el, index: i > 0 && isRule(el.kids[i - 1]) ? i - 1 : i }) };
        return true;
      }
      if (visit(kid)) return true;
    }
    return false;
  };
  visit(root);
  return result;
}
const isRule = (node: El | string | undefined): boolean => typeof node === 'object' && node.tag === 'hr';

/** Gmail puts answers between the lines into the holder of the quote. Folded away with it, nobody would see them. */
function hasAnswers(holder: El): boolean {
  let quote = holder.tag === 'blockquote', text = '';
  if (quote) return false;
  const visit = (el: El): void => {
    for (const kid of el.kids) {
      if (text.length >= 500) return;
      if (typeof kid === 'string') { if (quote && !el.quiet) text += kid; }
      else if (kid.tag === 'blockquote') quote = true;
      else if (!kid.gone) { if (quote && (kid.tag === 'br' || BLOCKS.has(kid.tag))) text += '\n'; visit(kid); }
    }
  };
  visit(holder);
  return SEEN.test(text) && !isFooter(text);
}

/** How many nodes before a quote are its line "On ... wrote:", which can be made of several pieces. */
function introBefore(el: El, index: number): number {
  let text = '', count = 0;
  for (let i = index - 1; i >= 0 && count < 12; i--) {
    const kid = el.kids[i]!;
    const own = typeof kid === 'string' ? el.quiet ? '' : kid : words(kid, 500);
    if (typeof kid !== 'string' && (kid.tag === 'br' || BLOCKS.has(kid.tag)) && text.trim()) break;
    count++; text = own + text;
    if (text.length > 450) return 0;
    if (typeof kid !== 'string' && BLOCKS.has(kid.tag) && text.trim()) break;
    if (isAttribution(text) && STARTS.test(text.trim())) break;
  }
  return isAttribution(text) ? count : 0;
}

/** Climbs as long as nothing stands before it in the same element, so that borders and empty lines go along. */
function top(root: El, { at, index }: Place): Place {
  const says = (kid: El | string) => typeof kid === 'string' ? !at.quiet && kid.trim() !== '' : !isRule(kid) && words(kid, 50).trim() !== '';
  while (at !== root && at.parent && !at.kids.slice(0, index).some(says)) { index = at.parent.kids.indexOf(at); at = at.parent; }
  for (let i = index - 1; i >= 0 && i >= index - 3 && !says(at.kids[i]!); i--) if (isRule(at.kids[i])) return { at, index: i };
  return { at, index };
}

/** Everything from this place on moves into a new tree. The elements around it are made again, so that a table stays a table. */
const cutFrom = (root: El, { at, index }: Place): El => within(root, at.like(at.kids.splice(index)), at, true);
/** `moved` was a part of `at`. It gets the elements that stand around `at`, up to the root, and `rest`: with all that stands behind it in them. */
function within(root: El, moved: El, at: El, rest = false): El {
  for (let here = at; here !== root && here.parent; here = here.parent) moved = here.parent.like([moved, ...(rest ? here.parent.kids.splice(here.parent.kids.indexOf(here) + 1) : [])]);
  return moved;
}

/** Shows `look` everything a person can see before or behind a place, in its order, until it says true. */
function through(root: El, place: Place, side: 'before' | 'behind', look: (node: El | string) => boolean): boolean {
  let on = side === 'before', over = false;
  const visit = (el: El): boolean => {
    for (const [i, kid] of el.kids.entries()) {
      if (el === place.at && i === place.index) { if (on) over = true; on = true; if (over) return false; continue; }
      if (typeof kid === 'string') { if (on && !el.quiet && look(kid)) return true; }
      else if (!kid.gone && ((on && look(kid)) || visit(kid))) return true;
      if (over) return false;
    }
    return false;
  };
  return visit(root);
}
const SEEN = /[^\s\u00a0\u200b-\u200f\ufeff]/;
/** Is there anything for a person before or behind this node? A picture counts too. */
const seen = (root: El, place: Place, side: 'before' | 'behind'): boolean => through(root, place, side, (node) => typeof node === 'string' ? SEEN.test(node) : node.tag === 'img' && !node.blind && Boolean(node.attrs.src) && !/^\s*[012]\s*$/.test((node.attrs.width ?? '9').slice(0, 20)));
function wordsBehind(root: El, place: Place): string {
  let out = '';
  through(root, place, 'behind', (node) => { if (typeof node === 'string') out += node; else if (node.tag === 'br' || BLOCKS.has(node.tag)) out += '\n'; return out.length >= 500; });
  return out;
}
const hasQuote = (root: El, place: Place): boolean => through(root, place, 'behind', (node) => typeof node !== 'string' && node.tag === 'blockquote');

/** The first words that a person sees in an element, or those from a place in it on, with line ends where a person sees them. */
function words(node: El, limit: number, from: Place | null = null): string {
  const out = new Front(limit);
  let on = !from;
  const visit = (el: El): void => {
    if (el.gone) return;
    const line = BLOCKS.has(el.tag);
    if (el.tag === 'br') { if (on) out.text += '\n'; return; }
    if (line) out.line();
    for (const [i, kid] of el.kids.entries()) { if (out.full) return; on ||= el === from!.at && i === from!.index; if (typeof kid !== 'string') visit(kid); else if (on && !el.quiet) out.add(kid); }
    if (line) out.line();
  };
  visit(node);
  return out.text.slice(0, limit);
}
/** The lines from this place on, across the borders of elements. */
const linesFrom = (root: El, place: Place): string[] => words(root, 6000, place).split('\n').filter((line) => line.trim());
