/** What Deft's page does around the frame, as FRAME.md says. The whole of it, with the page in between and two names with certificates, is in test/e2e/inside. */
const query = new URLSearchParams(location.search), email = query.get('email')!;
type Now = { person: string; workspace: string; look: 'light' | 'dark'; shown: boolean };
let now: Now = { person: query.get('person') ?? 'ines', workspace: 'saltmarsh', look: 'light', shown: true };
const heard: { say: string }[] = [], frame = document.createElement('iframe');
frame.title = 'Email'; frame.src = `${email}/stand-in.html?deft=${encodeURIComponent(location.origin)}&${query.get('more') ?? ''}`;
const say = (words: object) => frame.contentWindow!.postMessage({ is: 'deft', v: 1, ...words }, email);
addEventListener('message', ({ origin, source, data }: MessageEvent<{ is?: string; v?: number; say: string }>) => {
  if (origin !== email || source !== frame.contentWindow || data.is !== 'deft-app' || data.v !== 1) return;
  heard.push(data);
  if (data.say === 'ready' && !query.has('silent')) say({ say: 'now', ...now });
});
Object.assign(window, { heard, say, turn: (next: Partial<Now>) => { now = { ...now, ...next }; say({ say: 'now', ...now }); } });
document.body.append(frame);
