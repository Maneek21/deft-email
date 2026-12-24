export type Person = { id: string; name: string; email: string; org?: string; role?: string; team?: boolean };
export type Kind = 'pdf' | 'image' | 'doc' | 'sheet' | 'zip';
export type Attachment = { id: string; name: string; size: number; kind: Kind; preview?: string };
export type Invite = { title: string; start: number; end: number; place: string; organiser: string; answer?: 'yes' | 'maybe' | 'no' };
/** What a message of ours is doing. Nothing here means it is mail that has arrived or gone. */
export type Delivery =
  | { state: 'sending'; until: number }
  | { state: 'queued' }
  | { state: 'scheduled'; at: number }
  | { state: 'failed'; why: string; fix: string };
export type Message = {
  id: string; from: string; to: string[]; cc?: string[]; at: number; html: string;
  quoted?: string; files?: Attachment[]; invite?: Invite; page?: string; delivery?: Delivery; byDefty?: boolean;
};
export type Group = 'needs' | 'waiting' | 'rest';
export type Place = 'inbox' | 'snoozed' | 'archive' | 'spam' | 'bin' | 'sent';
export type Mailbox = { id: string; name: string; email: string; shared: boolean };
export type DeftyRead = { label: string; kind: 'messages' | 'task' | 'record' | 'knowledge' | 'file' | 'note'; ref?: string };
export type Finding = { text: string; msg: number };
export type DeftyKnows = { draft?: string; short?: string; warm?: string; read?: DeftyRead[]; open?: Finding[]; agreed?: Finding[] };
export type Thread = {
  id: string; subject: string; box: string; group: Group; place: Place; unread: boolean; msgs: Message[];
  /** Why it is in its group, in a few words. */
  why?: string; due?: number; client?: string; snoozedUntil?: number;
  /** A colleague is writing a reply in this shared mailbox. */
  replying?: { who: string; since: number; text: string };
  ask?: { title: string; who?: string };
  keep?: { title: string; text: string };
  defty?: DeftyKnows;
};
export type TaskStatus = 'todo' | 'in_progress' | 'in_review' | 'done';
export type Task = { key: string; title: string; status: TaskStatus; who: string; due?: number; client?: string; thread?: string; at: number };
export type Note = { id: string; thread: string; who: string; at: number; text: string };
export type Knowledge = { id: string; title: string; text: string; client?: string; who: string; at: number; thread?: string };
export type FileItem = { id: string; name: string; kind: Kind; size: number; client?: string; who: string; at: number; thread?: string; preview?: string };
export type Event = { id: string; title: string; start: number; end: number; thread?: string };
export type Client = {
  id: string; name: string; since?: string; lead?: string; project?: string; prefix?: string; money?: string; bills?: string; contacts: string[]; about: string;
};
export type Draft = {
  id: string; thread?: string; mode: 'reply' | 'all' | 'forward' | 'new'; box: string; to: string[]; cc: string[]; bcc: string[]; subject: string;
  html: string; files: Attachment[]; signature: boolean; savedAt: number; startedAt: number;
  /** Set when Defty wrote the first version. `edited` turns true with the person's first change. */
  defty?: { read: DeftyRead[]; edited: boolean };
};
