/** What rules and the automatic reply add to the page as soon as its windows are here: two commands, and the one question that is ever asked. */
import { COMMANDS, type Command } from '../lib/commands.ts';
import { get, mail, set, toast } from '../lib/store.ts';
import { nameOf } from '../lib/text.ts';
import { openFromFoot } from '../setup/unsaved.ts';

const manages = () => (mail.me?.mailboxes ?? []).some((one) => one.may === 'manage'), before = (id: string, one: Command) => COMMANDS.splice(COMMANDS.findIndex((x) => x.id === id), 0, one);
before('undo', { id: 'rule', name: 'Always do this with such mail', keys: [], group: 'Sort', run: () => set({ overlay: { kind: 'rule' } }), ready: manages });
before('settings', { id: 'away', name: 'Out of office', keys: [], group: 'Go to', run: () => set({ overlay: { kind: 'away' } }), ready: manages });

/** After the third mail of one sender that was filed in the same way by hand the server offers a rule, once. The message at the foot that says what was done asks it, in its place and in its time: whatever was done since comes after it, and Undo is for that. */
mail.onOffer = ({ mailbox, from, then }, action) => {
  const question = `Always do this with mail from ${nameOf(from)}?`, asks = { no: true as const, action: { label: 'Always', run: () => openFromFoot({ kind: 'rule', box: mailbox, when: { from }, then }) } };
  if (!get().toasts.some((one) => one.acts?.includes(action))) toast(question, asks);
  else set((s) => ({ toasts: s.toasts.map((one) => (one.acts?.includes(action) ? { ...one, ...asks, text: `${one.text} ${question}` } : one)) }));
};
// The first press can come before this part of the page is here.
if (mail.offered) mail.onOffer(...mail.offered);
delete mail.offered;
