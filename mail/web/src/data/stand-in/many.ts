import type { At, Seed } from './seeds.ts';
import { PEOPLE } from './people.ts';

const FIRST = ['Ada', 'Ben', 'Cora', 'Dev', 'Elif', 'Finn', 'Greta', 'Hugo', 'Iris', 'Joel', 'Kaya', 'Luca', 'Mira', 'Nils', 'Olga', 'Pablo', 'Rosa', 'Sven', 'Tess', 'Umar', 'Vera', 'Will', 'Yara', 'Zoe'];
const LAST = ['Abel', 'Brook', 'Castell', 'Dunn', 'Engel', 'Frost', 'Gray', 'Holm', 'Ivers', 'Jansen', 'Koch', 'Lowe', 'Marsh', 'North', 'Orr', 'Pike', 'Quill', 'Reed', 'Strand', 'Thorne'];
const WHAT = ['Photos for the opening page', 'Question about the invoice', 'Notes from Tuesday', 'New opening hours', 'Second draft of the text', 'Colours for the sign', 'Dates for the workshop', 'Thank you for yesterday', 'Small change on page 4', 'Files for the printer', 'Your order has shipped', 'Agenda for the call'];
const SAYS = ['Thank you, this looks good to us.', 'Could we move this by a week?', 'The files are in the folder, tell me if one is missing.', 'I have marked two small things in the text.', 'We talked about it this morning and like the second one.', 'No rush, any time before the end of the month.'];

/** Older mail for a long list: the same every time, 40 a day. */
export const many = (at: At, count: number): Seed[] => Array.from({ length: count }, (_, i) => {
  const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`, email = `${name.toLowerCase().replace(' ', '.')}@post.example`;
  if (!PEOPLE.has(email)) PEOPLE.set(email, { id: email, name, email });
  return {
    id: `m${i}`, subject: WHAT[(i * 3) % WHAT.length]!, box: i % 4 === 0 ? 'hello' : i % 9 === 0 ? 'accounts' : 'ines', unread: i % 23 === 0,
    m: [[email, at(-2 - Math.floor(i / 40), `${19 - Math.floor((i % 40) / 4)}:${String(59 - (i % 4) * 14).padStart(2, '0')}`), `Hi Ines,\n\n${SAYS[(i * 5) % SAYS.length]}\n\n${name.split(' ')[0]}`]],
  };
});
