/** The server came back from a backup. A file of its own, because that is rare. */
import { Trouble } from './client.ts';
import type { Mail } from './mail.ts';
import { restored as restored_ } from './saving.ts';
import { lose, noteBack } from './out.ts';
import { makes, many, sends } from './waiting.ts';

/**
 * The server came back from a backup. What waits here was meant for the server as it was, so it is dropped, and said so.
 * Writing the server does not have is kept as a new draft. Then everything is read again.
 */
export async function restored(m: Mail) {
  let { life } = m;
  try {
    const [me, { drafts }, open] = await Promise.all([m.askMe(), m.call('drafts'), m.open_()]);
    // Only what was pressed for the server as it was. A second answer that says the same comes too late to matter.
    const old = (one: { server: string }) => one.server !== me.server, dropped = m.waiting.filter(old), left = m.waiting.filter((one) => !old(one));
    if (life !== m.life) return;
    if (m.me?.server === me.server && !dropped.length && ![...m.drafts.all.values()].some((one) => one.unsaved && old(one))) { setTimeout(() => { if (life === m.life) void m.follow().catch(() => {}); }, m.wait(0)); return; }
    // What was for Deft may be there all the same: this server does not know of it any more, and nobody else says so.
    const things = dropped.filter(makes), mails = dropped.filter(sends).length, others = dropped.length - mails - things.length;
    // Answers that are still under way were given by the server as it was. Nobody waits for them any more.
    life = ++m.life; m.loading.clear(); m.running = new Set(); m.tries = { mail: 0, deft: 0 }; m.filling = false;
    clearTimeout(m.retry.mail); clearTimeout(m.retry.deft);
    m.waiting = left;
    m.forgetMail(); m.labelled.clear(); m.boxes.clear(); m.uploads.restart();
    m.me = null; m.event = null;
    const copy = m.copy;
    void copy?.dropWaiting(...dropped.filter((one) => !makes(one)).map((one) => one.n));
    for (const one of dropped) if (makes(one)) lose(m, one, { text: 'The server was set back to an earlier copy, so nobody knows whether this was saved in Deft.', fix: null }); else { noteBack(m, one); m.tell_(one.n, null); }
    const forgotten = copy?.forgetMail();
    m.me = me;
    const kept = restored_(m.drafts, new Set(dropped.flatMap((one) => (one.what.is === 'send' ? [one.what.draft] : []))), drafts, open, me.from ?? null);
    await forgotten;
    if (life !== m.life) return;
    m.take(me);
    const lost = [mails && `${many(mails, 'message')} that waited to be sent did not go`, others && `${many(others, 'change')} you made ${others === 1 ? 'was' : 'were'} not done`].filter(Boolean).join(', and '), unsure = things.length ? `Nobody knows whether ${many(things.length, 'thing')} for Deft ${things.length === 1 ? 'was' : 'were'} saved: look beside ${things.length === 1 ? 'its thread' : 'their threads'}. ` : '';
    const said = `${lost ? `${lost[0]!.toUpperCase()}${lost.slice(1)}. ` : ''}${unsure}`;
    m.onRestored({ not: dropped.flatMap((one) => (one.what.is === 'act' ? [one.what.id] : [])), lost: said, kept, text: `${said}${kept ? `${kept === 1 ? 'What you were writing is' : `${kept} things you were writing are`} kept in Drafts. It may have gone out already, so look in Sent before you send it.` : said ? 'Look at your mail and do it again.' : 'What happened in the last hours before that may be missing.'}` });
    m.drafts.saveAll();
    if (m.current) { void m.fetchThread(m.current); void m.beside(m.current); }
    await m.follow();
  } catch {
    // The line was cut in the middle. Nothing was changed here yet.
    if (life === m.life) setTimeout(() => { if (life === m.life) void m.restored(); }, m.wait(2));
  } finally {
    m.restoring = false;
    // What was pressed on the server as it is now waited for m.
    if (life === m.life) void m.run();
  }
}
