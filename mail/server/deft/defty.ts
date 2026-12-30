/**
 * Asking Defty, the assistant of the workspace, for the text of a reply or what was agreed. Only a person asks, with a press, and one press is one question: nothing here asks a second time.
 * The question goes to Deft, and Deft gives it to the AI provider that the workspace has chosen itself. Its text is nowhere here but in the answer to the one who asked, and in the draft that becomes theirs.
 */
import { wishFor } from '../../shared/defty.ts';
import type { Draft } from '../../shared/types.ts';
import type { Who } from '../auth/access.ts';
import { DeftAway, DeftSaysNo } from '../auth/deft.ts';
import { noGuests } from '../auth/index.ts';
import { notFound, Refusal, type Answer, type Asked, type Deps } from '../http.ts';
import { newDraft } from '../send/drafts.ts';
import { htmlOf, textFrom } from '../send/written.ts';
import { mailboxOf } from '../store/names.ts';
import type { StoredMessage } from '../store/mailbox.ts';
import { copiesOf } from '../threads/index.ts';
import { giveDefty, whose } from './given.ts';
import { offerFor } from './offer.ts';
import { momentOf } from './words.ts';

// ── What Deft says no with ──────────────────────────────────────
const AI = 'Your workspace\'s AI provider', TELL = 'Tell an owner or admin of your workspace.', CHOOSE = 'An owner or admin can choose another model in Deft, in Settings > AI configuration.';
const lost = () => new Refusal(502, 'defty-lost', 'The answer was lost, and it may have cost something.', 'Ask again?');
/** What an AI provider says with a number, and what helps. */
function refusedWith(status: number): Refusal {
  const fix = status === 401 || status === 403 ? `Its key may not be good any more. ${TELL}` : status === 402 ? `Its credit may be used up. ${TELL}` : status === 404 ? `The model may not be there any more. ${CHOOSE}` : status === 429 ? `It has too many questions, or its credit is used up. Try again in a few minutes, or tell an owner or admin.` : status >= 500 ? 'It has trouble right now. Try again in a few minutes.' : `${TELL} The text may also be too long for the model.`;
  return new Refusal(409, 'defty-provider', `${AI} refused the question (${status}).`, fix);
}
function noOf({ why, more }: DeftSaysNo): Refusal {
  const ofAll = more.whose === 'workspace';
  switch (why) {
    case 'OFF': return new Refusal(409, 'defty-off', 'Asking Defty is switched off in your workspace.', 'An owner or admin can turn it on in Deft, in Settings > AI configuration.');
    case 'NOT_FOR_YOU': return new Refusal(403, 'defty-not-you', 'Deft does not let you ask Defty here.', 'Ask an owner or admin of your workspace.');
    case 'NO_PROVIDER': return new Refusal(409, 'defty-off', 'Your workspace has no AI provider that Defty can use.', 'An owner or admin can add one in Deft, in Settings > AI configuration.');
    case 'PROVIDER_CHANGED': return new Refusal(409, 'defty-moved', 'Your workspace has changed its AI provider, so nothing was sent to it.', 'Look where the text goes now, then ask again.');
    // It was asked, and whatever came of it is not here.
    case 'ASKED_ALREADY': return lost();
    case 'BUSY': return ofAll ? new Refusal(409, 'defty-busy', 'Defty has too many questions from your workspace right now.', 'Try again in a minute.') : new Refusal(409, 'defty-busy', 'Defty is still at work on your last question.', 'Try again in a minute.');
    case 'DAY_USED_UP': { const at = momentOf(String(more.new_day_at)); return new Refusal(409, 'defty-day', ofAll ? 'Your workspace has asked Defty as often as it can in one day.' : 'You have asked Defty as often as one person can in one day.', 'You can ask again tomorrow.', undefined, Number.isNaN(at) ? undefined : at); }
    case 'PROVIDER_REFUSED': return typeof more.status === 'number' ? refusedWith(more.status) : more.why === 'too_long' ? new Refusal(409, 'defty-provider', 'This is too long for the AI model of your workspace.', CHOOSE) : more.why === 'elsewhere' ? new Refusal(409, 'defty-provider', 'The AI model of your workspace does not run on its own server, so nothing was sent to it.', CHOOSE) : new Refusal(409, 'defty-provider', `${AI} refused the question.`, TELL);
    case 'NO_ANSWER': return new Refusal(409, 'defty-silent', 'Your workspace\'s AI took too long or could not be reached.', 'Try again in a few minutes.');
    case 'NOT_WRITTEN': return new Refusal(409, 'defty-silent', 'Defty did not finish its answer, so there is none.', 'Ask again, perhaps in other words.');
    default: return new Refusal(409, 'defty-no', 'Deft did not understand the question.', 'Deft or Email may have to be updated. Tell whoever runs them.');
  }
}

