/** The mail that is answered or passed on, as it will stand under this one. The server puts it there; here it can be looked at. */
import { useState } from 'react';
import type { Address, DraftBody, Message, Thread } from '../../../shared/types.ts';
import { MessageFrame } from '../ui/MessageFrame.tsx';

const who = (one: Address) => (one.name ? `${one.name} <${one.email}>` : one.email);
/** The same words as `quoteBlock` in server/content/build.ts. */
const stamp = (at: number) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }).format(at);

export function Quoted({ mode, answers, thread }: { mode: DraftBody['mode']; answers: string; thread: Thread | null }) {
  const [open, setOpen] = useState(mode === 'forward'), one = thread?.messages.find((message) => message.id === answers);
  if (!one) return <p className="quote-note">The mail you {mode === 'forward' ? 'pass on' : 'answer'} goes along below.</p>;
  const name = open ? 'Fold the quoted mail' : 'Show the quoted mail';
  return <div className="quote-under"><button type="button" className="quoted-button" aria-expanded={open} aria-label={name} data-tip={name} onClick={() => setOpen(!open)}>···</button>
    {open && <div className="quoted">{mode === 'forward' ? <Head one={one} subject={thread!.subject} /> : <p>On {stamp(one.at)}, {who(one.from)} wrote:</p>}<MessageFrame message={one} html={one.html + (one.quoted ?? '')} title="Quoted mail" /></div>}</div>;
}
const Head = ({ one, subject }: { one: Message; subject: string }) => <dl className="passed-on">{([['From', who(one.from)], ['Date', stamp(one.at)], ['Subject', subject], ['To', one.to.map(who).join(', ')], ['Cc', one.cc.map(who).join(', ')]] as const).filter(([, value]) => value).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;
