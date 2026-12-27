/** What stands in the list only now and then: a draft, a mail on its way, and what is done with rows that were chosen. */
import { useMemo } from 'react';
import { Archive, Clock, Inbox, Mail, MoveRight, Star, Tag, Trash2, UserRoundPlus, X } from 'lucide-react';
import type { Outgoing } from '../../../shared/types.ts';
import type { Writing } from '../data/drafts.ts';
import { archive, archiveWord, moveTo, targets, toggleStar, visible } from '../lib/actions.ts';
import { MOD } from '../lib/commands.ts';
import { toggleUnread } from '../lib/deeds.ts';
import { queries } from '../lib/lists.ts';
import { STATE } from '../lib/sending.ts';
import { mail, maySort, set, useApp, useMail, type State } from '../lib/store.ts';
import { gist, nameOf } from '../lib/text.ts';
import { when, whenFull } from '../lib/time.ts';
import { givable } from '../team/give.ts';
import { openOut } from '../write/away.ts';
import { openDraft } from '../write/index.tsx';
import { IconButton, usePhone } from './bits.tsx';
import './drag.ts';

export function DraftRow({ draft, top, height, current }: { draft: Writing; top: number; height: number; current: boolean }) {
  const { to = [], cc = [], subject, html = '' } = draft.body, waits = useMail((m) => { const sent = m.sending(draft.id); return sent && (m.inDoubt(sent) ? 'May have gone out' : 'Waits to go out'); }), two = useMail((m) => m.drafts.twins(draft.id).length > 0), asks = draft.draft?.askedToSend, text = useMemo(() => new DOMParser().parseFromString(html.replace(/<\/(p|div|li)>|<br\s*\/?>/gi, ' $&'), 'text/html').body.textContent ?? '', [html]);
  return (
    <div role="listitem" className="row" data-row={draft.id} data-current={current} style={{ transform: `translateY(${top}px)`, height }}>
      <div className="row-slide"><button type="button" data-main className="row-main" onClick={() => openDraft(draft.id)}>
        <span className="row-1"><span className="row-names">{to.length + cc.length ? `To ${[...to, ...cc].map(nameOf).join(', ')}` : 'To no one yet'}</span><time dateTime={new Date(draft.at).toISOString()}>{when(draft.at)}</time></span>
        <span className="row-2"><span className="row-subject">{subject || '(no subject)'}<span className="row-snippet"> {asks ? `${asks.by} asks: ${asks.note}` : gist(text)}</span></span>{waits ? <span className="row-box">{waits}</span> : two ? <span className="row-draft">Two versions</span> : draft.mayHaveGone ? <span className="row-draft">May have gone</span> : asks ? <span className="row-draft">To send</span> : draft.unsaved ? <span className="row-box">Only on this device</span> : draft.draft?.writtenBy && !draft.draft.edited ? <span className="row-box">{draft.draft.writtenBy}</span> : null}</span>
      </button></div>
    </div>
  );
}
export function OutRow({ out, top, height, current }: { out: Outgoing; top: number; height: number; current: boolean }) {
  const say = STATE[out.state];
  return (
    <div role="listitem" className="row" data-row={out.id} data-current={current} style={{ transform: `translateY(${top}px)`, height }}>
      <div className="row-slide"><button type="button" data-main className="row-main" onClick={() => openOut(out)}>
        <span className="row-1"><span className="row-names">To {out.to.map(nameOf).join(', ')}</span><time dateTime={new Date(out.goesAt).toISOString()}>{out.state === 'scheduled' ? whenFull(out.goesAt) : when(out.goesAt)}</time></span>
        <span className="row-2"><span className="row-subject">{out.subject || '(no subject)'}<span className={`row-snippet${say.wrong ? ' tone-blocked' : ''}`}> {out.text ?? say.row}</span></span>{out.kind !== 'mail' && <span className="row-box">{out.kind === 'unsubscribe' ? 'Leaves a list' : 'Answer to an invitation'}</span>}</span>
      </button></div>
    </div>
  );
}

/** Over the boxes of the rows, for the mouse: all that is here with one press, and none with the next. A line in it means some. */
export function HeadBox() {
  const { selected } = useApp((s) => s), rev = useMail((m) => m.rev), ids = visible(), all = ids.length > 0 && ids.every((id) => selected.has(id));
  void rev;
  if (!ids.length) return null;
  return <label className="row-check head-check" data-on={selected.size > 0 || undefined} data-tip={all ? 'Choose none' : 'Choose all'} data-keys={all ? 'Esc' : `${MOD} A`}><input type="checkbox" aria-label="Choose all" checked={all} ref={(box) => { if (box) box.indeterminate = !all && selected.size > 0; }} onChange={() => set({ selected: new Set(all ? [] : ids), anchor: null })} /></label>;
}
/** Everything that is here is chosen, and there is more of it that is not. So many are in the place, or null when nobody knows how many a search would find. */
function outOf(s: State): number | null | undefined {
  if (!s.selected.size || !visible().every((id) => s.selected.has(id))) return undefined;
  if (s.search !== null) return s.found?.more ? null : undefined;
  const count = queries(s).reduce((sum, q) => sum + Math.max(mail.book.total(q).count, mail.book.rows(q).length), 0);
  return count > s.selected.size ? count : undefined;
}
export function ChosenBar() {
  const selected = useApp((s) => s.selected), n = selected.size, rev = useMail((m) => m.book.rev), word = useMemo(() => archiveWord(), [selected, rev]), of = useApp(outOf), menu = (kind: 'snooze' | 'move' | 'label') => () => set({ overlay: { kind, ids: targets() } }), phone = usePhone(), may = targets().some((id) => maySort(id)), gives = givable(targets()).length > 0;
  return <div className="list-top chosen-bar"><h1 className="sr-only">Mail</h1>{phone && <IconButton icon={X} label="Stop choosing" keys="Esc" onClick={() => set({ selected: new Set() })} />}<p className="grow" role="status"><strong>{n.toLocaleString('en-US')}</strong>{of && ` of ${of.toLocaleString('en-US')}`}<span className={phone && gives ? 'sr-only' : 'long-word'}> chosen</span>{of === null && ', and there is more'}</p>
    {!may ? <span className="quiet small-text">You can only read this mail.</span> : <><IconButton icon={word === 'Archive' ? Archive : Inbox} label={word} keys="E" onClick={() => archive()} /><IconButton icon={Clock} label="Snooze" keys="B" onClick={menu('snooze')} /><IconButton icon={Mail} label="Mark read or unread" onClick={() => toggleUnread()} />{!phone && <IconButton icon={Star} label="Star" keys="S" onClick={() => toggleStar()} />}<IconButton icon={Tag} label="Label" keys="L" onClick={menu('label')} /><IconButton icon={MoveRight} label="Move to" keys="V" onClick={menu('move')} />{gives && <IconButton icon={UserRoundPlus} label="Give to" keys="H" onClick={() => set({ overlay: { kind: 'give', ids: givable(targets()) } })} />}<IconButton icon={Trash2} label="Delete" keys="#" onClick={() => moveTo(targets(), 'bin')} /></>}</div>;
}
