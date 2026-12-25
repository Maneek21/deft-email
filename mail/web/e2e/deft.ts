/** What Deft's page does around the frame, as FRAME.md says. */
const query = new URLSearchParams(location.search), email = query.get('email')!, app = 'deft-email';
let now: { person: string; workspace: string } | null = { person: query.get('person') ?? 'ines', workspace: 'saltmarsh' };
const frame = document.createElement('iframe');
frame.title = 'Email'; frame.src = `${email}/stand-in.html?deft=${encodeURIComponent(location.origin)}&${query.get('more') ?? ''}`;
const say = (message: object) => frame.contentWindow!.postMessage({ app, v: 1, ...message }, email), tell = () => say({ is: 'now', person: now?.person ?? null, workspace: now?.workspace ?? null });
addEventListener('message', (event: MessageEvent<{ app?: string; is?: string; url?: string }>) => {
  if (event.origin !== email || event.source !== frame.contentWindow || event.data.app !== app) return;
  if (event.data.is === 'who' && !query.has('silent')) tell();
  if (event.data.is === 'sign-in') { const url = new URL(event.data.url!); if (url.origin === location.origin) say({ is: 'code', code: url.searchParams.get('code'), state: url.searchParams.get('state') }); }
});
Object.assign(window, { turn: (next: typeof now) => { now = next; tell(); } });
document.body.append(frame);
