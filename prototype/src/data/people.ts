import type { Client, Mailbox, Person } from '../lib/types';

// Everyone and every company here is made up. All addresses end in .example, which can never receive mail.
const team = (id: string, name: string, role: string): Person => ({ id, name, role, email: `${id}@saltmarsh.example`, org: 'Saltmarsh Studio', team: true });
const p = (id: string, name: string, email: string, org: string, role?: string): Person => ({ id, name, email, org, role });

export const ME = 'ines';
const list: Person[] = [
  team('ines', 'Ines Marlow', 'Owner'),
  team('tomas', 'Tomás Rey', 'Accounts and operations'),
  team('priya', 'Priya Nair', 'Design lead'),
  team('jonas', 'Jonas Weld', 'Developer'),
  team('hanne', 'Hanne Vik', 'Strategy'),
  team('oscar', 'Oscar Lind', 'Producer'),
  team('bea', 'Bea Sutton', 'Copy'),
  p('amara', 'Amara Oduya', 'amara@brightwell.example', 'Brightwell Dental', 'Marketing manager'),
  p('fisk', 'Dr. Leon Fisk', 'leon.fisk@brightwell.example', 'Brightwell Dental', 'Practice owner'),
  p('felix', 'Felix Brandt', 'felix@northgatecycles.example', 'Northgate Cycles', 'Head of online'),
  p('gita', 'Gita Rao', 'finance@northgatecycles.example', 'Northgate Cycles', 'Finance'),
  p('colette', 'Colette Duval', 'colette@lumenandrye.example', 'Lumen & Rye', 'Founder'),
  p('marcus', 'Marcus Hale', 'marcus.hale@kestrelhousing.example', 'Kestrel Housing', 'Communications'),
  p('ruth', 'Ruth Adeyemi', 'ruth.adeyemi@kestrelhousing.example', 'Kestrel Housing', 'Chief executive'),
  p('sofia', 'Sofia Lindgren', 's.lindgren@tidewatermuseum.example', 'Tidewater Museum', 'Exhibitions'),
  p('archive', 'Tidewater Image Archive', 'images@tidewatermuseum.example', 'Tidewater Museum'),
  p('henrik', 'Henrik Stone', 'henrik@palisadelegal.example', 'Palisade Legal', 'Partner'),
  p('wren', 'Wren Calloway', 'wren@maplerownursery.example', 'Maple Row Nursery', 'Director'),
  p('ravi', 'Ravi Anand', 'ravi@anandillustration.example', 'Ravi Anand Illustration', 'Illustrator'),
  p('petra', 'Petra Voss', 'petra@pressworks.example', 'Pressworks', 'Print estimator'),
  p('lena', 'Lena Quist', 'lena@quistphoto.example', 'Quist Photography', 'Photographer'),
  p('idris', 'Idris Bello', 'idris.bello@mailbox.example', '', 'Applicant'),
  p('noor', 'Noor Haddad', 'noor.haddad@mailbox.example', '', 'Applicant'),
  p('dana', 'Dana Whitlock', 'dana@fennelstreet.example', 'Fennel Street Kitchen', 'Owner'),
  p('viktor', 'Viktor Asp', 'viktor@asplandscape.example', 'Asp Landscape'),
  p('gutter', 'The Gutter', 'hello@thegutter.example', 'The Gutter'),
  p('numbers', 'Plain Numbers', 'letters@plainnumbers.example', 'Plain Numbers'),
  p('typehaus', 'Typehaus', 'post@typehaus.example', 'Typehaus'),
  p('northlight', 'Northlight Festival', 'programme@northlightfestival.example', 'Northlight Festival'),
  p('cloudbarn', 'Cloudbarn', 'billing@cloudbarn.example', 'Cloudbarn Hosting'),
  p('cloudstatus', 'Cloudbarn Status', 'status@cloudbarn.example', 'Cloudbarn Hosting'),
  p('rail', 'Coastline Rail', 'tickets@coastlinerail.example', 'Coastline Rail'),
  p('morrow', 'Morrow Coffee', 'orders@morrowcoffee.example', 'Morrow Coffee'),
  p('mutual', 'Harbour Mutual', 'renewals@harbourmutual.example', 'Harbour Mutual'),
  p('ledger', 'Ledgerline', 'notices@ledgerline.example', 'Ledgerline'),
  p('building', 'Ropewalk Yard', 'office@ropewalkyard.example', 'Ropewalk Yard'),
  p('courier', 'Swiftlane Courier', 'track@swiftlane.example', 'Swiftlane'),
  p('council', 'Harbour District Council', 'grants@harbourdistrict.example', 'Harbour District Council'),
  p('college', 'Eastquay College', 'placements@eastquay.example', 'Eastquay College'),
  p('seo', 'Rank Rocket', 'deals@rankrocket.example', 'Rank Rocket'),
  p('prize', 'Business Awards Desk', 'winner@awardsdesk.example', 'Awards Desk'),
];
export const PEOPLE = new Map(list.map((one) => [one.id, one]));
export const TEAM = list.filter((one) => one.team);
export const person = (id: string): Person => PEOPLE.get(id) ?? { id, name: id, email: id };
export const byEmail = (email: string) => [...PEOPLE.values()].find((one) => one.email.toLowerCase() === email.toLowerCase());
export const firstName = (id: string) => { const name = person(id).name; if (name.includes('@')) return name; const parts = name.split(' '); return parts[0] === 'Dr.' ? `Dr. ${parts.at(-1)}` : parts[0]; };
export function addPerson(email: string): string {
  const known = byEmail(email);
  if (known) return known.id;
  PEOPLE.set(email, { id: email, name: email, email });
  return email;
}

