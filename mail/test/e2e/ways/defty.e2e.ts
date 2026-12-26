/** Asking Defty through page, server and a made-up Deft with a made-up AI: the permission, the draft, both other questions, each thing that can come in between, and that nothing goes by itself. */
import { BEA, expect, IVO, MAYA, OSCAR, outgoing, test, until, type Way } from './hands.ts';

const PAPER = 'Paper samples for the spring book';
const panel = (way: Way) => way.page.getByRole('region', { name: 'Defty' }), field = (way: Way) => panel(way).getByLabel('What should Defty do?');
const questions = (way: Way) => way.one.deft.defty.questions, kept = (way: Way) => way.one.store.db.prepare('SELECT person, written_by AS by, edited, body FROM drafts WHERE sent_at IS NULL').all() as { person: string; by: string | null; edited: number; body: string }[];
/** This Deft has Defty, and the page has heard of it. `allowed`: the person has given the permission before. */
async function begin(way: Way, allowed = true): Promise<void> {
  way.one.deft.defty.knows = true;
  way.one.clock.ahead += 61_000;
  if (allowed) await way.one.signIn('u_maya', way.caller, 'defty');
  await way.load();
}
async function ask(way: Way, subject = PAPER): Promise<void> {
  await way.open(subject);
  if (way.hand === 'keys') await way.page.keyboard.press('d'); else await way.press(way.button('Ask Defty'));
  await expect(panel(way)).toContainText('goes to Anthropic, the AI provider of your workspace.');
}
const press = (way: Way, name: string) => way.press(way.button(name, panel(way)));
/** The made-up AI goes on writing until this is called. */
function hold(way: Way) { let go = () => {}; way.one.deft.defty.holds = new Promise((done) => { go = done; }); return () => { way.one.deft.defty.holds = null; go(); }; }
const isAsked = (way: Way, n = 1) => until(() => questions(way).length === n && questions(way).at(-1)!.runs, 'Defty was not asked');
const arrive = async (way: Way, mail: Parameters<Way['maya']['box']['deliver']>[0]) => { way.maya.box.deliver({ subject: `Re: ${PAPER}`, answers: ['paper-1@made-up.example'], ...mail }); way.one.deps.inside.emit('check', way.maya.id, true); };

test('the first press asks Deft for the permission, the next one makes a draft, and only the person sends it', async ({ way }) => {
  await begin(way, false);
  await ask(way);
  await expect(panel(way)).toContainText('Defty reads this message. Its text goes to Anthropic');
  await expect(panel(way)).toContainText('Email needs one more permission from Deft.');
  await way.fill(field(way), 'say yes, propose Friday');
  await press(way, 'Draft a reply');
  await way.allow();
  // Back in the same mail, with the words still there. Coming back asks nothing.
  await expect(field(way)).toHaveValue('say yes, propose Friday');
  await expect(way.words('The grey one comes out a little warm.')).toBeVisible();
  expect(questions(way)).toEqual([]);
  await press(way, 'Draft a reply');
  await expect(way.composer).toContainText('Written by Defty. Read it before you send it.');
  await expect(way.editor).toHaveText('Friday suits me.');
  await expect(way.composer).toContainText(BEA.email);
  const [one] = questions(way);
  expect([one!.to, one!.wish.endsWith('The person says: say yes, propose Friday'), one!.text.includes('The grey one comes out a little warm.'), one!.text.includes('@')]).toEqual(['place-1', true, true, false]);
  way.later(120_000);
  expect([way.went, kept(way)]).toMatchObject([[], [{ by: 'Defty', edited: 0 }]]);
  await way.saved();
  await way.send();
  await way.gone(1);
  expect(way.wire()).toMatch(new RegExp(`^To: .*${BEA.email}`, 'm'));
  // Those who share the mailbox read who wrote it.
  await expect(way.last).toContainText('Written by Defty');
  expect(questions(way)).toHaveLength(1);
});

