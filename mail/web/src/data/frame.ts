/** What Email and the page of Deft around it say to each other. It is written down in `mail/web/FRAME.md`. */
import type { Names } from './names.ts';

export type Now = Names & { look: 'light' | 'dark'; /** False while Deft shows something else and keeps the frame out of sight. */ shown: boolean };
/** A kind of thing in Deft. Deft makes the address itself. `drive` is the place where all files are. */
export type What = 'task' | 'page' | 'file' | 'event' | 'drive';
type Said = { say: 'ready' | 'own' | 'gone' } | { say: 'open'; what: What; id?: string };
/** `top`: the page of Deft. Between it and this one stands another page, which says nothing. */
export type Windows = { self: Pick<Window, 'addEventListener' | 'removeEventListener'>; top: Pick<Window, 'postMessage'> };

const ID = /^[\w-]{1,200}$/;
/** Only what has exactly one of the two shapes counts. */
function read(data: unknown): Now | 'out' | null {
  if (typeof data !== 'object' || data === null) return null;
  const { is, v, say, person, workspace, look, shown } = data as Record<string, unknown>, names = Object.keys(data).sort().join(' ');
  if (is !== 'deft' || v !== 1) return null;
  if (say === 'out') return names === 'is say v' ? 'out' : null;
  if (say !== 'now' || names !== 'is look person say shown v workspace') return null;
  return typeof person === 'string' && ID.test(person) && typeof workspace === 'string' && ID.test(workspace) && (look === 'light' || look === 'dark') && typeof shown === 'boolean' ? { person, workspace, look, shown } : null;
}

export class Frame {
  onNow: (now: Now) => void = () => {};
  /** The person has pressed "Sign out" in Deft. */
  onOut: () => void = () => {};
  /** The one address that is spoken to and listened to. */
  private readonly deft: string; private readonly windows: Windows;
  constructor(deft: string, windows: Windows) { this.deft = deft; this.windows = windows; windows.self.addEventListener('message', this.hear as EventListener); }
  close() { this.windows.self.removeEventListener('message', this.hear as EventListener); }
  say(words: Said) { this.windows.top.postMessage({ is: 'deft-app', v: 1, ...words }, this.deft); }
  private hear = (event: MessageEvent) => {
    if (event.origin !== this.deft || event.source !== (this.windows.top as unknown)) return;
    const said = read(event.data);
    if (said === 'out') this.onOut(); else if (said) this.onNow(said);
  };
}
/** The one this page stands in, for whoever wants to open something in Deft. */
export const around: { frame: Frame | null } = { frame: null };
