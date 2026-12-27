import type { Address } from './types.ts';

/** A name that begins like this is not a person's, and its first word alone says nothing. */
const NO_PERSON = /^(the|a|an|der|die|das|la|le|les|el|los|il|your|team|\d+)$/i;
/** How somebody is called in a sentence. */
export function firstName(who: Address): string {
  if (!who.name || who.name.includes('@')) return who.name || who.email.split('@')[0]!;
  // Some companies write the last name first, with a comma.
  const [, first] = /^\S+,\s+(\S+( \S+)?)$/.exec(who.name) ?? [], parts = (first ?? who.name).replaceAll(',', '').trim().split(/\s+/);
  if (NO_PERSON.test(parts[0]!)) return who.name;
  return /^(dr|prof|mr|mrs|ms)\.?$/i.test(parts[0]!) && parts.length > 1 ? `${parts[0]} ${parts.at(-1)}` : parts[0]!;
}