test('switched off while the person was at Deft: the panel is there again and says why', async ({ way }) => {
  await begin(way, false);
  way.watch.quietly(/^POST \/api\/auth\/finish 403$/);
  await ask(way);
  await way.fill(field(way), 'say yes');
  way.one.deft.defty.givesLess = true;
  await press(way, 'Draft a reply');
  await way.allow();
  await expect(panel(way).getByRole('alert')).toContainText('Deft did not allow Email to ask Defty. Perhaps it was switched off meanwhile.');
  await expect(field(way)).toHaveValue('say yes');
  expect([questions(way), kept(way)]).toEqual([[], []]);
});

test('what was agreed, and a question: the answer stands in the panel and nowhere else', async ({ way }) => {
  await arrive(way, { from: { name: 'Maya', email: MAYA }, to: [BEA], place: 'sent', messageId: 'own-1@made-up.example', text: 'We take the grey one.' });
  await begin(way);
  way.one.deft.defty.answer = 'You take the grey one.';
  await ask(way);
  await expect(panel(way)).toContainText('Defty reads these 2 messages.');
  await expect(panel(way)).toContainText("A reply answers Bea's mail");
  await press(way, 'What was agreed?');
  await expect(panel(way)).toContainText('You take the grey one.');
  await expect(panel(way)).toContainText('Written by Defty. Check it in the mail.');
  await way.fill(field(way), 'Which paper?');
  await press(way, 'Ask');
  await expect(panel(way).locator('.defty-asked')).toHaveText('Which paper?');
  await expect(panel(way)).toContainText('Check it in the mail.');
  await press(way, 'Close Defty');
  await expect(panel(way)).toHaveCount(0);
  expect(await way.page.content()).not.toContain('You take the grey one.');
  expect([questions(way).length, kept(way)]).toEqual([2, []]);
});

test('a reply that is begun stays as it is, and the text goes into it with a press', async ({ way }) => {
  await begin(way);
  await way.open(PAPER);
  await way.write('reply');
  await way.say('Dear Bea, ');
  if (way.touch) await way.press(way.button('Close, keep as draft'));
  // The commands have it while one writes, because the letters go into the text.
  if (way.hand === 'keys') { await way.page.keyboard.press('ControlOrMeta+k'); await way.page.keyboard.type('Ask Defty'); await way.page.keyboard.press('Enter'); } else await way.press(way.button('Ask Defty'));
  await expect(panel(way)).toBeVisible();
  await press(way, 'Draft a reply');
  await expect(panel(way)).toContainText('You have a reply here already, and it stays as it is.');
  await press(way, 'Put it into my reply');
  await expect(way.editor).toHaveText(/^Dear Bea,\s*Friday suits me\.$/);
  await expect(way.composer).not.toContainText('Written by Defty');
  await way.saved();
  expect(kept(way)).toMatchObject([{ by: null }]);
  await way.send();
  await way.gone(1);
});

test('a reply on another device, and a mail of somebody new while Defty writes: no draft, and the text says why', async ({ way }) => {
  await begin(way);
  const go = hold(way);
  await ask(way);
  await press(way, 'Draft a reply');
  await isAsked(way);
  await arrive(way, { from: OSCAR, messageId: 'late-1@made-up.example', text: 'The grey one is sold out.' });
  await until(() => way.one.store.db && way.one.store.mail(way.maya.id).byMessageId('late-1@made-up.example').length, 'the mail did not come');
  go();
  await expect(panel(way)).toContainText("Defty did not read Oscar's latest mail. Look at it before you use this.");
  expect(kept(way)).toEqual([]);
  // The page has the new mail by now, so the next question reads it.
  await expect(way.page.locator('.message')).toHaveCount(2);
  const next = hold(way);
  await press(way, 'Draft a reply');
  await isAsked(way, 2);
  const thread = way.one.store.mail(way.maya.id).byMessageId('late-1@made-up.example')[0]!;
  await way.caller.ask('newDraft', { in: { key: crypto.randomUUID(), mode: 'reply', mailbox: way.maya.id, thread: thread.thread, answers: thread.id, html: '<div>From my phone</div>' } });
  next();
  await expect(panel(way)).toContainText('You have a reply here already');
  await expect(panel(way)).not.toContainText('latest mail');
  expect(kept(way).map((one) => [one.by, (JSON.parse(one.body) as { html: string }).html])).toEqual([[null, '<div>From my phone</div>']]);
});

