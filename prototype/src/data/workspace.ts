import type { Event, FileItem, Knowledge, Note, Task } from '../lib/types';
import { at } from '../lib/time';

export const TASKS: Task[] = [
  { key: 'BRW-31', title: 'Homepage build', status: 'in_progress', who: 'jonas', due: at(3, '17:00'), client: 'brightwell', at: at(-12, '09:00') },
  { key: 'BRW-34', title: 'Plan the team photos on December 15', status: 'todo', who: 'oscar', due: at(6, '17:00'), client: 'brightwell', at: at(-11, '09:00') },
  { key: 'BRW-28', title: 'Text for five treatment pages', status: 'in_review', who: 'bea', due: at(4, '17:00'), client: 'brightwell', at: at(-14, '09:00') },
  { key: 'NGC-40', title: 'Three directions for spring', status: 'in_review', who: 'hanne', due: at(3, '17:00'), client: 'northgate', at: at(-15, '09:00') },
  { key: 'KES-12', title: 'Print the annual report', status: 'in_progress', who: 'hanne', due: at(2, '09:00'), client: 'kestrel', at: at(-20, '09:00') },
  { key: 'LMR-9', title: 'Six labels, print files', status: 'in_progress', who: 'priya', due: at(1, '09:00'), client: 'lumen', at: at(-9, '09:00') },
  { key: 'TID-7', title: 'Drawings for Salt and Light', status: 'todo', who: 'hanne', due: at(10, '17:00'), client: 'tidewater', at: at(-7, '09:00') },
  { key: 'TID-5', title: 'Poster for the tram stops', status: 'in_progress', who: 'priya', due: at(9, '17:00'), client: 'tidewater', at: at(-8, '09:00') },
];
export const NOTES: Note[] = [
  { id: 'n1', thread: 'home', who: 'priya', at: at(-1, '17:20'), text: 'Half a day is realistic. Please do not promise Thursday morning, Jonas is at Kestrel until lunch.' },
  { id: 'n2', thread: 'po', who: 'tomas', at: at(0, '09:40'), text: 'On it. Gita is right, I forgot the number.' },
  { id: 'n3', thread: 'lead', who: 'hanne', at: at(0, '08:40'), text: 'I know this firm. Nice people, slow to decide. Give them one price, not three.' },
  { id: 'n4', thread: 'three', who: 'oscar', at: at(-1, '11:05'), text: 'Felix is at a trade fair until Wednesday. No answer does not mean no.' },
];
export const KNOWLEDGE: Knowledge[] = [
  { id: 'k-fixed', title: 'What a fixed price covers', text: 'Two rounds of changes, plus small fixes up to one day. More than that is a new offer.', who: 'ines', at: at(-120, '10:00') },
  { id: 'k-price', title: 'Price guide for new websites', text: 'Small firm, up to 15 pages: from €18,000. Ten to twelve weeks. Moving old articles is included up to 200.', who: 'ines', at: at(-60, '10:00') },
  { id: 'k-shoot', title: 'Checklist for a photo day', text: 'Signed forms, a quiet room, coffee, one person who knows everyone\'s name.', who: 'oscar', at: at(-200, '10:00') },
];
export const FILES: FileItem[] = [
  { id: 'd1', name: 'Brightwell brand sheet.pdf', kind: 'pdf', size: 820 * 1024, client: 'brightwell', who: 'priya', at: at(-50, '12:00'), preview: 'notes' },
  { id: 'd2', name: 'Spring plan 2027.xlsx', kind: 'sheet', size: 64 * 1024, client: 'northgate', who: 'hanne', at: at(-16, '12:00'), preview: 'sheet' },
  { id: 'd3', name: 'Report, final text.docx', kind: 'doc', size: 140 * 1024, client: 'kestrel', who: 'bea', at: at(-10, '12:00'), preview: 'treatment' },
  { id: 'd4', name: 'Gallery 2, floor plan.pdf', kind: 'pdf', size: 1900 * 1024, client: 'tidewater', who: 'hanne', at: at(-30, '12:00'), preview: 'notes' },
  { id: 'd5', name: 'Label set, overview.png', kind: 'image', size: 2100 * 1024, client: 'lumen', who: 'priya', at: at(-3, '12:00'), preview: 'label' },
];
export const EVENTS: Event[] = [
  { id: 'e1', title: 'Studio stand-up', start: at(0, '11:00'), end: at(0, '11:15') },
  { id: 'e2', title: 'Kestrel, page check with Hanne', start: at(0, '15:00'), end: at(0, '15:30') },
  { id: 'e3', title: 'Money hour with Tomás', start: at(1, '10:00'), end: at(1, '11:00') },
  { id: 'e4', title: 'Studio stand-up', start: at(2, '11:00'), end: at(2, '11:15') },
  { id: 'e5', title: 'Train to Eastquay', start: at(3, '08:04'), end: at(3, '09:20') },
  { id: 'e6', title: 'Brightwell photo day', start: at(7, '09:00'), end: at(7, '16:00') },
];
