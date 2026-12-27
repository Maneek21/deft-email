/**
 * Rules: mail that files itself. A rule is one sentence, when and then. It is held against mail that has just come into the inbox, on this server, in the step that stores it (run.ts), so nobody sees such a mail in the inbox first.
 * `kept.ts` has the list, `fit.ts` what fits and who wins, `look.ts` what a new one would do with the mail that is here, `offer.ts` the one time that a rule is offered.
 */
import type { z } from 'zod';
import type { Label, RuleThen, RuleWhen } from '../../shared/types.ts';
import type { Api } from '../../shared/api.ts';
import type { Who } from '../auth/access.ts';
import { notFound, Refusal, stillMay, type Answer, type Deps, type Routes } from '../http.ts';
import { given } from '../push/index.ts';
import type { StoredMessage } from '../store/mailbox.ts';
import { shownTo } from '../store/lists.ts';
import { mailboxOf } from '../store/names.ts';
import { ownerOf, takerOf } from '../store/owners.ts';
import { tellNumbers, tellPages } from '../sync/changes.ts';
import { whole } from '../sync/file.ts';
import { answer, byRules, putBack, UNDO_MS } from '../threads/actions.ts';
import { ownOf } from '../threads/sort.ts';
import { inWords, low } from './fit.ts';
import { allOf, filedSince, forPage, isGone, keepRules, labelFor, MOST, newRuleId, ruleBy, rulesOf, type Kept } from './kept.ts';
import { inInbox, tried } from './look.ts';
import { byHand } from './run.ts';

export { migrations } from './kept.ts';
type Given = Partial<{ when: RuleWhen; then: RuleThen }>;
type Did = z.output<Api['newRule']['out']>['did'];
/** So many mails are filed in one step. Others have their turn after it. */
const PIECE = 100;

