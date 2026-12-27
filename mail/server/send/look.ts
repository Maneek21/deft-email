/**
 * Looks in Sent for mail nobody is sure about, so that the person is spared the question. What lies there has gone out.
 * What does not lie there says nothing: a mail that is not found stays as unsure as it was.
 */
import type { Deps } from '../http.ts';
import type { MailProvider } from '../providers/provider.ts';
import { headerPart, headersOf } from '../store/names.ts';
import { answeredBy } from '../store/owners.ts';
import type { DraftRow } from './drafts.ts';
import { tellDraft } from './drafts.ts';
import { wayOf } from '../mailboxes/way.ts';
import { copyInSent } from './ours.ts';
import { ASK_THEM, LIES_IN_SENT, NOT_TO_WHOM, outgoingRow, tellOutgoing, WHOM_CHANGED, type OutgoingRow } from './outgoing.ts';

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** The copy of the provider can come late. After the last look the person is on their own. */
const LOOKS = [0, 5 * SECOND, 30 * SECOND, 2 * MINUTE, 10 * MINUTE, HOUR, 6 * HOUR, DAY];

/** In the head of a copy that we put into Sent because the person said that the mail went. */
export const BY_WORD = 'X-Deft-Mail-Said';

type Wanted = { id: string; mailbox: string; from: number; look(provider: MailProvider): Promise<boolean> };

export function startLooking(deps: Deps): () => Promise<void> {
  const { store, inside, stopping } = deps, { db, now } = store, begun = new Map<string, { at: number; looks: number; rest: number }>();
  /** One thing after the other in each mailbox, and the mailboxes beside each other: a mail server that hangs holds up nobody else. */
  const running = new Map<string, Promise<void>>();
  let timer: NodeJS.Timeout | undefined, over = false;

  // One whose copy in Drafts was sent from another program lies in Sent already, and only the person can say whether that was enough.
  const unsure = db.prepare("SELECT * FROM outgoing WHERE closed_at IS NULL AND (state = 'unsure' OR (hold = 'restored' AND copy <> 'filed')) AND text IS NOT ?"), warned = db.prepare('SELECT * FROM drafts WHERE sent_at IS NULL AND may_have_gone IS NOT NULL AND may_have_gone <> ?');
  /** What we put there ourselves on the word of the person proves nothing. After a restore it would come back as an answer of the mail server. It is looked for at every provider: the mailbox may have had another way in when it was put there. */
  const proof = async (provider: MailProvider, ref: string) => { const [mail] = await provider.get([ref], stopping), head = mail && (mail.raw ? headerPart(mail.raw) : mail.headers); return !!head?.length && !headersOf(head).has(BY_WORD.toLowerCase()); };
  const wanted = (): Wanted[] => [
    ...(unsure.all(NOT_TO_WHOM) as OutgoingRow[]).map((row) => ({ id: row.id, mailbox: row.mailbox, from: row.made_at, look: async (provider: MailProvider) => {
      const way = wayOf(store, row.mailbox), here = copyInSent(deps, row);
      const found = here ? { is: 'found' as const, ref: here.ref } : await provider.findSent({ operation: row.id, messageId: row.message_id }, row.made_at - DAY, stopping);
      if (found.is !== 'found' || !await proof(provider, found.ref)) return false;
      itWent(deps, row.id, wayOf(store, row.mailbox) === way ? found.ref : null);
      return true;
    } })),
    // After a restore: a draft that was sent since the backup. Its mail carries its name.
    ...(warned.all(LIES_IN_SENT) as DraftRow[]).map((row) => ({ id: row.id, mailbox: row.mailbox, from: row.started_at, look: async (provider: MailProvider) => {
      const sent = await provider.findSent({ draft: row.id }, row.started_at - DAY, stopping), found = sent.is === 'found' && await proof(provider, sent.ref);
      if (found && db.prepare('UPDATE drafts SET may_have_gone = ? WHERE id = ? AND sent_at IS NULL AND may_have_gone IS NOT NULL').run(LIES_IN_SENT, row.id).changes) tellDraft(deps, row.id);
      return found;
    } })),
  ];
  /** When it is looked for next. Counted from when it was first missed here, also after a restart: a new look costs little. */
  const next = (one: Wanted): number => { const it = begun.get(one.id) ?? { at: now(), looks: 0, rest: 0 }; begun.set(one.id, it); const wait = LOOKS[it.looks]; return wait === undefined ? Infinity : Math.max(it.at + wait, it.rest); };

  const round = async (mailbox: string) => {
    for (const one of wanted().filter((one) => one.mailbox === mailbox && next(one) <= now())) {
      if (over) return;
      const it = begun.get(one.id)!;
      try {
        await deps.auth.check(store.mailbox(one.mailbox)!.person, 'work');
        if (await one.look(deps.providers.of(one.mailbox))) begun.delete(one.id); else it.looks++;
      } catch { it.rest = now() + 5 * MINUTE; /* It could not be asked, so that was no look. */ }
    }
  };
  const look = () => {
    clearTimeout(timer);
    if (over || stopping.aborted) return;
    const all = wanted().filter((one) => !running.has(one.mailbox));
    for (const mailbox of new Set(all.filter((one) => next(one) <= now()).map((one) => one.mailbox))) {
      running.set(mailbox, round(mailbox).catch((error: unknown) => { deps.log(`send: looking in Sent failed: ${(error as Error)?.name}`); }).finally(() => { running.delete(mailbox); look(); }));
    }
    const at = Math.min(...all.filter((one) => !running.has(one.mailbox)).map(next));
    if (Number.isFinite(at)) timer = setTimeout(look, Math.min(MINUTE, Math.max(SECOND / 4, at - now())));
  };
  /** After a restore nobody is let in before they have signed in again. */
  const allowed = () => { for (const it of begun.values()) it.rest = 0; look(); };
  inside.on('check', look).on('allowed', allowed);
  look();
  return async () => { over = true; clearTimeout(timer); inside.off('check', look).off('allowed', allowed); await Promise.all(running.values()); };
}