// ── The question ────────────────────────────────────────────────
/** Why there is no draft, although one was wished for. The text is given to the person all the same. */
class NoDraft extends Error {}

export async function askDefty(deps: Deps, who: Who, thread: string, { key, messages, want, answers, text, to, begun }: Asked<'askDefty'>['in'], request: Request): Promise<Answer<'askDefty'>> {
  const { store, auth, access } = deps, { db } = store, me = who.person.id, reply = want === 'reply', box = mailboxOf(thread), signal = AbortSignal.any([request.signal, deps.stopping]);
  /** Whoever pressed Stop hears nothing of it any more, and nothing becomes of the answer. */
  const go = () => { if (signal.aborted) throw new Refusal(503, 'stopped', 'This question was stopped.'); };
  if (who.person.role === 'guest') throw noGuests();
  if (!auth.has(me, 'defty')) throw new Refusal(403, 'needs-defty', 'Deft must first allow Email to ask Defty.', 'Give the permission in Deft, then try again.');
  if (reply && (answers === null || !messages.includes(answers))) throw new Refusal(400, 'not-understood', 'Defty can only answer a mail that it reads.', 'Load the page again.');
  /** The person is signed in, and these mails are there, in this very thread, and for them. Asked at the beginning, right before the question leaves, and before anything becomes of the answer. */
  const look = (ids: string[]): { here: string; mails: StoredMessage[] } => {
    who = auth.still(who);
    access.must(who, reply ? 'reply' : 'read', { mailbox: box });
    const file = store.mail(box), here = file.nowThread(thread);
    access.must(who, 'read', { thread: here });
    return { here, mails: ids.map((message) => { access.must(who, 'read', { message }); const one = file.message(message); if (one?.thread !== here) throw notFound(); return one; }) };
  };
  const named = [...new Set(messages)], first = look(named), wish = wishFor(want, text), given = await giveDefty(deps, me, store.mail(box), first.here, first.mails, { answers: reply ? answers : null, wish, mark: key.slice(0, 8), go });
  const said = await auth.call(me, 'defty_write', { request: key, to, wish, text: given.text }, () => { go(); look(named); }, signal).catch(async (error: unknown) => {
    go();
    if (error instanceof DeftAway) throw error.sent ? lost() : error;
    if (!(error instanceof DeftSaysNo)) throw error;
    const no = noOf(error);
    // What Deft offers is not what is known here. The page asks for it next.
    if (['defty-off', 'defty-moved', 'defty-not-you'].includes(no.code)) await offerFor(deps, me, true).offer;
    // The role that is known here can be some minutes old.
    if (no.code === 'defty-not-you') { await auth.check(me, 'send'); if (auth.person(me)?.role === 'guest') throw noGuests(); }
    throw no;
  }) as { text?: unknown };
  go();
  const left: string[] = [], written = typeof said.text === 'string' ? textFrom(said.text.trim(), left) : '';
  if (!written.trim()) throw noOf(new DeftSaysNo(200, 'NOT_WRITTEN', ''));

  const ids = given.mails.map((one) => one.id), since = reply ? given.mails[0]!.at : Math.max(...given.mails.map((one) => one.at));
  /** Mail of somebody else that Defty has not read, because it came meanwhile or was not on the page yet. */
  const newer = (here: string): StoredMessage | undefined => copiesOf(store.mail(box), here).filter((copies) => !copies.some((one) => ids.includes(one.id))).map(([one]) => one!).findLast((one) => !one.mine && one.at >= since);
  let draft: Draft | null = null;
  // The mail can be gone by now, and the thread be a part of another one.
  const { here: place } = look(ids);
  if (reply && !begun) draft = await newDraft(deps, who, { key, mailbox: box, thread: place, answers, mode: 'reply', html: htmlOf(written) }, { name: 'Defty', before() {
    const { here } = look(ids);
    if (newer(here) || db.prepare('SELECT 1 FROM drafts WHERE thread = ? AND person = ? AND sent_at IS NULL').get(here, me)) throw new NoDraft();
  } }).catch((error: unknown) => { if (error instanceof NoDraft) return null; throw error; });
  const late = newer(look(ids).here);
  return { text: written, draft, notes: [...given.notes, ...(left.length ? [`Removed from Defty's answer: ${left.join(' ')}`] : []), ...(late ? [`Defty did not read ${whose(late)} latest mail. Look at it before you use this.`] : [])] };
}
