export type Person = { id: string; name: string; email: string; org?: string; role?: string; team?: boolean };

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
  p('fake', 'Petra Voss', 'petra.voss@pressworks-billing.example', 'Pressworks'),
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
/** The mailboxes are also people a mail can go to. */
export const BOXES = [
  { id: 'ines', name: 'Ines', email: 'ines@saltmarsh.example', shared: false, folders: false },
  { id: 'hello', name: 'Hello', email: 'hello@saltmarsh.example', shared: true, folders: false },
  { id: 'accounts', name: 'Accounts', email: 'accounts@saltmarsh.example', shared: true, folders: true },
];
export const person = (id: string): Person => PEOPLE.get(id) ?? { id, name: BOXES.find((one) => one.email === id)?.name ?? id, email: id };