/**
 * It was found in Sent, so it went out. Whoever was not refused has it, when we heard what was said about each of them. When that was lost, one person alone must be the one who has it.
 * Of several, or when somebody had changed to whom it goes, nobody can say it: then the mail says so, and the person has the last word.
 */
export function itWent(deps: Pick<Deps, 'store' | 'events'>, id: string, ref: string | null): void {
  const { db, now } = deps.store;
  const done = db.transaction(() => {
    const row = outgoingRow(deps, id);
    if (!row || row.closed_at !== null || !(row.state === 'unsure' || row.hold === 'restored')) return false;
    const heard = row.state === 'unsure' && !db.prepare('SELECT 1 FROM unheard WHERE outgoing = ?').get(id), count = db.prepare('SELECT count(*) FROM outgoing_people WHERE outgoing = ?').pluck().get(id) as number;
    if (!heard && (count > 1 || row.text === WHOM_CHANGED)) { db.prepare("UPDATE outgoing SET copy = 'filed', copy_ref = ?, text = ?, fix = ? WHERE id = ?").run(ref, NOT_TO_WHOM, ASK_THEM, id); return true; }
    db.prepare("UPDATE outgoing_people SET state = 'accepted', text = NULL WHERE outgoing = ? AND state <> 'refused'").run(id);
    const no = db.prepare("SELECT 1 FROM outgoing_people WHERE outgoing = ? AND state = 'refused'").get(id);
    db.prepare("UPDATE outgoing SET state = ?, hold = NULL, settled_at = coalesce(settled_at, ?), copy = 'filed', copy_ref = ?, text = NULL, fix = NULL WHERE id = ?").run(no ? 'partly' : 'accepted', now(), ref, id);
    answeredBy(db, id, now());
    return true;
  }).immediate();
  if (done) tellOutgoing(deps, id);
}
