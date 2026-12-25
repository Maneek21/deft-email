/** The mail that is answered or passed on, as it will stand under this one. The server puts it there; here it can be looked at, and left out of an answer. */
import { useState } from 'react';
import { X } from 'lucide-react';
import type { Address, Attachment, DraftBody, Message, Thread } from '../../../shared/types.ts';
import { IconButton } from '../ui/bits.tsx';
import { MessageFrame } from '../ui/MessageFrame.tsx';

const who = (one: Address) => (one.name ? `${one.name} <${one.email}>` : one.email);
/** The same words as `quoteBlock` in server/content/build.ts. */
const stamp = (at: number) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(at);

export function Quoted({ mode, answers, thread, files, on, gone, onTurn }: { /** Nobody has it any more. */ gone: boolean; mode: DraftBody['mode']; answers: string; thread: Thread | null; files: Attachment[]; /** Whether it goes along. */ on: boolean; onTurn: (on: boolean) => void }) {
  const [open, setOpen] = useState(mode === 'forward'), one = thread?.messages.find((message) => message.id === answers), passedOn = mode === 'forward';
  if (gone) return <p className="quote-note">{passedOn ? 'The mail you pass on is not here any more. Only what you write goes out.' : 'The mail you answer is not here any more. This goes out as a new message.'}</p>;
  // Our own words about a mail are not its words: they never go along.
  if (one?.missing) return <p className="quote-note">{passedOn ? 'The text of this mail is not here, so it can not be passed on.' : 'The text of the mail you answer is not here, so your answer goes without it.'}</p>;
  if (!on && !passedOn) return <button type="button" className="add-signature" onClick={() => onTurn(true)}>Quote the mail you answer</button>;
  const leave = !passedOn && <IconButton icon={X} size={12} className="tiny" label="Leave the quoted mail out" onClick={() => onTurn(false)} />;
  if (!one) return <p className="quote-note">The mail you {passedOn ? 'pass on' : 'answer'} goes along below. {leave}</p>;
  const name = open ? 'Fold the quoted mail' : 'Show the quoted mail', whole = files.find((file) => file.id === one.original?.id);
  return <div className="quote-under">{passedOn && one.original && <p className="quote-note">This is a long mail. What does not fit here {whole ? `is in the file “${whole.name}”.` : 'is left out.'}</p>}<span className="quote-line"><button type="button" className="quoted-button" aria-expanded={open} aria-label={name} data-tip={name} onClick={() => setOpen(!open)}>···</button>{leave}</span>
    {open && <div className="quoted">{passedOn ? <Head one={one} subject={thread!.subject} /> : <p>On {stamp(one.at)}, {who(one.from)} wrote:</p>}<MessageFrame message={one} html={one.html + (one.quoted ?? '')} title="Quoted mail" /></div>}</div>;
}
const Head = ({ one, subject }: { one: Message; subject: string }) => <dl className="passed-on">{([['From', who(one.from)], ['Date', stamp(one.at)], ['Subject', subject], ['To', one.to.map(who).join(', ')], ['Cc', one.cc.map(who).join(', ')]] as const).filter(([, value]) => value).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
