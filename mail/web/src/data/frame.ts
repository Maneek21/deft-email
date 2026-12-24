/** Inside a frame in Deft. The words between the two pages are written down in `mail/web/FRAME.md`. */
export type Now = { person: string; workspace: string } | null;
type Heard = { app?: unknown; is?: unknown; person?: unknown; workspace?: unknown; code?: unknown; state?: unknown; text?: unknown };
export type Windows = { self: Pick<Window, 'addEventListener' | 'removeEventListener'>; parent: Pick<Window, 'postMessage'> };

const APP = 'deft-email', PATIENCE = 10_000, AGAIN = 400;

export class Parent {
  /** The one address that is asked and listened to. */
  readonly deft: string;
  /** Deft says who is there: as an answer, and by itself when it changes. */
  onNow: (now: Now) => void = () => {};
  private readonly windows: Windows;
  private code: { state: string; done: (code: string | null) => void } | null = null;
  private heard = false;

  constructor(deft: string, windows: Windows) { this.deft = deft; this.windows = windows; windows.self.addEventListener('message', this.hear as EventListener); }
  close() { this.windows.self.removeEventListener('message', this.hear as EventListener); }
  private say(message: Record<string, unknown>) { this.windows.parent.postMessage({ app: APP, v: 1, ...message }, this.deft); }
  private hear = (event: MessageEvent) => {
    if (event.origin !== this.deft || event.source !== (this.windows.parent as unknown)) return;
    const said = event.data as Heard | null;
    if (typeof said !== 'object' || said?.app !== APP) return;
    if (said.is === 'now') {
      this.heard = true;
      this.onNow(typeof said.person === 'string' && typeof said.workspace === 'string' ? { person: said.person, workspace: said.workspace } : null);
    }
    if (this.code && said.is === 'code' && said.state === this.code.state && typeof said.code === 'string') { this.code.done(said.code); this.code = null; }
    if (this.code && said.is === 'no-code') { this.code.done(null); this.code = null; }
  };
  /** Asks until Deft answers. False when it does not. */
  async who(patience = PATIENCE): Promise<boolean> {
    for (let waited = 0; !this.heard && waited < patience; waited += AGAIN) { this.say({ is: 'who' }); await new Promise((go) => setTimeout(go, waited ? AGAIN : 60)); }
    return this.heard;
  }
  /** One code, used once, for the sign-in that `url` begins. */
  signIn(url: string, state: string, patience = PATIENCE): Promise<string | null> {
    return new Promise((done) => {
      this.code?.done(null);
      this.code = { state, done };
      this.say({ is: 'sign-in', url });
      setTimeout(() => { if (this.code?.state === state) { this.code = null; done(null); } }, patience);
    });
  }
}
