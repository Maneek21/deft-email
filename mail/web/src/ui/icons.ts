/** The pictures of the commands, and their keys as they are drawn. They come with the windows and the thread, not with the first list. */
import { Archive, Bell, BellOff, BookPlus, BookmarkPlus, CalendarClock, CalendarPlus, CircleHelp, Clock, Command, CornerUpLeft, Forward, Link, ListChecks, ListFilter, Lock, LogOut, Mail, MailOpen, MessageSquareText, Moon, MoveRight, PanelRight, PenLine, RefreshCw, ReplyAll, Search, Send, Settings, ShieldAlert, Sparkles, SquareCheck, Star, Tag, Trash2, Undo2, UserRoundCheck, UserRoundPlus, type LucideIcon } from 'lucide-react';
import { MOD } from '../lib/commands.ts';
import { iconFor } from './Places.tsx';

const ICONS: Record<string, LucideIcon> = {
  next: MoveRight, previous: MoveRight, open: MailOpen, back: MoveRight, 'message-next': MoveRight, 'message-previous': MoveRight, unfold: MoveRight, fold: MoveRight,
  select: ListChecks, extend: ListChecks, 'extend-up': ListChecks, all: ListChecks, none: ListChecks, 'all-unread': ListChecks, 'all-read': ListChecks, 'all-starred': ListChecks,
  archive: Archive, 'archive-next': Archive, 'archive-previous': Archive, snooze: Clock, remind: Bell, mute: BellOff, star: Star, label: Tag, move: MoveRight, give: UserRoundPlus, take: UserRoundCheck, read: MailOpen, unread: Mail, spam: ShieldAlert,
  rule: ListFilter, away: CalendarClock, delete: Trash2, undo: Undo2, more: ListChecks, new: PenLine, reply: CornerUpLeft, replyall: ReplyAll, forward: Forward, send: Send, 'send-later': Clock, defty: Sparkles,
  task: SquareCheck, save: BookPlus, event: CalendarPlus, note: Lock, details: PanelRight, search: Search, palette: Command, check: RefreshCw, dark: Moon, settings: Settings,
  help: CircleHelp, 'write-link': Link, 'write-once': Archive, 'write-remind': Bell, 'save-reply': BookmarkPlus, labels: Tag, signature: Settings, 'sign-out': LogOut,
};
/** A place has the picture that it has in the menu. Mailboxes and labels are not in the list. */
export const iconOf = (id: string): LucideIcon => ICONS[id] ?? (id.startsWith('go-') ? iconFor(id.slice(3) as 'inbox') : undefined) ?? (id.startsWith('set-') ? Settings : id.startsWith('label-') ? Tag : id.startsWith('reply-') ? MessageSquareText : Mail);

const NAMES: Record<string, string> = { mod: MOD, shift: 'Shift', ArrowDown: '↓', ArrowUp: '↑', Escape: 'Esc' };
/** "shift+u" and "g i" as the caps to draw. */
export const caps = (key: string) => key.split(/[+ ](?=.)/).map((one) => NAMES[one] ?? (one.length === 1 ? one.toUpperCase() : one));
