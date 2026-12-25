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
