import type { Address } from './types.ts';

/** A name that begins like this is not a person's, and its first word alone says nothing. */
const NO_PERSON = /^(the|a|an|der|die|das|la|le|les|el|los|il|your|team|\d+)$/i;
/** What stands after a comma and is no first name: "Tidewater, Inc." and "Fisk, MD". */
const NO_FIRST = /^(inc|incorporated|llc|llp|lp|ltd|limited|corp|corporation|co|company|plc|gmbh|mbh|kg|ug|ev|ag|sa|sas|sarl|srl|spa|bv|nv|oy|aps|pty|pvt|pte|jr|sr|ii|iii|iv|md|phd|esq)$/i;
/** How somebody is called in a sentence. */
export function firstName({ name: name_, email }: Address): string {
  const name = name_.trim();
  if (!name || name.includes('@')) return name || email.split('@')[0]!;
  // Some companies write the last name first, with a comma.
  const [, last = '', after = ''] = /^(\S+),\s+(\S+(?: \S+)?)$/.exec(name) ?? [], first = after && !NO_FIRST.test(after.replace(/\W/g, '')) && !NO_FIRST.test(after.split(' ')[0]!.replace(/\W/g, '')) ? after : last;
  const parts = (first || name).replaceAll(',', '').trim().split(/\s+/);
  if (NO_PERSON.test(parts[0]!)) return name;
  return /^(dr|prof|mr|mrs|ms)\.?$/i.test(parts[0]!) && parts.length > 1 ? `${parts[0]} ${parts.at(-1)}` : parts[0]!;
}
