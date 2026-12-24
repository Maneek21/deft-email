import type { Thread } from '../lib/types';
import { at } from '../lib/time';
import { addPerson, PEOPLE } from './people';

const FIRST = ['Ada', 'Ben', 'Cora', 'Dev', 'Elif', 'Finn', 'Greta', 'Hugo', 'Iris', 'Joel', 'Kaya', 'Luca', 'Mira', 'Nils', 'Olga', 'Pablo', 'Rosa', 'Sven', 'Tess', 'Umar', 'Vera', 'Will', 'Yara', 'Zoe'];
const LAST = ['Abel', 'Brook', 'Castell', 'Dunn', 'Engel', 'Frost', 'Gray', 'Holm', 'Ivers', 'Jansen', 'Koch', 'Lowe', 'Marsh', 'North', 'Orr', 'Pike', 'Quill', 'Reed', 'Strand', 'Thorne'];
const WHAT = ['Photos for the opening page', 'Question about the invoice', 'Notes from Tuesday', 'New opening hours', 'Second draft of the text', 'Colours for the sign', 'Dates for the workshop', 'Thank you for yesterday', 'Small change on page 4', 'Files for the printer', 'Your order has shipped', 'Agenda for the call'];
const SAYS = ['Thank you, this looks good to us.', 'Could we move this by a week?', 'The files are in the folder, tell me if one is missing.', 'I have marked two small things in the text.', 'We talked about it this morning and like the second one.', 'No rush, any time before the end of the month.'];

/** Older mail for the speed test: the same every time, spread over the last three years. */
export function manyThreads(count: number): Thread[] {
  const out: Thread[] = [];
  for (let i = 0; i < count; i++) {
    const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`;
    const id = addPerson(`${name.toLowerCase().replace(' ', '.')}@post.example`);
    PEOPLE.set(id, { id, name, email: id, org: '' });
    const says = SAYS[(i * 5) % SAYS.length];
    const when = at(-17 - Math.floor(i / 5), `${8 + (i % 10)}:${String((i * 13) % 60).padStart(2, '0')}`);
    out.push({
      id: `m${i}`, subject: WHAT[(i * 3) % WHAT.length], box: i % 4 === 0 ? 'hello' : i % 9 === 0 ? 'accounts' : 'ines', group: 'rest', place: 'inbox', unread: i % 23 === 0,
      msgs: [{ id: `m${i}-1`, from: id, to: ['ines'], at: when, html: `<p>Hi Ines,</p><p>${says}</p><p>${name.split(' ')[0]}</p>` }],
    });
  }
  return out;
}
