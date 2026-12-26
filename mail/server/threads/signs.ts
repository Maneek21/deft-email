/**
 * What a mail says about itself, for the three groups and for the people a person writes with: a machine or a list wrote it, it asks something, it names a date.
 * Plain rules on the words that were written new. No rule knows a sender or a subject. When a rule changes, `FORM` goes up and the mail is looked at again.
 * Anybody can write a mail, and these rules run while the server waits. So no pattern may have two ways to read the same words, and none may walk over many lines from each of them.
 */
import type { Address, Invite } from '../../shared/types.ts';

export const FORM = 1;
export type Signs = {
  form: number; /** False when only the headers were here. */ whole: boolean;
  /** `question` ends with a question mark, `request` asks in other words. */
  asks: 'question' | 'request' | null;
  /** The day it names as the last one. Noon in UTC, so that it is the same day nearly everywhere. */
  due: number | null;
  /** It speaks to the person by name. */ called: boolean;
  /** "Never mind": what was asked before is over. */ over: boolean;
  /** An address like support@: a machine or a person. */ role: boolean;
  invite: { method: Invite['method']; start: number; end: number; organiser: string } | null;
};
export type Said = { robot: boolean; sender: string; signs: Signs };
/** What is known of a mail when it is read. */
export type Spoken = { from: Address; at: number; mine: boolean; text: string; list: boolean; automatic: boolean; invite: Invite | null; whole: boolean };

