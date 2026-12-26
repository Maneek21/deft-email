import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, onTestFinished, test } from 'vitest';
import { buildMail, messageIdFor, plainDraft } from './build.ts';
import { inviteAnswer, readInvite, ruleInWords } from './invite.ts';
import { mailInvite, readMail } from './read.ts';
import { momentIn, zoneName } from './zones.ts';

const mail = (name: string) => readFileSync(join(import.meta.dirname, 'test/mails', `${name}.eml`));
const event = (lines: string, method = 'REQUEST') => `BEGIN:VCALENDAR\r\nMETHOD:${method}\r\nBEGIN:VEVENT\r\nUID:u\r\n${lines}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
const start = (line: string, zone?: string) => readInvite(event(line), { zone })?.start;

describe('times', () => {
  test('in named places, in summer and winter', () => {
    expect(start('DTSTART;TZID=Europe/Berlin:20270115T090000')).toBe(Date.UTC(2027, 0, 15, 8));
    expect(start('DTSTART;TZID=Europe/Berlin:20270715T090000')).toBe(Date.UTC(2027, 6, 15, 7));
    expect(start('DTSTART;TZID=India Standard Time:20270715T090000')).toBe(Date.UTC(2027, 6, 15, 3, 30));
    expect(start('DTSTART;TZID="/example.org/America/New_York":20270715T090000')).toBe(Date.UTC(2027, 6, 15, 13));
    expect(start('DTSTART:20270715T090000Z')).toBe(Date.UTC(2027, 6, 15, 9));
    expect(start('DTSTART:20270715T090000', 'Asia/Kolkata')).toBe(Date.UTC(2027, 6, 15, 3, 30));
    expect(start('DTSTART;TZID=Nowhere:20270715T090000')).toBe(Date.UTC(2027, 6, 15, 9));
  });
  test('when the clocks change', () => {
    const at = (month: number, day: number, hour: number) => momentIn({ year: 2027, month, day, hour, minute: 30, second: 0 }, 'Europe/Berlin');
    // 02:30 does not exist on 28 March, and comes twice on 31 October.
    expect([at(3, 28, 1), at(3, 28, 2), at(3, 28, 3)]).toEqual([Date.UTC(2027, 2, 28, 0, 30), Date.UTC(2027, 2, 28, 1, 30), Date.UTC(2027, 2, 28, 1, 30)]);
    expect([at(10, 31, 1), at(10, 31, 2), at(10, 31, 3)]).toEqual([Date.UTC(2027, 9, 30, 23, 30), Date.UTC(2027, 9, 31, 0, 30), Date.UTC(2027, 9, 31, 2, 30)]);
  });
  test('every name of Windows is known', () => {
    for (const name of ['Eastern Standard Time', 'W. Europe Standard Time', 'Tokyo Standard Time', 'Greenland Standard Time', 'FLE Standard Time', 'Myanmar Standard Time']) expect([name, zoneName(name)]).toEqual([name, expect.stringContaining('/')]);
    expect(zoneName('Customized Time Zone')).toBeNull();
  });
  test('without an end', () => {
    expect(readInvite(event('DTSTART;VALUE=DATE:20270715'))).toMatchObject({ allDay: true, end: Date.UTC(2027, 6, 16) });
    expect(readInvite(event('DTSTART:20270715T090000Z\r\nDURATION:P1DT2H'))).toMatchObject({ end: Date.UTC(2027, 6, 16, 11) });
    expect(readInvite(event('DTSTART:20270715T090000Z'))).toMatchObject({ end: Date.UTC(2027, 6, 15, 9) });
  });
});

describe('a time without a zone', () => {
  const zone = (id: string, to: string) => `BEGIN:VTIMEZONE\r\nTZID:${id}\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:${to}\r\nTZOFFSETTO:${to}\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n`;
  const at = (before: string, line: string, own?: string) => readInvite(event(line).replace('BEGIN:VEVENT', `${before}BEGIN:VEVENT`), { zone: own })?.start, nine = 'DTSTART:20270715T090000', utc = (hour: number, minute = 0) => Date.UTC(2027, 6, 15, hour, minute);
  test('takes the zone the file itself names', () => {
    expect(at('X-WR-TIMEZONE:Asia/Kolkata\r\n', nine, 'Europe/Berlin')).toBe(utc(3, 30));
    expect(at(zone('Europe/Berlin', '+0100'), nine, 'Asia/Kolkata')).toBe(utc(7));
    // Its only one, also when nobody knows its name.
    expect(at(zone('Our office', '+0300'), nine, 'Asia/Kolkata')).toBe(utc(6));
    expect(at(`X-WR-TIMEZONE:Our office\r\n${zone('Other', '+0100')}${zone('Our office', '+0300')}`, nine)).toBe(utc(6));
    // Of two nobody can say which, so it is the zone of the person.
    expect(at(zone('A', '+0100') + zone('B', '+0300'), nine, 'Asia/Kolkata')).toBe(utc(3, 30));
  });
  test('is read in the zone of this computer when the file names none either', () => {
    const before = process.env.TZ;
    onTestFinished(() => { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; });
    process.env.TZ = 'Asia/Kolkata';
    expect(at('', nine)).toBe(utc(3, 30));
    expect(at('', nine, 'Europe/Berlin')).toBe(utc(7));
    expect(mailInvite(Buffer.from(`Content-Type: text/calendar; method=REQUEST\r\n\r\n${event(nine)}`))?.start).toBe(utc(3, 30));
    // Everything else says more than this computer.
    expect([at('', 'DTSTART:20270715T090000Z'), at('', 'DTSTART;TZID=Europe/Berlin:20270715T090000'), at('X-WR-TIMEZONE:Europe/Berlin\r\n', nine), at(zone('Our office', '+0300'), nine)]).toEqual([utc(9), utc(7), utc(7), utc(6)]);
    // A file that names one nobody knows, or two, is read as ever. A whole day is that day, and the last day is said as it is written.
    expect([at('X-WR-TIMEZONE:Nowhere\r\n', nine), at(zone('A', '+0100') + zone('B', '+0300'), nine), at('', 'DTSTART;TZID=Nowhere:20270715T090000'), at('', 'DTSTART;VALUE=DATE:20270715')]).toEqual([utc(9), utc(9), utc(9), utc(0)]);
    expect(readInvite(event(`${nine}\r\nRRULE:FREQ=DAILY;UNTIL=20271220T000000`))?.repeats).toBe('Every day, until 20 December 2027');
  });
  test('an unknown zone is the only one of the file, never the first of several', () => {
    expect(at(zone('Our office', '+0300'), 'DTSTART;TZID=Elsewhere:20270715T090000')).toBe(utc(6));
    expect(at(zone('A', '+0100') + zone('B', '+0300'), 'DTSTART;TZID=B:20270715T090000')).toBe(utc(6));
    expect(at(zone('A', '+0100') + zone('B', '+0300'), 'DTSTART;TZID=Elsewhere:20270715T090000')).toBe(utc(9));
  });
});

test('repeats in words', () => {
  expect(ruleInWords('FREQ=DAILY')).toBe('Every day');
  expect(ruleInWords('FREQ=DAILY;INTERVAL=3;COUNT=5')).toBe('Every 3 days, 5 times');
  expect(ruleInWords('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR')).toBe('Every weekday, Monday to Friday');
  expect(ruleInWords('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20271220T080000Z')).toBe('Every 2 weeks on Monday and Wednesday, until 20 December 2027');
  expect(ruleInWords('FREQ=MONTHLY;BYMONTHDAY=15')).toBe('Every month on day 15');
  expect(ruleInWords('FREQ=MONTHLY;BYMONTHDAY=-1')).toBe('Every month on the last day');
  expect(ruleInWords('FREQ=MONTHLY;BYDAY=2TU')).toBe('Every month on the second Tuesday');
  expect(ruleInWords('FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1')).toBe('Every month on the last weekday');
  expect(ruleInWords('FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=3')).toBe('Every year on 3 March');
  expect(ruleInWords('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH')).toBe('Every year on the fourth Thursday of November');
  expect(ruleInWords('nonsense')).toBe('Repeats');
  expect(mailInvite(mail('invite-outlook-weekly'))?.repeats).toBe('Every 2 weeks on Monday and Wednesday, until 20 December 2027');
});

test.each([['yes', 'ACCEPTED', 'Accepted'], ['maybe', 'TENTATIVE', 'Maybe'], ['no', 'DECLINED', 'Declined']] as const)('the answer %s goes to the organiser and is read back', async (answer, state, word) => {
  const me = { name: 'Sam "S" Roe', email: 'sam@b.example' }, now = Date.UTC(2026, 11, 4);
  for (const name of ['invite-request', 'invite-own-zone', 'invite-whole-day']) {
    const invite = mailInvite(mail(name), { mine: [me.email] })!, reply = inviteAnswer(invite, answer, me, now)!;
    expect(reply.to).toEqual({ name: 'Pat Doe', email: 'pat@a.example' });
    expect(reply.subject).toBe(`${word}: ${invite.title}`);
    expect(reply.calendar).toContain(`PARTSTAT=${state}`);
    expect(Math.max(...reply.calendar.split('\r\n').map((line) => Buffer.byteLength(line)))).toBeLessThanOrEqual(75);
    const built = await buildMail({ draft: plainDraft(reply.to, reply.subject, reply.text), from: me, messageId: messageIdFor('op', me.email), operation: 'op', draftId: 'd', date: now, calendar: reply.calendar });
    expect(built.wire.toString()).toMatch(/Content-Type: text\/calendar; charset=utf-8; method=REPLY/i);
    expect(readMail(built.wire).invite).toMatchObject({ method: 'reply', answer, uid: invite.uid, title: invite.title, start: invite.start, end: invite.end, allDay: invite.allDay });
  }
});

test('there is no answer to what was no question', () => {
  for (const name of ['invite-cancel', 'invite-reply', 'invite-published']) expect(inviteAnswer(mailInvite(mail(name))!, 'yes', { name: '', email: 'sam@b.example' }, 0)).toBeNull();
});

test('a calendar that would never end is done at once', () => {
  const zone = 'BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VTIMEZONE\r\nTZID:X\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nRRULE:FREQ=SECONDLY\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\nBEGIN:VEVENT\r\nUID:u\r\nDTSTART;TZID=X:20270715T090000\r\nEND:VEVENT\r\nEND:VCALENDAR';
  const from = Date.now();
  expect(readInvite(zone)?.start).toBe(Date.UTC(2027, 6, 15, 7));
  expect(readInvite(zone.replace('SECONDLY', 'YEARLY').replace('19700101', '00010101'))?.start).toBe(Date.UTC(2027, 6, 15, 7));
  // Every day of every month since the year 1, and a hundred rules at once.
  expect(readInvite(zone.replace('SECONDLY', 'YEARLY;BYDAY=MO,TU,WE,TH,FR,SA,SU;BYMONTH=1,2,3,4,5,6,7,8,9,10,11,12').replace('19700101', '00010101'))?.start).toBe(Date.UTC(2027, 6, 15, 7));
  expect(readInvite(zone.replace('RRULE:FREQ=SECONDLY\r\n', 'RRULE:FREQ=YEARLY;BYMONTH=1;BYDAY=SU\r\n'.repeat(180)).replace('19700101', '16010101'))?.start).toBe(Date.UTC(2027, 6, 15, 7));
  expect(Date.now() - from).toBeLessThan(500);
});
