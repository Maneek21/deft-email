/** What is done with files that a person adds, and what brings them to the server. It works on the fields of `Uploads`, and is loaded when the first picture is there. */
import { Trouble } from './client.ts';
import { FILE_MOST, type Uploads } from './uploads.ts';

/** Adds files to a draft. Gives back a name for each, in order. */
export function addFiles(u: Uploads, draft: string, files: readonly File[], inline = false): string[] {
  const ids = files.map((file) => {
    const id = `up-${crypto.randomUUID()}`, big = file.size > FILE_MOST;
    if (inline && !big) u.show(draft, id, file);
    // A name can be empty for a picture out of the clipboard.
    u.put({ id, draft: u.host.now(draft), name: file.name || 'picture.png', type: file.type, size: file.size, inline, bytes: file, state: big ? 'failed' : 'waiting', sent: 0, problem: big ? `${file.name} is ${Math.round(file.size / 1024 / 1024)} MB. One file can have ${FILE_MOST / 1024 / 1024} MB. Put it online and send a link.` : null, by: u.host.tab }, !big);
    return id;
  });
  u.run();
  return ids;
}
export function cancelFile(u: Uploads, id: string) { u.take(id); u.over.add(id); u.host.forget([id]); u.changed(); u.run(); }
export function fileAgain(u: Uploads, id: string) { const one = u.all.get(id); if (!one || one.size > FILE_MOST) return; u.tries.delete(id); clearTimeout(u.pauses.get(id)); u.pauses.delete(id); u.put({ ...one, state: 'waiting', sent: 0, problem: null }); u.run(); }
/** Before a draft goes out: waits until all of its files are up. */
export async function filesReady(u: Uploads, draft: string): Promise<void> {
  for (;;) {
    const mine = u.of(draft), bad = mine.find((one) => one.state === 'failed');
    if (!mine.length) return;
    if (bad) throw new Trouble('file-failed', `Not sent. ${bad.name} is not up.`, 'Try it again, or take it out.', 409);
    if (!u.host.up()) throw new Trouble('offline', 'Email could not be reached.', 'Check your connection. It tries again by itself.');
    u.run();
    await new Promise<void>((go) => u.waiting.push(go));
  }
}

const TRIES = 3;
/** One file goes up and becomes a part of its draft. It belongs to `Uploads` and works on its fields. `stop`: whoever takes the file out, or its draft, says so with it. */
export async function bringUp(u: Uploads, id: string, stop: AbortController): Promise<void> {
  const here = () => (u.going.get(id) === stop ? u.all.get(id) : undefined);
  if (!here()) return;
  const { name, bytes } = here()!;
  try {
    // The tab it was added in brings it up while it is open. It can have done so by now, or the person took it out there.
    const is = here()!.by === u.host.tab || u.loose.has(id) ? 'here' : await u.host.still(here()!);
    if (is !== 'here') {
      const now = here();
      if (now && is === 'gone') { u.take(id); u.changed(); }
      if (now && is === 'busy') { u.going.delete(id); u.pauses.set(id, setTimeout(() => { u.pauses.delete(id); u.run(); }, u.host.wait(1))); u.put({ ...now, state: 'waiting' }, false); }
      return;
    }
    const one = here(), at = one && await u.host.draft(one.draft);
    if (!here()) return;
    if (at === null || at === undefined) { u.forget(here()!.draft); return; }
    // A file that was moved or changed since it was chosen would look like a line that was cut.
    try { await bytes.slice(0, 1).arrayBuffer(); } catch { throw new Trouble('unreadable', `${name} can not be read any more.`, 'Take it out and choose it again.', 409); }
    let shown = 0;
    const file = await u.host.send(at, { name, bytes }, stop.signal, (sent) => {
      const now = here();
      // Not for every packet: a few steps are enough to see that it moves.
      if (now && (sent - shown > now.size / 40 || sent >= now.size)) { shown = sent; u.put({ ...now, sent: Math.min(sent, now.size) }, false); }
    });
    const up = here();
    if (!up || !u.host.has(up.draft)) return;
    u.names.set(id, file.id);
    const url = u.urls.get(id);
    if (url) u.urls.set(file.id, url);
    u.take(id);
    u.host.arrived(up.draft, id, { ...file, inline: up.inline || file.inline });
    u.host.forget([id]);
    u.changed();
  } catch (error) {
    const one = here();
    if (!one) return;
    if (!(error instanceof Trouble)) throw error;
    u.going.delete(id);
    // Sent or deleted somewhere else since: the file goes into the draft that is begun anew.
    if ((error.code === 'gone-out' || error.status === 404) && !u.tries.has(id)) { u.tries.set(id, 1); u.host.anew(one.draft); u.put({ ...one, state: 'waiting', sent: 0 }); return; }
    const unasked = error.silent || error.code === 'not-loaded', count = unasked ? u.cuts : u.tries, n = (count.get(id) ?? 0) + 1;
    if (error.passing && (unasked || n < TRIES)) {
      // Without a line it waits, and so it does while a part of this page does not come: nobody was asked. A server that answers but cannot take it now is asked again a few times.
      count.set(id, n);
      u.pauses.set(id, setTimeout(() => { u.pauses.delete(id); u.run(); }, u.host.wait(n)));
      u.put({ ...one, state: 'waiting', sent: 0 });
    } else { u.tries.delete(id); u.put({ ...one, state: 'failed', sent: 0, problem: [error.text, error.fix].filter(Boolean).join(' ') }); }
  } finally { if (u.going.get(id) === stop) u.going.delete(id); u.run(); }
}

/** Sends a file and says how much of it has left. When nothing moves for a minute, the line counts as cut. */
const QUIET = 60_000;
export const upload = (url: string, init: RequestInit, sent: (bytes: number) => void): Promise<Response> => new Promise((done, fail) => {
  const ask = new window.XMLHttpRequest(), signal = init.signal;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  const over = () => { clearTimeout(quiet); signal?.removeEventListener('abort', stop); }, stop = () => ask.abort(), move = () => { clearTimeout(quiet); quiet = setTimeout(stop, QUIET); };
  if (signal?.aborted) return fail(signal.reason as Error);
  signal?.addEventListener('abort', stop);
  ask.open(init.method ?? 'POST', url);
  for (const [name, value] of Object.entries(init.headers as Record<string, string>)) ask.setRequestHeader(name, value);
  ask.upload.onprogress = (event) => { move(); sent(event.loaded); };
  ask.onload = () => { over(); done(new Response(ask.responseText || null, { status: ask.status, headers: { 'content-type': ask.getResponseHeader('content-type') ?? '' } })); };
  ask.onerror = ask.onabort = () => { over(); fail(new TypeError('Failed to fetch')); };
  move();
  ask.send(init.body as Blob);
});
