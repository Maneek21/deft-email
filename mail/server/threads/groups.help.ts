/** Turns a made-up thread of groups.cases.ts into mail as it would come from outside. For tests only. */
import { mime, type FakeMail } from '../providers/fake/index.ts';
import { me, who, type Case, type Name } from './groups.cases.ts';

const DAY = 86_400_000, stamp = (at: number) => new Date(at).toISOString().replace(/[-:]|\.\d+/g, '');
const person = (name: Name) => (name === 'me' ? me : who[name]);

/** `at`: when the first mail came. The rest follow a day apart. */
export function mailsOf([, subject, mails]: Case, id: string, at: number): (FakeMail & { raw: Uint8Array; place: NonNullable<FakeMail['place']> })[] {
  // A thread that begins with "Re:" had an earlier mail, which is not here any more.
  const ids: string[] = subject.startsWith('Re: ') ? [`${id}-before@made-up.example`] : [], others = mails.map(([from]) => from).find((one) => one !== 'me') ?? 'bea';
  return mails.map(([from, text, more = {}], i) => {
    const messageId = `${id}-${i}@made-up.example`, time = at + i * DAY, to = (more.to ?? [from === 'me' ? others : 'me']).map(person), cc = more.cc?.map(person);
    const mail = { from: person(from), to, ...(cc ? { cc } : {}), at: time, text, messageId, answers: [...ids], headers: more.headers, subject: more.subject ?? (i ? `Re: ${subject.replace(/^Re: /, '')}` : subject) };
    let raw = mime(mail);
    if (more.invite) {
      const { title, method = 'REQUEST', days, from: host } = more.invite, start = time + days * DAY, organiser = person(host), guest = host === 'me' ? person(from) : me;
      const calendar = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//made-up//EN', `METHOD:${method}`, 'BEGIN:VEVENT', `UID:${id}@made-up.example`, `DTSTAMP:${stamp(time)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(start + DAY / 24)}`, `SUMMARY:${title}`, `ORGANIZER;CN=${organiser.name}:mailto:${organiser.email}`,
        `ATTENDEE;PARTSTAT=${method === 'REPLY' ? 'ACCEPTED' : 'NEEDS-ACTION'}:mailto:${guest.email}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
      const all = Buffer.from(raw).toString('latin1'), cut = all.indexOf('Content-Type:');
      raw = new Uint8Array(Buffer.from(`${all.slice(0, cut)}Content-Type: multipart/mixed; boundary="more"\r\n\r\n--more\r\n${all.slice(cut)}--more\r\nContent-Type: text/calendar; method=${method}; charset=utf-8\r\n\r\n${calendar}\r\n--more--\r\n`, 'latin1'));
    }
    ids.push(messageId);
    return { raw, at: time, place: from === 'me' ? 'sent' : more.place ?? 'inbox', unread: from !== 'me' };
  });
}
