/** What stands where the editor was when there is nothing to write: a mail that waits here, one that waits at the server, or two versions of a draft. */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { Clock, X } from 'lucide-react';
import type { Address, Outgoing } from '../../../shared/types.ts';
import type { Writing as Draft } from '../data/versions.ts';
import type { Waiting } from '../data/waiting.ts';
import { mail, set, toast, useMail, whenBack } from '../lib/store.ts';
import { nameOf } from '../lib/text.ts';
import { whenFull, whenIn } from '../lib/time.ts';
import { IconButton, usePhone } from '../ui/bits.tsx';
import { Sending } from '../ui/Sending.tsx';
import { withAddress } from './address.ts';
import { forEditor } from './clean.ts';
import { stopSending } from './going.ts';
import { closeWriting } from './away.ts';
import { openDraft } from './index.tsx';

const names = (people: Address[] = [], say = nameOf) => people.map(say).join(', ');
/** With their addresses when an assistant wrote it, as in the editor. */
const toWhom = ({ body: { to = [], cc = [], bcc = [] }, draft, author }: Draft) => names([...to, ...cc, ...bcc], draft?.writtenBy ?? author ? withAddress : nameOf) || 'No one yet';

/** The words of a draft to read, not to write. */
function Words({ one }: { one: Draft }) {
  const box = useRef<HTMLDivElement>(null), { html = '' } = one.body;
  useEffect(() => {
    const page = document.createElement('template');
    page.innerHTML = forEditor(html);
    box.current!.replaceChildren(document.importNode(page.content, true));
    box.current!.querySelectorAll<HTMLImageElement>('img[data-file]').forEach((img) => void mail.draftPicture(one.id, img.dataset.file!).then((url) => { if (url) img.src = url; }));
    box.current!.querySelectorAll('a').forEach((link) => { link.target = '_blank'; link.rel = 'noopener noreferrer'; });
  }, [html, one.id]);
  return <div ref={box} className="prose" />;
}
/** The window around it: for a new message all of the reader, for an answer a card at the foot of its thread. */
function Pane({ title, fresh, children }: { title: string; fresh: boolean; children: React.ReactNode }) {
  const phone = usePhone(), top = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { if (phone || fresh) top.current?.focus(); }, [phone, fresh]);
  return <section className={`composer underway${fresh ? ' fresh' : ''}`} aria-label={title} onKeyDown={(event) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); event.stopPropagation(); closeWriting(); } }}>
    <div className="composer-top"><IconButton icon={X} size={phone ? 20 : 16} label="Close" keys={phone ? undefined : 'Esc'} onClick={closeWriting} /><h2 ref={top} tabIndex={-1}>{title}</h2></div>{children}</section>;
}

/** Pressed without a line, or while a file goes up. It has its own key already, so it goes once, whatever happens. */
export function Waits({ one, waits }: { one: Draft; waits: Waiting }) {
  const up = useMail((m) => m.line.up), back = useMail(whenBack), deft = useMail((m) => m.deftAway), files = useMail((m) => m.uploads.of(one.id).length), goAt = waits.what.is === 'send' ? waits.what.goAt : null, left = waits.left, doubt = useMail((m) => { const now = m.sending(one.id); return Boolean(now && m.inDoubt(now)); });
  return <Pane title="Waits to go out" fresh={!one.body.thread}><div className="underway-body">
    <p className="delivery" role="status"><Clock size={13} aria-hidden="true" />{doubt ? 'Nobody knows yet whether this has gone out. Email asks again until there is an answer, and it never goes twice.' : left ? 'It is on its way to Email.' : files && up ? 'It goes out when its files are uploaded.' : `${goAt ? `It is planned for ${whenIn(goAt)}. ` : ''}${!up ? `It goes out ${back}.` : deft ? 'It goes out when Deft can be reached again.' : 'It goes out in a moment.'}`}</p>
    <dl className="who"><dt>To</dt><dd>{toWhom(one)}</dd><dt>Subject</dt><dd>{one.body.subject || '(no subject)'}</dd></dl>
    <Words one={one} /></div>
    <div className="composer-foot"><span className="grow" />{!left && <button type="button" className="btn secondary" onClick={() => stopSending(one.id)}>Stop and edit</button>}</div></Pane>;
}

