/**
 * A day of work: eight hours of a made-up clock, in steps of five minutes. 120 mails come and 40 answers go, the line breaks three times, the server is started anew once, and the browser sleeps twice.
 * At the end the page, the server and the mailbox say the same, every answer has left once, and the page has not grown.
 */
import { BEA, expect, IVO, OSCAR, test, until } from './hands.ts';

const STEP = 5 * 60_000, STEPS = 96, HOUR = 12, MAILS = 120, ANSWERS = 40;
/** From this step on, for so many steps. */
const within = (step: number, spans: [number, number][]) => spans.some(([from, many]) => step >= from && step < from + many);
const ASLEEP: [number, number][] = [[28, 9], [62, 9]], NO_LINE: [number, number][] = [[18, 2], [50, 1], [80, 2]], RESTART = 42;
type Now = { place: string; starred: boolean; /** Opened by the person. The page also opens the next one by itself, so of the others nobody can say it here. */ read: boolean };

test('a day of work', async ({ way, hand }) => {
  test.skip(hand !== 'mouse', 'one day is enough');
  test.setTimeout(300_000);
  const { page, one } = way, context = page.context(), cdp = await context.newCDPSession(page), box = way.maya.box;
  // While the server starts anew and the line is cut, the page says so by itself.
  way.watch.quietly(/ (502|503)$/);
  await page.clock.install({ time: one.now() });
  await way.load();
  const size = async () => { for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage'); return (await cdp.send('Runtime.getHeapUsage') as { usedSize: number }).usedSize / 1024 / 1024; };
  const all = new Map<string, Now>(), answered: string[] = [], name = (n: number) => `Letter ${String(n).padStart(3, '0')}`, id = (n: number) => `day-${n}@made-up.example`;
  const come = () => { const n = all.size + 1; box.deliver({ from: [BEA, OSCAR, IVO][n % 3]!, subject: name(n), text: `This is letter ${n}. ${'Some words that make it a letter. '.repeat(12)}`, messageId: id(n), at: one.now() }); all.set(name(n), { place: 'inbox', starred: false, read: false }); };
  /** Opens it, and stays long enough to have read it. */
  const look = async (subject: string, state: Now) => { await way.open(subject); await page.clock.runFor(1200); state.read = true; };
  let first = 0, awake = 0, slept = 0, seen = 0;
  for (let step = 0; step < STEPS; step++) {
    if (step === HOUR) first = await size();
    way.later(STEP);
    come();
    if (step % 4 === 0) come();
    const newest = name(all.size);
    if (within(step, ASLEEP)) { if (!slept++) await cdp.send('Page.setWebLifecycleState', { state: 'frozen' }); continue; }
    if (slept) { await cdp.send('Page.setWebLifecycleState', { state: 'active' }); await page.clock.fastForward(slept * STEP); slept = 0; }
    await page.clock.fastForward(STEP);
    const down = within(step, NO_LINE), what = awake++;
    if (!down) await context.setOffline(false);
    // New mail is there without a press.
    if (!down) await expect(way.row(newest)).toBeVisible({ timeout: 15_000 });
    if (down) await context.setOffline(true);
    // Without a line one goes on with the newest mail that is there.
    if (!down) seen = all.size;
    const [subject, state] = [...all].slice(0, seen).findLast(([, one]) => one.place === 'inbox')!;
    if (step === RESTART) await one.restart();
    if ((what % 2 === 0 || step === STEPS - 1) && answered.length < ANSWERS) {
      await look(subject, state);
      await way.write('reply');
      await way.say(`The answer to ${subject}.`);
      await way.send();
      // Now and then something was forgotten, and it is taken back at once.
      if (!down && answered.length % 10 === 3) {
        // The time to take it back begins when the server has it on its disk, and a busy test machine can need some seconds for that.
        await expect(way.toasts.getByRole('button', { name: 'Undo' }).last()).toBeVisible({ timeout: 15_000 });
        await way.undo();
        await expect(way.editor).toBeFocused();
        await page.keyboard.press('ControlOrMeta+End');
        await way.say(' And one more thing.');
        await way.send();
      }
      answered.push(subject);
      if (answered.length % 3 === 0) { await way.act('archive'); state.place = 'archive'; }
    } else {
      await look(subject, state);
      const kind = what % 10;
      if (kind === 1 || kind === 5) { await way.act('archive'); state.place = 'archive'; }
      if (kind === 3) { await way.act('star'); state.starred = true; }
      if (kind === 7) { await way.act('bin'); state.place = 'bin'; }
      if (kind === 9) { await way.act('archive'); await way.undo(); await expect(way.row(subject)).toBeVisible(); }
    }
  }
  expect([all.size, answered.length]).toEqual([MAILS, ANSWERS]);
  await context.setOffline(false);
  await page.clock.fastForward(STEP);
  way.later(STEP);
  await until(() => way.went.length >= ANSWERS, `only ${way.went.length} answers left: ${JSON.stringify(one.store.db.prepare("SELECT subject, state, hold, text FROM outgoing WHERE closed_at IS NULL AND state <> 'accepted'").all())}`, 30_000);
  // Every answer once, to the one who wrote.
  expect(way.went.map((mail) => /^Subject: Re: (.*?)\r?$/m.exec(Buffer.from(mail.wire).toString())![1]).sort()).toEqual([...answered].sort());
  // What the person did is what lies at the provider.
  const there = () => box.mails().filter((mail) => mail.messageId?.startsWith('day-')).map((mail) => { const subject = name(Number(/\d+/.exec(mail.messageId!)![0])), { read } = all.get(subject)!; return `${subject} ${mail.place}${mail.starred ? ' starred' : ''}${read ? mail.unread ? ' unread' : ' read' : ''}`; }).sort();
  const wanted = [...all].map(([subject, one]) => `${subject} ${one.place}${one.starred ? ' starred' : ''}${one.read ? ' read' : ''}`).sort();
  await until(() => String(there()) === String(wanted), '', 20_000).catch(() => { expect(there()).toEqual(wanted); });
  expect(box.mails().filter((mail) => mail.place === 'sent').length).toBe(ANSWERS);
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  const last = await size();
  console.log(`The page took ${first.toFixed(1)} MB after the first hour and ${last.toFixed(1)} MB at the end of the day.`);
  expect(last).toBeLessThan(first * 1.5);
});
