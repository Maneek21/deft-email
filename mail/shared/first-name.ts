import type { Address } from './types.ts';

/** How somebody is called in a sentence. */
export function firstName(who: Address): string {
  if (!who.name || who.name.includes('@')) return who.name || who.email.split('@')[0]!;
  const parts = who.name.split(/\s+/);
  return /^(dr|prof|mr|mrs|ms)\.?$/i.test(parts[0]!) && parts.length > 1 ? `${parts[0]} ${parts.at(-1)}` : parts[0]!;
}