test('Stop ends the question at Deft too, and nothing becomes of it', async ({ way }) => {
  await begin(way);
  hold(way);
  await ask(way);
  await press(way, 'Draft a reply');
  await isAsked(way);
  await press(way, 'Stop');
  await expect(way.button('Draft a reply', panel(way))).toBeEnabled();
  await until(() => questions(way)[0]!.cut, 'Deft was not told');
  expect(kept(way)).toEqual([]);
});

test('a mailbox that is taken away while Defty writes: the panel goes with the mail', async ({ way }) => {
  const { one } = way;
  one.deft.defty.knows = true;
  await one.signIn('u_hanne');
  const hers = one.connect('u_hanne', 'hanne@studio.example');
  hers.box.deliver({ from: IVO, subject: 'The lease', messageId: 'lease-1@made-up.example', text: 'Shall we sign on Monday?' });
  await one.live(hers.id);
  one.share(hers.id, 'u_maya', 'reply');
  await begin(way);
  way.watch.quietly(/^(GET|POST) \/api\/threads\/.* 404$/);
  const go = hold(way);
  await ask(way, 'The lease');
  await press(way, 'Draft a reply');
  await isAsked(way);
  one.store.db.prepare('DELETE FROM access WHERE mailbox = ?').run(hers.id);
  one.deps.events.say({ is: 'mailbox-gone', id: hers.id }, { person: one.person('u_maya') });
  await expect(panel(way)).toHaveCount(0);
  go();
  await expect(way.toasts).toContainText(/You do not see .* any more/);
  expect(kept(way)).toEqual([]);
});

test('another provider, a switch that is off and a lost answer: in words, and nobody but the person asks again', async ({ way }) => {
  await begin(way);
  const { defty, behaviour } = way.one.deft;
  await ask(way);
  defty.place = { provider: 'OpenAI', to: 'place-2' };
  await press(way, 'What was agreed?');
  await expect(panel(way)).toContainText('Your workspace has changed its AI provider, so nothing was sent to it.');
  await expect(panel(way)).toContainText('goes to OpenAI, the AI provider of your workspace.');
  expect(questions(way)).toEqual([]);
  await press(way, 'Ask again');
  await expect(panel(way)).toContainText('Check it in the mail.');
  behaviour.loseToolAnswer = 'defty_write';
  await press(way, 'What was agreed?');
  await expect(panel(way)).toContainText('The answer was lost, and it may have cost something. Ask again?');
  await way.page.waitForTimeout(300);
  expect(questions(way)).toHaveLength(2);
  defty.answer = { code: 'PROVIDER_REFUSED', status: 402 };
  await press(way, 'Ask again');
  await expect(panel(way)).toContainText("Your workspace's AI provider refused the question (402). Its credit may be used up.");
  defty.on = false;
  await press(way, 'What was agreed?');
  await expect(panel(way)).toContainText('Asking Defty is switched off in your workspace. An owner or admin can turn it on in Deft, in Settings > AI.');
  // From then on it is not offered.
  await expect(way.button('Ask Defty')).toHaveCount(0);
  expect(outgoing(way, `Re: ${PAPER}`)).toBeUndefined();
});

test('somebody who is a guest by now hears that guests can not, and is not sent to Deft once more', async ({ way }) => {
  await begin(way);
  await ask(way);
  way.one.deft.people.find((one) => one.id === 'u_maya')!.role = 'guest';
  await press(way, 'Draft a reply');
  await expect(panel(way)).toContainText('Guests can not ask Defty. Ask a member of the workspace to do it.');
  expect([questions(way), new URL(way.page.url()).origin]).toEqual([[], way.url]);
});