export const routes = (deps: Deps): Routes<'rules'> => {
  const { store, events } = deps, { db } = store;
  const labels = (mailbox: string): Label[] => store.mail(mailbox).labels(), tell = (mailbox: string) => events.say({ is: 'rules', mailbox }, { mailbox });
  const shown = (who: Who, mailbox: string, rule: Kept) => forPage(deps, mailbox, rule, labels(mailbox), filedSince(deps, mailbox, 0).get(rule.id) ?? 0, shownTo(deps, who.person));
  /** The words of a rule, as they are kept: with something to go by and something to do, and nothing that says two things at once. */
  const read = (mailbox: string, when: RuleWhen, then: RuleThen, called: string | null = null): Pick<Kept, 'when' | 'then' | 'labelName'> => {
    const label = then.label === undefined ? null : labelFor(labels(mailbox), { then, labelName: called }), own = ownOf(deps, mailbox), no = (text: string, fix: string) => new Refusal(400, 'half-a-rule', text, fix);
    if (then.label !== undefined && !label) throw new Refusal(409, 'no-label', 'This label is not there any more.', 'Choose another one.');
    const { from, to, subject, file, list } = when, words = subject?.replace(/\s+/g, ' ').trim();
    const named: RuleWhen['from'] = from && ('domain' in from ? { domain: low(from.domain).replace(/^@/, '') } : { name: from.name.trim(), email: low(from.email) });
    if (named && !('domain' in named ? /^[^\s@]+\.[^\s@.]+$/u : /^[^\s@]+@[^\s@]+$/u).test('domain' in named ? named.domain : named.email)) throw no('This is no mail address and no domain.', 'Write it like ana@studio.example, or studio.example.');
    if (named && 'email' in named && own.has(named.email)) throw no('This is your own address, and rules are for the mail of others.', 'Choose another sender.');
    if (words !== undefined && !inWords(words).trim()) throw no('There is no word in the subject to look for.', 'Type one, or leave the subject out.');
    if (to !== undefined && !own.has(low(to))) throw no('This is not an address of this mailbox.', 'Choose one of yours.');
    const clean: RuleWhen = { ...(named ? { from: named } : {}), ...(to === undefined ? {} : { to: low(to) }), ...(words === undefined ? {} : { subject: words }), ...(file ? { file } : {}), ...(list ? { list } : {}) };
    if (!Object.keys(clean).length) throw no('This rule would take every mail.', 'Say which mail it is for.');
    if (label?.kind === 'folder' && then.place !== undefined && then.place !== 'out') throw no('Mail in a folder does not stand in the inbox.', 'Choose one of the two.');
    if (then.give !== undefined && !(store.mailbox(mailbox)!.shared && takerOf(store.db, mailbox, then.give).person)) throw new Refusal(409, 'not-allowed', 'This person may not answer in this mailbox.', 'Choose somebody else, or leave that out.');
    const what: RuleThen = { ...then, ...(label ? { label: label.id } : {}), ...(label?.kind === 'folder' ? { place: 'out' as const } : {}) };
    if (!Object.keys(what).length) throw no('This rule does nothing.', 'Say what happens with the mail.');
    return { when: clean, then: what, labelName: label?.name ?? null };
  };
  /** Puts it in front of another one, or behind all of them. */
  const placed = (all: Kept[], rule: Kept, before: string | null | undefined): Kept[] => {
    const rest = all.filter((one) => one.id !== rule.id), at = before === null ? -1 : rest.findIndex((one) => one.id === before);
    return at === -1 ? [...rest, rule] : rest.toSpliced(at, 0, rule);
  };
  const changed = () => new Refusal(409, 'changed-since', 'Somebody has changed this rule meanwhile.', 'Look at it as it is now.');
  /**
   * The same with the mail that lies in the inbox now: one action, however much it is, so one press takes all of it back. It is done in pieces. When it breaks off, the same press goes on with what is left. When it has come to its end (`ended` in `actions.what`), the same press only says once more what was done. `rule` null: nothing more is done, and this only says what was.
   */
  const now = async (who: Who, mailbox: string, rule: Kept | null, id: string): Promise<Did> => {
    const begun = () => db.prepare("SELECT person, at, undo_until AS until, undone_at AS undone, what ->> 'ended' AS ended FROM actions WHERE id = ?").get(id) as { person: string; at: number; until: number; undone: number | null; ended: number | null } | undefined;
    const done = begun(), since = done?.at ?? store.now(), undoUntil = done?.until ?? store.now() + UNDO_MS, some: StoredMessage[] = [], threads = new Set<string>();
    if (done && done.person !== who.person.id) throw new Refusal(409, 'not-allowed', 'This was done by somebody else.');
    /** It had its turn in this press, or a rule, a "Put it back" or somebody by hand has moved it since: it came after the press, or it stands as somebody wants it. */
    const had = db.prepare("SELECT 1 FROM action_messages n JOIN actions a ON a.id = n.action WHERE n.message = ? AND (a.id = ? OR (a.at > ? AND (a.what ->> 'do' IN ('rule', 'put-back') OR n.before ->> 'place' IS NOT NULL)))").pluck();
    /** False: this rule is not there any more as it was when somebody pressed, or they have taken it back. What was filed by then stays filed. */
    const put = (rule: Kept): boolean => {
      stillMay(deps, who, 'manage', { mailbox });
      const is = ruleBy(deps, rule.id), all = labels(mailbox), file = store.mail(mailbox);
      if (!is || is.dropped !== undefined || is.version !== rule.version || isGone(all, rule) || (begun()?.undone ?? null) !== null) return false;
      // As they are now: somebody can have done something with one meanwhile.
      const deeds = some.splice(0).flatMap(({ id: name }) => { const mail = file.message(name); return mail?.place === 'inbox' && had.get(name, id, since) === undefined ? byHand(deps, file, mail, { rule, label: labelFor(all, rule) }, id) ?? [] : []; });
      if (!deeds.length) return true;
      for (const { message } of deeds) threads.add(message.thread);
      whole(deps, [mailbox], () => {
        const nobodys = new Set(deeds.filter((one) => one.presses.some((press) => press.do === 'own')).map((one) => one.message.thread));
        tellPages(deps, mailbox, byRules(deps, mailbox, who.person.id, deeds, undoUntil)); tellNumbers(deps, mailbox);
        // Whoever has them now hears it from the one who has pressed.
        for (const [to, some] of Map.groupBy(nobodys, (one) => ownerOf(db, one)?.person)) if (to) given(deps, mailbox, to, who.person, some);
      });
      return true;
    };
    if (rule && !done?.ended) {
      for await (const { message } of inInbox(deps, mailbox, rule, labelFor(labels(mailbox), rule), id)) { some.push(message); if (some.length === PIECE && !put(rule)) break; }
      if (some.length) put(rule);
      // Also when there was nothing to do: then this is all that is kept of it.
      db.prepare("INSERT INTO actions (id, person, what, answer, at, undo_until) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET what = json_set(what, '$.ended', 1)")
        .run(id, who.person.id, JSON.stringify({ do: 'rule', rules: [rule.id], ended: 1 }), JSON.stringify({ threads: [], undoUntil }), since, undoUntil);
    }
    const filed = db.prepare('SELECT count(*) FROM action_messages WHERE action = ? AND message <> thread').pluck().get(id) as number;
    if (!filed) return null;
    deps.inside.emit('wishes', mailbox);
    // Of very many the page hears by the events.
    return { ...answer(deps, who, id, { threads: [...threads].slice(0, PIECE).map((one) => ({ id: one, ok: true, text: null })), undoUntil: done?.undone ? null : undoUntil }), filed };
  };

  return {
    rules({ who, params: { id }, in: { since } }) { const all = labels(id), filed = filedSince(deps, id, since), known = shownTo(deps, who.person); return { rules: rulesOf(deps, id).map((one) => forPage(deps, id, one, all, filed.get(one.id) ?? 0, known)) }; },
    async tryRule({ who, params: { id }, in: { when, then } }) {
      const rule = read(id, when, then), { newest, ...rest } = await tried(deps, id, rule, labelFor(labels(id), rule));
      // Others had their turn meanwhile.
      stillMay(deps, who, 'manage', { mailbox: id });
      return { ...rest, newest: newest.map(({ thread, from, subject, at }) => ({ thread, from, subject, at })) };
    },
    async newRule({ who, params: { id: mailbox }, in: { key, when, then, before, now: action } }) {
      const words = read(mailbox, when, then), rule = db.transaction(() => {
        const all = allOf(deps, mailbox), known = all.find((one) => one.key === key), at = store.now();
        // The same press once more, or an undo: it stands where it stood.
        if (known && known.dropped === undefined) return known;
        if (rulesOf(deps, mailbox).length >= MOST) throw new Refusal(409, 'too-many', `There are ${MOST} rules here already.`, 'Remove one that you do not need any more.');
        if (known) { const { dropped: _, ...back } = known; keepRules(deps, mailbox, all.map((one) => (one === known ? { ...back, since: at } : one))); tell(mailbox); return ruleBy(deps, known.id)!; }
        const made: Kept = { id: newRuleId(mailbox), key, on: true, ...words, since: at, version: at };
        keepRules(deps, mailbox, before === undefined ? [made, ...all] : placed(all, made, before));
        tell(mailbox);
        return made;
      }).immediate();
      // Somebody has given it other words since this press was sent: nobody has pressed for those.
      const same = JSON.stringify([rule.when, rule.then]) === JSON.stringify([words.when, words.then]);
      return { rule: shown(who, mailbox, rule), did: action === undefined ? null : await now(who, mailbox, same ? rule : null, action) };
    },
    async changeRule({ who, params: { id }, in: { on, before, seen, now: action, ...given } }) {
      const mailbox = mailboxOf(id), rule = db.transaction(() => {
        const all = allOf(deps, mailbox), old = all.find((one) => one.id === id && one.dropped === undefined);
        if (!old) throw notFound();
        const next: Kept = { ...old, ...wordsFor(old, given), on: on ?? old.on }, other = JSON.stringify([next.when, next.then]) !== JSON.stringify([old.when, old.then]), at = store.now();
        if (other && seen !== old.version) throw changed();
        if (other) next.version = Math.max(old.version + 1, at);
        // From now on, and not for what came before.
        if (other || (next.on && !old.on)) next.since = at;
        const list = all.map((one) => (one === old ? next : one));
        keepRules(deps, mailbox, before === undefined ? list : placed(list, next, before));
        tell(mailbox);
        return next;
      }).immediate();
      return { rule: shown(who, mailbox, rule), did: action === undefined ? null : await now(who, mailbox, rule, action) };
      function wordsFor(old: Kept, { when, then }: Given) { return when === undefined && then === undefined ? {} : read(mailbox, when ?? old.when, then ?? old.then, then === undefined ? old.labelName : null); }
    },
    dropRule({ params: { id }, in: { seen } }) {
      const mailbox = mailboxOf(id);
      db.transaction(() => {
        const all = allOf(deps, mailbox), old = all.find((one) => one.id === id && one.dropped === undefined);
        if (!old) return;
        if (seen !== old.version) throw changed();
        keepRules(deps, mailbox, all.map((one) => (one === old ? { ...one, dropped: store.now() } : one)));
        tell(mailbox);
      }).immediate();
      return { ok: true };
    },
    putBack: ({ who, params: { id: thread }, in: { id } }): Answer<'putBack'> => putBack(deps, who, id, thread),
  };
};
