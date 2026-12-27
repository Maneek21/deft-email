/** What a thread says of the rules that have touched it. */
import type { Ruled } from '../../shared/types.ts';
import type { Deps } from '../http.ts';
import { labelName } from '../store/names.ts';
import { leftByRules } from '../threads/actions.ts';
import { labelRefs } from '../sync/wishes.ts';
import { rulesOf } from './kept.ts';

/** Null when no rule has done anything here that still stands. */
export function ruledIn(deps: Pick<Deps, 'store'>, mailbox: string, thread: string): Ruled | null {
  const all = leftByRules(deps, mailbox, thread);
  if (!all.length) return null;
  const file = deps.store.mail(mailbox), row = file.row(thread), known = new Set(all.flatMap((one) => one.rules)), did: Ruled['did'] = {};
  for (const { mail, was } of all) {
    if (was.owner !== undefined && row?.owner) did.give ??= row.owner;
    if (was.group !== undefined && (row?.group === 'needs' || row?.group === 'rest')) did.place ??= row.group;
    if (!mail) continue;
    // In a folder it stands by the name of the folder. Labels lie on a mail beside its place.
    const label = was.removeLabels?.[0] ?? (was.labels ? labelRefs(file, mail)[0] : undefined);
    if (was.place !== undefined) did.place = 'out';
    if (label !== undefined) did.label ??= labelName(mailbox, label);
    if (was.starred === false) did.star = true;
    if (was.unread) did.read = true;
  }
  return { rules: rulesOf(deps, mailbox).map((one) => one.id).filter((id) => known.has(id)), did };
}
