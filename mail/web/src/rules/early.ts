/** What rules and the automatic reply add to the page as soon as its windows are here: two commands, and the one question that is ever asked. */
import { COMMANDS, type Command } from '../lib/commands.ts';
import { dismiss, get, mail, set, toast } from '../lib/store.ts';
import { nameOf } from '../lib/text.ts';

const manages = () => (mail.me?.mailboxes ?? []).some((one) => one.may === 'manage'), before = (id: string, one: Command) => COMMANDS.splice(COMMANDS.findIndex((x) => x.id === id), 0, one);
before('undo', { id: 'rule', name: 'Always do this with such mail', keys: [], group: 'Sort', run: () => set({ overlay: { kind: 'rule' } }), ready: manages });
before('settings', { id: 'away', name: 'Out of office', keys: [], group: 'Go to', run: () => set({ overlay: { kind: 'away' } }), ready: manages });

/** After the third mail of one sender that was filed in the same way by hand the server offers a rule, once. The message at the foot that says what was done asks it. */
mail.onOffer = ({ mailbox, from, then }, action) => {
  const { toasts } = get(), said = toasts.find((one) => one.acts?.includes(action)), newer = said ? toasts.slice(toasts.indexOf(said) + 1).map((one) => one.id) : [], question = `Always do this with mail from ${nameOf(from)}?`;
  if (said) dismiss(said.id);
  toast(said ? `${said.text} ${question}` : question, { ...(said?.undo ? { undo: said.undo } : {}), acts: [action], no: true, ms: 20_000, action: { label: 'Always', run: () => set({ overlay: { kind: 'rule', box: mailbox, when: { from }, then } }) } });
  // It stands where that message stood: whatever was done since comes after it, and Undo is for that.
  set((s) => ({ toasts: [...s.toasts.filter((one) => !newer.includes(one.id)), ...s.toasts.filter((one) => newer.includes(one.id))] }));
};
