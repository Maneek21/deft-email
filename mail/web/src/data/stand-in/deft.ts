// What a made-up Deft knows about the people in the made-up mail.
import type { At } from './seeds.ts';

export type Work = { id: string; kind: 'task' | 'page' | 'file' | 'event'; title: string; client: string; status?: string; who?: string; due?: number; at: number };
export const work = (at: At): Work[] => [
  { id: 'BRW-31', kind: 'task', title: 'Homepage build', status: 'In progress', who: 'jonas', due: at(3, '17:00'), client: 'brightwell', at: at(-12, '09:00') },
  { id: 'BRW-34', kind: 'task', title: 'Plan the team photos', status: 'To do', who: 'oscar', due: at(6, '17:00'), client: 'brightwell', at: at(-11, '09:00') },
  { id: 'BRW-28', kind: 'task', title: 'Text for five treatment pages', status: 'In review', who: 'bea', due: at(4, '17:00'), client: 'brightwell', at: at(-14, '09:00') },
  { id: 'NGC-40', kind: 'task', title: 'Three directions for spring', status: 'In review', who: 'hanne', due: at(3, '17:00'), client: 'northgate', at: at(-15, '09:00') },
  { id: 'KES-12', kind: 'task', title: 'Print the annual report', status: 'In progress', who: 'hanne', due: at(2, '09:00'), client: 'kestrel', at: at(-20, '09:00') },
  { id: 'LMR-9', kind: 'task', title: 'Six labels, print files', status: 'In progress', who: 'priya', due: at(1, '09:00'), client: 'lumen', at: at(-9, '09:00') },
  { id: 'TID-7', kind: 'task', title: 'Drawings for Salt and Light', status: 'To do', who: 'hanne', due: at(10, '17:00'), client: 'tidewater', at: at(-7, '09:00') },
  { id: 'k-fixed', kind: 'page', title: 'What a fixed price covers', client: 'brightwell', who: 'ines', at: at(-120, '10:00') },
  { id: 'd1', kind: 'file', title: 'Brightwell brand sheet.pdf', client: 'brightwell', who: 'priya', at: at(-50, '12:00') },
  { id: 'd3', kind: 'file', title: 'Report, final text.docx', client: 'kestrel', who: 'bea', at: at(-10, '12:00') },
  { id: 'd4', kind: 'file', title: 'Gallery 2, floor plan.pdf', client: 'tidewater', who: 'hanne', at: at(-30, '12:00') },
];
export const talk = (at: At) => [
  { thread: 'home', who: 'priya', at: at(-1, '17:20'), text: 'Half a day is realistic. Please do not promise Thursday morning, Jonas is at Kestrel until lunch.' },
  { thread: 'po', who: 'tomas', at: at(0, '09:40'), text: 'On it. Gita is right, I forgot the number.' },
  { thread: 'lead', who: 'hanne', at: at(0, '08:40'), text: 'I know this firm. Nice people, slow to decide. Give them one price, not three.' },
  { thread: 'three', who: 'oscar', at: at(-1, '11:05'), text: 'Felix is at a trade fair until Wednesday. No answer does not mean no.' },
];
export const LABELS = [
  { id: 'clients', mailbox: 'ines', kind: 'label', name: 'Clients', color: '#1F6F5C' },
  { id: 'print', mailbox: 'ines', kind: 'label', name: 'Print', color: '#B8860B' },
  { id: 'family', mailbox: 'ines', kind: 'label', name: 'Family', color: null },
  { id: 'jobs', mailbox: 'hello', kind: 'label', name: 'Applications', color: '#5F4FD1' },
  { id: 'tax', mailbox: 'accounts', kind: 'folder', name: 'Tax', color: null },
  { id: 'contracts', mailbox: 'accounts', kind: 'folder', name: 'Contracts', color: null },
] as const;
