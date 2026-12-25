/** The pictures of the commands. They come with the windows and the thread, not with the first list. */
import { Archive, BookPlus, CalendarPlus, CircleHelp, Clock, CornerUpLeft, Forward, Inbox, ListChecks, Lock, Mail, MailOpen, Moon, MoveRight, PanelRight, PenLine, RefreshCw, ReplyAll, Search, Send, Settings, ShieldAlert, Sparkles, SquareCheck, Star, Tag, Trash2, Undo2, type LucideIcon } from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  next: MoveRight, previous: MoveRight, open: MailOpen, back: MoveRight, 'message-next': MoveRight, 'message-previous': MoveRight, unfold: MoveRight, fold: MoveRight,
  select: ListChecks, extend: ListChecks, 'extend-up': ListChecks, all: ListChecks, none: ListChecks, 'all-unread': ListChecks, 'all-read': ListChecks, 'all-starred': ListChecks,
  archive: Archive, 'archive-next': Archive, 'archive-previous': Archive, snooze: Clock, star: Star, label: Tag, move: MoveRight, read: MailOpen, unread: Mail, spam: ShieldAlert,
  delete: Trash2, undo: Undo2, more: ListChecks, new: PenLine, reply: CornerUpLeft, replyall: ReplyAll, forward: Forward, send: Send, 'send-later': Clock, defty: Sparkles,
  task: SquareCheck, save: BookPlus, event: CalendarPlus, note: Lock, details: PanelRight, search: Search, palette: Search, check: RefreshCw, dark: Moon, settings: Settings,
  help: CircleHelp, 'go-inbox': Inbox, 'go-starred': Star, 'go-snoozed': Clock, 'go-drafts': PenLine, 'go-sent': Send, 'go-all': Mail, 'go-scheduled': Clock,
  'go-archive': Archive, 'go-spam': ShieldAlert, 'go-bin': Trash2,
};
/** Mailboxes and labels are not in the list. */
export const iconOf = (id: string): LucideIcon => ICONS[id] ?? (id.startsWith('label-') ? Tag : Mail);