export const MAILBOXES: Mailbox[] = [
  { id: 'ines', name: 'Ines', email: 'ines@saltmarsh.example', shared: false },
  { id: 'hello', name: 'Hello', email: 'hello@saltmarsh.example', shared: true },
  { id: 'accounts', name: 'Accounts', email: 'accounts@saltmarsh.example', shared: true },
];
export const mailbox = (id: string) => MAILBOXES.find((one) => one.id === id) ?? MAILBOXES[0];

export const CLIENTS: Client[] = [
  { id: 'brightwell', name: 'Brightwell Dental', since: '2025', lead: 'priya', project: 'Website redesign', prefix: 'BRW', money: '€38,400 fixed', bills: 'Nothing open', contacts: ['amara', 'fisk'], about: 'Four dental practices. New site goes live on January 18.' },
  { id: 'northgate', name: 'Northgate Cycles', since: '2023', lead: 'oscar', project: 'Spring campaign', prefix: 'NGC', money: '€3,200 a month', bills: 'Invoice 2041, €4,800, due Dec 15', contacts: ['felix', 'gita'], about: 'Bike shop with six stores and an online shop. Finance needs a PO number on every invoice.' },
  { id: 'lumen', name: 'Lumen & Rye', since: '2024', lead: 'priya', project: 'Packaging refresh', prefix: 'LMR', money: '€12,600 fixed', bills: 'Nothing open', contacts: ['colette'], about: 'Three bakeries. Sourdough boxes and labels first, the rest in spring.' },
  { id: 'kestrel', name: 'Kestrel Housing', since: '2022', lead: 'hanne', project: 'Annual report 2026', prefix: 'KES', money: '€16,900 fixed', bills: 'Invoice 2037 paid Dec 1', contacts: ['marcus', 'ruth'], about: 'Housing association with 2,300 homes. Report is due at tenants\' doors on January 11.' },
  { id: 'tidewater', name: 'Tidewater Museum', since: '2025', lead: 'hanne', project: 'Salt and Light', prefix: 'TID', money: '€21,000 fixed', bills: 'Nothing open', contacts: ['sofia', 'archive'], about: 'Exhibition campaign for Salt and Light. Opens March 6.' },
  { id: 'maplerow', name: 'Maple Row Nursery', lead: 'oscar', project: 'Brand and signs', prefix: 'MPL', money: '€7,800 offered', bills: 'Not started', contacts: ['wren'], about: 'Agreement sent on December 2. Work starts when it is signed.' },
  { id: 'palisade', name: 'Palisade Legal', lead: 'ines', project: 'New enquiry', prefix: 'PAL', money: 'No offer yet', bills: 'Nothing yet', contacts: ['henrik'], about: 'Wrote to hello@ this morning. Nine lawyers, site is ten years old.' },
];
export const client = (id?: string) => CLIENTS.find((one) => one.id === id);
