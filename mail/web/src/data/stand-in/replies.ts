/** Saved replies: two of Ines, and one that everybody finds who sends from the shared mailbox. */
import type { Reply } from '../../../../shared/types.ts';

export const REPLIES: Reply[] = [
  { id: 'reply-thanks', name: 'Thank you', html: '<div>Hi {first name},</div><div><br></div><div>thank you, that is <b>exactly</b> what we needed. I will come back to you this week.</div>', mailbox: null, mayChange: true, version: 1 },
  { id: 'reply-meet', name: 'A time to meet', html: '<div>Shall we talk it over? These suit me:</div><ul><li>Tuesday, 10 in the morning</li><li>Thursday, 3 in the afternoon</li></ul><div>Or choose one yourself in <a href="https://saltmarsh.example/calendar">my calendar</a>.</div>', mailbox: null, mayChange: true, version: 1 },
  { id: 'reply-hours', name: 'Opening hours', html: '<div>The studio is open from Monday to Friday, 9 to 5.</div>', mailbox: 'hello', mayChange: true, version: 1 },
];