/** The same in one line, at the foot of its thread. */
export function WaitsLine({ id }: { id: string }) {
  const up = useMail((m) => m.line.up), back = useMail(whenBack), deft = useMail((m) => m.deftAway), left = useMail((m) => Boolean(m.sending(id)?.left)), doubt = useMail((m) => { const now = m.sending(id); return Boolean(now && m.inDoubt(now)); }), files = useMail((m) => m.uploads.of(id).length);
  return <div className="colleague waits-line" role="status"><Clock size={15} strokeWidth={1.5} aria-hidden="true" /><p className="grow"><strong>{doubt ? 'Nobody knows yet whether your reply has gone out.' : 'Your reply waits to go out.'}</strong> {doubt ? 'Email asks again until there is an answer.' : left ? 'It goes in a moment.' : files && up ? 'Its files are still uploading.' : !up ? `It goes ${back}.` : deft ? 'It goes when Deft can be reached again.' : 'It goes in a moment.'}</p>
    <button type="button" className="btn ghost small" onClick={() => openDraft(id)}>Look</button>{!left && <button type="button" className="btn secondary small" onClick={() => stopSending(id)}>Stop and edit</button>}</div>;
}

const KIND = { mail: 'On its way', 'invite-answer': 'Your answer to an invitation', unsubscribe: 'A mail to leave a list' };
/** A mail of ours that has no thread yet: a new one, an answer to an invitation, or one to a list. */
export function OnItsWay({ out }: { out: Outgoing }) {
  return <Pane title={out.state === 'scheduled' ? 'Goes out later' : KIND[out.kind]} fresh><div className="underway-body">
    <dl className="who"><dt>To</dt><dd>{names(out.to)}</dd><dt>Subject</dt><dd>{out.subject || '(no subject)'}</dd></dl>
    {out.words && <p className="underway-words">{out.words}</p>}
    <Sending out={out} />{out.state === 'accepted' && <p className="delivery" role="status">This has been sent.</p>}</div></Pane>;
}

/** Somebody saved the same draft in two places. Both are here, and the person says which one goes on. */
export function Choose({ id }: { id: string }) {
  const rev = useMail((m) => m.drafts.list().map((one) => `${one.id}${one.at}`).join()), first = mail.drafts.all.get(id);
  void rev;
  if (!first) return null;
  const all = [first, ...mail.drafts.twins(id)].sort((a, b) => b.at - a.at), take = (one: Draft) => {
    const backs = all.filter((x) => x !== one).map((x) => mail.drafts.drop(x.id, 8000));
    set({ writing: null }); openDraft(one.id);
    toast('The other version is deleted.', { ms: 8000, undo: () => { backs.forEach((back) => back()); set({ writing: null }); openDraft(one.id); } });
  };
  const files = (one: Draft) => [...one.body.files ?? [], ...mail.uploads.of(one.id)].map((x) => x.name).join(', ');
  const differs = (what: 'subject' | 'files' | 'from') => new Set(all.map((one) => (what === 'files' ? files(one) : one.body[what] ?? ''))).size > 1, people = new Set(all.map(toWhom)).size > 1;
  return <Pane title={`${all.length === 2 ? 'Two' : all.length} versions of this draft`} fresh={!first.body.thread}><div className="underway-body"><p>It was changed in more than one place. Keep the one that is right.</p>
    <ul className="versions">{all.map((one, i) => <li key={one.id}><p className="version-head"><strong>{i === 0 ? 'The newest' : 'Before it'}</strong> <span className="quiet">{whenFull(one.at)}</span></p>
      {(people || differs('from') || differs('subject') || differs('files')) && <dl className="who">{differs('from') && <><dt>From</dt><dd>{one.body.from}</dd></>}{people && <><dt>To</dt><dd>{toWhom(one)}</dd></>}{differs('subject') && <><dt>Subject</dt><dd>{one.body.subject || '(no subject)'}</dd></>}{differs('files') && <><dt>Files</dt><dd>{files(one) || 'None'}</dd></>}</dl>}
      <div className="version-text" tabIndex={0} role="region" aria-label={`Text of version ${i + 1}`}><Words one={one} /></div>
      <button type="button" className="btn secondary small" onClick={() => take(one)}>Keep this one<span className="sr-only">, version {i + 1}</span></button></li>)}</ul></div></Pane>;
}