const low = (email: string) => email.trim().toLowerCase();
/** Words as a whole, in any alphabet. */
const words = (...parts: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})(?![\\p{L}\\p{N}])`, 'iu');

// ── Who writes ──────────────────────────────────────────────────
const MACHINE = /(?:^|[._+-])(?:no-?reply|do-?not-?reply|nao-?responda|noresponder|mailer-daemon|postmaster|bounces?|notifications?|notify|alerts?|newsletters?|news|updates?|marketing|automated|auto|robot|system|root|daemon|cron|monitoring)(?:$|[._+-])/i;
const ROLE = /^(?:info|office|support|service|services|help|helpdesk|sales|orders?|billing|invoices?|accounts?|shop|store|contact|team|hello|admin|customer[._-]?(?:service|care)|kundenservice|bestellung(?:en)?|rechnung(?:en)?|buchhaltung|booking|reservations?)$/i;
const LEAVE = /(?:(?:click|tap|klicken).{0,30}|\bto |\bcan |\bmay )unsubscribe|\bunsubscribe (?:here|at any time|from (?:this|these|our))|^[^\w\n\r\u2028\u2029]*unsubscribe[^\w\n\r\u2028\u2029]*$|newsletter abbestellen|\bhier abmelden|vom newsletter abmelden|se désabonner|vous désinscrire|darse de baja|cancelar (?:la |a )?(?:suscripción|inscrição)|annulla(?:re)? l'iscrizione|disiscriv|avregistrera dig|\bafmelden voor/im;

// ── What is asked ───────────────────────────────────────────────
const POLITE = /how are (?:you|things)|how(?:'s| is) (?:it|everything|life)|hope (?:you|all|this)|wie geht(?:'s|s| es)|alles gut|comment (?:vas-tu|allez-vous|ça va)|^ça va|qué tal|cómo est[áa]s?|come (?:stai|sta|va)|tudo bem|como (?:vai|está)|hur mår|hur är läget|hoe gaat het/i;
const STOCK = /^(?:(?:do |did |have |got |any |a |more |further |still |you |noch |des |una? )*(?:questions?|fragen|preguntas?|domande|perguntas?|frågor)|(?:do you )?need (?:any |some )?help|not you|was (?:this|that|it) (?:not )?you|(?:did(?:n't)? you |did )(?:not )?(?:you )?(?:ask|request|want|make|do)(?: for)? (?:it|this|that|one)|forgot (?:your )?password|brauchen sie hilfe|besoin d'aide)\s*\?/i;
const YES_OR_NO = /^(?:yes|yep|no|nope|ja|nein|oui|non|sí|si|sim|não|nej)\s*(?:[,.!;:–-]|$)/iu;
const REQUEST = words(
  'please (?!find |note |see |be (?:aware|advised|there)|do(?: not|n\'t) (?:hesitate|reply|answer)|accept |ignore )\\p{L}+', 'let (?:me|us) know(?! if you have (?:any )?questions)', '(?:tell|call|text) (?:me|us)', '(?:could|can|would) you',
  '(?:i|we) (?:still |only |also |just |really |then )*need', 'waiting for (?:your|an answer)', 'waits? for (?:it|you|your)', 'still (?:missing|waiting|open)', '(?:need|await) your \\p{L}+', 'look(?:ing)? forward to your \\p{L}+', '(?:i|we) would like (?:a|an|the|my|our|to have|one|two|three|\\d+)',
  '(?:thankful|grateful) (?:for|if)', '(?:glad|happy) (?:to have your|if you)', 'curious (?:what|how|if)', 'what you think', 'hear(?:ing)? from you', 'would like to (?:know|ask you)', 'wants to know',
  '(?:has not|have not|hasn\'t|haven\'t|not|nothing|nobody)[^.!?\\n]{0,60} yet', 'noch (?:nicht|nichts|keine?n?)[^.!?\\n]{0,40} (?:bekommen|erhalten|angekommen|da)', '(?:pas|rien) encore (?:reçu|eu)', 'todavía no',
  'bitte (?!finden|beachten)\\p{L}+', '(?:gib|geben sie|sag|sagen sie)[^.!?\\n]{0,20} bescheid', '(?:sag|sagen sie|schick|schicken sie) (?:mir|uns|es|sie)', '(?:ich brauche|wir brauchen|wir benötigen)', 'fehlt(?: noch| uns)?', '(?:kannst du|könntest du|können sie|könnten sie)', 'wart(?:e|en) auf',
  'merci de (?:me|nous|bien|ne|\\p{L}+er)', '(?:pourriez-vous|pouvez-vous|peux-tu|pourrais-tu)', 'veuillez', '(?:dis|dites)-(?:moi|nous)', '(?:j\'ai|nous avons) besoin', 'il (?:me|nous) faut',
  'por favor', '(?:dime|dinos|dígame|díganos|avísame|avísenos|avise)', '(?:necesito|necesitamos)', '(?:puedes|podrías|podría usted)', '(?:preciso|precisamos)', '(?:poderia|consegue)',
  '(?:per favore|per cortesia)', '(?:fammi|facci|mi faccia) sapere', '(?:potresti|potrebbe)', '(?:ho|abbiamo) bisogno',
  '(?:kan|skulle) (?:du|ni)', 'hör av dig', '(?:jag|vi) behöver', '(?:kun je|kunt u|zou je)', 'laat (?:me|ons|het) weten',
);
/** An order at the start of a clause: "sign it and send it back". */
const ORDER = /(?:^|[,.;:!–-]\s+|\band\s+|\bthen\s+|\bor\s+)(?:send|sign|call|write|give|check|confirm|answer|reply|choose|correct|bring|forward)\s+(?:me|us|it|them|this|that|both|back)\b/i;
const OVER = words('never mind', 'nevermind', 'forget (?:it|about it)', '(?:i )?found it', 'no longer needed', 'hat sich erledigt', 'schon erledigt', 'laisse tomber', 'olv[ií]dalo', 'non importa', 'deixa pra lá', 'glöm det', 'laat maar');

/** The words without addresses, without the name under them, and without a mail that was only passed on. */
export function spoken(text: string): string {
  const plain = text.slice(0, 40_000).replace(/\u2019/g, "'").replace(/\r/g, ''), cut = plain.search(/^-- ?$|^[^\S\n\u2028\u2029]*-{2,}[^\S\n\u2028\u2029]*(?:forwarded message|original message|weitergeleitete nachricht|ursprüngliche nachricht|message transféré|mensaje reenviado)|^begin forwarded message:|^_{20,}$/im);
  return (cut < 0 ? plain : plain.slice(0, cut)).replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, ' ').slice(0, 20_000);
}
const sentences = (text: string): string[] => text.split(/(?<=[.!?？؟…。][)"'”»]{0,5})\s+|\n+/).map((one) => one.trim()).filter(Boolean);
const isQuestion = (sentence: string) => /[?？؟][)"'”»\s]*$/.test(sentence) && /[\p{L}\p{N}]/u.test(sentence);

function asks(all: string[], role: boolean): Signs['asks'] {
  let request = false;
  for (const [i, sentence] of all.entries()) {
    if (isQuestion(sentence)) {
      if (STOCK.test(sentence) || POLITE.test(sentence)) continue;
      // "You asked: is it recycled? Yes." answers and does not ask.
      if (YES_OR_NO.test(all[i + 1] ?? '')) continue;
      return 'question';
    }
    if (POLITE.test(sentence) && sentence.length < 60) continue;
    if (role ? /\bplease (?!find|note|see|be |do|accept|ignore)|(?<!\p{L})bitte (?!finden|beachten)|veuillez|por favor|per favore/iu.test(sentence) : REQUEST.test(sentence) || ORDER.test(sentence)) request = true;
  }
  return request ? 'request' : null;
}

// ── The last day ────────────────────────────────────────────────
const DAY = 86_400_000;
const names = (list: string[]) => new Map(list.flatMap((all, i) => all.split(' ').map((one): [string, number] => [one, i])));
const WEEKDAYS = names(['sunday sonntag dimanche domingo domenica söndag zondag', 'monday montag lundi lunes lunedì segunda-feira segunda måndag maandag', 'tuesday dienstag mardi martes martedì terça-feira terça tisdag dinsdag', 'wednesday mittwoch mercredi miércoles mercoledì quarta-feira quarta onsdag woensdag',
  'thursday donnerstag jeudi jueves giovedì quinta-feira quinta torsdag donderdag', 'friday freitag vendredi viernes venerdì sexta-feira sexta fredag vrijdag', 'saturday samstag sonnabend samedi sábado sabato lördag zaterdag']);
const MONTHS = names(['january jan januar janvier enero gennaio janeiro januari', 'february feb februar février febrero febbraio fevereiro februari', 'march mar märz mars marzo março maart', 'april apr avril abril aprile', 'may mai mayo maggio maio maj mei', 'june jun juni juin junio giugno junho',
  'july jul juli juillet julio luglio julho', 'august aug août agosto augusti augustus', 'september sep sept septembre septiembre settembre setembro', 'october oct oktober okt octobre octubre ottobre outubro', 'november nov novembre noviembre novembro', 'december dec dezember dez décembre diciembre dicembre dezembro']);
const SOON: [RegExp, number][] = [[words('today', 'tonight', 'heute', 'aujourd\'hui', 'ce soir', 'hoy', 'oggi', 'hoje', 'idag', 'i dag', 'vandaag'), 0], [words('tomorrow', 'morgen', 'demain', 'mañana', 'domani', 'amanhã', 'imorgon', 'i morgon'), 1]];
const either = (map: Map<string, number>) => [...map.keys()].sort((a, b) => b.length - a.length).join('|');
const NAMED = new RegExp(`(?<![\\p{L}\\p{N}])(?:(\\d{4})-(\\d{2})-(\\d{2})|(\\d{1,2})(?:st|nd|rd|th|\\.|º)?\\s+(?:of\\s+|de\\s+)?(${either(MONTHS)})\\.?(?:\\s+(?:de\\s+)?(\\d{4}))?|(${either(MONTHS)})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?|(\\d{1,2})\\.(\\d{1,2})\\.(\\d{4})?|the\\s+(\\d{1,2})(?:st|nd|rd|th)|(${either(WEEKDAYS)}))(?![\\p{L}\\p{N}])`, 'iu');
const LAST = words('by', 'before', 'until', 'till', 'no later than', 'deadline(?: is)?', 'due(?: on)?', 'bis(?: zum| spätestens)?', 'spätestens', 'fällig(?: am)?', 'avant', 'd\'ici', 'jusqu\'(?:au|à)', 'antes del?', 'hasta(?: el)?', 'entro', 'prima di', 'até', 'senast', 'innan', 'uiterlijk', 'tot');
const LATEST = words('at the latest', 'spätestens', 'au plus tard', 'a más tardar', 'al più tardi', 'no máximo', 'senast');
/** "Closed until", "away until": nobody has to do anything by then. */
const AWAY = words('away', 'closed', 'out of (?:the )?office', 'on holiday', 'on leave', 'back', 'open', 'free', 'geschlossen', 'im urlaub', 'nicht im büro', 'fermé', 'absente?', 'cerrad[oa]', 'ausente', 'chius[oi]', 'assente', 'fechad[oa]', 'stängt', 'gesloten', 'between', 'from');

/** The day a sentence names, or null. A day without a year is the next one that comes. */
export function dayIn(text: string, at: number): number | null {
  const now = new Date(at), noon = (year: number, month: number, day: number) => { const found = new Date(Date.UTC(year, month, day, 12)); return found.getUTCMonth() === ((month % 12) + 12) % 12 ? found.getTime() : null; };
  const today = noon(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())!;
  for (const [word, days] of SOON) if (word.test(text)) return today + days * DAY;
  const found = NAMED.exec(text);
  if (!found) return null;
  const [, y1, m1, d1, d2, n2, y2, n3, d3, y3, d4, m4, y4, d5, weekday] = found;
  const next = (year: string | undefined, month: number, day: number) => {
    if (year) return noon(Number(year), month, day);
    const near = noon(now.getUTCFullYear(), month, day);
    return near !== null && near < today - DAY ? noon(now.getUTCFullYear() + 1, month, day) : near;
  };
  if (y1) return next(y1, Number(m1) - 1, Number(d1));
  if (n2) return next(y2, MONTHS.get(n2.toLowerCase())!, Number(d2));
  if (n3) return next(y3, MONTHS.get(n3.toLowerCase())!, Number(d3));
  if (d4) return next(y4, Number(m4) - 1, Number(d4));
  if (d5) { const day = Number(d5), month = now.getUTCMonth(); return noon(now.getUTCFullYear(), day >= now.getUTCDate() ? month : month + 1, day); }
  return today + (((WEEKDAYS.get(weekday!.toLowerCase())! - now.getUTCDay() + 7) % 7) || 7) * DAY;
}
function dueIn(all: string[], at: number): number | null {
  for (const sentence of all) {
    if (AWAY.test(sentence)) continue;
    const word = LAST.exec(sentence), after = word && sentence.slice(word.index + word[0].length, word.index + word[0].length + 40), day = after ? dayIn(after, at) : null;
    if (day !== null) return day;
    if (LATEST.test(sentence)) { const named = dayIn(sentence, at); if (named !== null) return named; }
  }
  return null;
}

/** `called`: the first names of the person. */
export function signsOf(mail: Spoken, called: string[]): Said {
  const sender = low(mail.from.email), local = sender.slice(0, Math.max(0, sender.lastIndexOf('@'))), role = !mail.mine && ROLE.test(local);
  const robot = !mail.mine && (mail.list || mail.automatic || !sender || MACHINE.test(local) || LEAVE.test(mail.text));
  const text = spoken(mail.text), all = sentences(text), first = called.filter((one) => one.length > 1).map((one) => one.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return {
    robot, sender, signs: {
      form: FORM, whole: mail.whole, asks: asks(all, role), due: dueIn(all, mail.at), over: OVER.test(text), role,
      called: first.length > 0 && new RegExp(`(?:^[^\\S\\n\\u2028\\u2029]*|[.!?,;]\\s*|(?:hi|hello|hey|dear|hallo|liebe[r]?|bonjour|hola|and|und|et|y)\\s+)(?:${first.join('|')})\\s*(?:[,:!?.–-]|$)`, 'imu').test(text),
      invite: mail.invite && { method: mail.invite.method, start: mail.invite.start, end: mail.invite.end, organiser: low(mail.invite.organiser.email) },
    },
  };
}
