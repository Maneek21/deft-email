/** A list with nothing in it: what it is for, in a sentence. */
import { Folder, Tag, type LucideIcon } from 'lucide-react';
import { useApp, useMail, type Place } from '../lib/store.ts';
import { iconFor } from './Places.tsx';

/** What is said where a place is empty, and what brings mail there when that is not plain from its name. */
const NONE: Record<Place, [title: string, text: string]> = {
  inbox: ['Your inbox is empty', 'New mail shows up here by itself.'],
  mine: ['Nobody has given you anything', 'A thread that you take or answer stands here too.'],
  nobody: ['Somebody has each of them', 'New mail that nobody has yet shows up here.'],
  starred: ['Nothing in Starred', 'Star a thread to find it here.'],
  snoozed: ['Nothing in Snoozed', 'A thread you snooze waits here until its time.'],
  waiting: ['You are not waiting for an answer', 'Choose “Remind me if nobody answers” when you write, and the thread waits here until then.'],
  drafts: ['No drafts', 'What you write is kept here until you send it.'],
  scheduled: ['Nothing in Scheduled', 'Mail you send later waits here.'],
  sent: ['Nothing sent yet', ''],
  archive: ['Nothing in Archive', 'A thread you archive is kept here.'],
  all: ['No mail yet', ''],
  spam: ['No spam', ''],
  bin: ['The bin is empty', ''],
};
export function Empty({ title, text, icon: Icon }: { title: string; text: string; icon: LucideIcon }) {
  return <div className="empty"><span className="empty-icon"><Icon size={20} strokeWidth={1.5} aria-hidden="true" /></span><div><h2>{title}</h2>{text && <p>{text}</p>}</div></div>;
}
/** In the place, the mailbox or the label where one looks. */
export function Nothing() {
  const where = useApp((s) => s.where), label = useApp((s) => s.label), box = useApp((s) => s.box), mark = useMail((m) => (label ? m.book.labels.get(label) : undefined)), name = useMail((m) => (box ? m.mailbox(box)?.name : null)), folder = mark?.kind === 'folder';
  if (label) return <Empty icon={folder ? Folder : Tag} title={`Nothing in ${mark?.name ?? 'Label'}`} text={folder ? 'Mail you move here shows up here.' : 'Mail with this label shows up here.'} />;
  return <Empty icon={iconFor(where)} title={where === 'inbox' && name ? `Nothing in ${name}` : NONE[where][0]} text={NONE[where][1]} />;
}
