/** "Check for new mail", and what came of it. */
import { ask } from './actions.ts';
import { get, mail, set, toast } from './store.ts';

/** So long a look may take before it is said that it does. */
const PATIENCE = 90_000;
export async function checkMail() {
  if (get().checking || !mail.me) return;
  // One that is signed out is asked too: this is the one press that tries its sign-in once more.
  const { box } = get(), boxes = mail.me.mailboxes.filter((one) => !box || one.id === box), looked = (id: string) => { const health = mail.mailbox(id)?.health; return health?.state === 'live' ? health.checkedAt : null };
  if (!boxes.length) return;
  if (boxes.some((one) => one.health.state === 'filling')) { toast('Your mail is still coming in. The newest is here first.'); return; }
  const { news, visit } = mail, before = boxes.map(({ id }) => ({ id, at: looked(id) })), live = before.filter((one) => one.at !== null), over = () => live.every(({ id, at }) => looked(id) !== at);
  set({ checking: true });
  let told: boolean | null = false;
  // The mailbox says itself when its look is over, and what is new has come before that. Whoever asked in a session that is over by now never gets an answer.
  await new Promise<void>((go) => {
    const end = () => { stop(); clearTimeout(clock); go(); }, look = () => { if (visit !== mail.visit || told === null || (told && (over() || !mail.line.up))) end(); }, stop = mail.subscribe(look), clock = setTimeout(end, PATIENCE);
    void ask(mail.check(boxes).then(() => true)).then((done) => { told = done; look(); });
  });
  set({ checking: false });
  // Why it could not be asked was said already.
  if (visit !== mail.visit || !mail.line.up || told === null) return;
  if (!over()) toast('This takes longer than usual.', { fix: 'New mail shows up by itself.' });
  else if (live.length === boxes.length && live.every(({ id }) => looked(id) !== null) && mail.news === news) toast('No new mail.', { ms: 2500 });
}
