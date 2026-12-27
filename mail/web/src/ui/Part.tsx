/**
 * The page in parts. One that breaks, or that can not be loaded, says so in its own place with a way to try it again, and the rest goes on.
 * Without a line a part that was never needed is not here. After an update of the server the names of its files are others, and only a page that is loaded anew knows them.
 */
import { Component, lazy, Suspense, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { fetched } from '../data/client.ts';
import { mail, useMail } from '../lib/store.ts';

class NotHere extends Error {}
/** The looks of everything that comes after the first list. Asked for first, so that each part can say the last word on its own. */
const looks = () => import('../styles/later.css');
/** A sheet of looks that did not come is taken away again, or the browser would take it for loaded the next time. */
const dressed = async <M,>(load: () => Promise<M>): Promise<M> => {
  try { return (await Promise.all([looks(), fetched(load)]))[1]; } catch (error) {
    const [, sheet] = /CSS for (\S+)/.exec(String(error)) ?? [];
    if (sheet) document.querySelectorAll(`link[href$="${sheet}"]`).forEach((one) => one.remove());
    throw new NotHere();
  }
};
/** The server answers, and still this page does not get its parts: it has others by now. */
const isOld = async () => { try { return (await fetch(location.origin, { cache: 'no-store' })).ok; } catch { return false; } };

type Say = { missing: boolean; again: () => void; /** Tries it again without a press. */ later?: () => void };
/** `back`: where it has the whole screen. */
export const Broken = ({ missing, again, back }: Say & { back?: (() => void) | null }) => { const Title = back ? 'h1' : 'h2'; return <div className="empty broken" role="alert"><div><Title>{missing ? 'This part could not be loaded' : 'This part does not work right now'}</Title><p>{!missing ? 'Everything else goes on.' : mail.line.up ? 'Email may have been updated meanwhile.' : 'It is not on this device yet, and there is no connection.'}</p></div><span className="broken-do">{back && <button type="button" className="btn ghost small" onClick={back}>Back to the list</button>}<button type="button" className="btn secondary small" onClick={again}>Try again</button></span></div>; };
/** The same for a menu or a window, in its place over the page. */
export const BrokenWindow = ({ missing, again, onClose }: Say & { onClose: () => void }) => <div className="scrim"><div className="dialog" role="alertdialog" aria-label={missing ? 'This window could not be loaded' : 'This window does not work right now'}><div className="empty"><h2>{missing ? 'This window could not be loaded' : 'This window does not work right now'}</h2><span className="broken-do"><button type="button" className="btn ghost small" autoFocus onClick={onClose}>Close</button><button type="button" className="btn secondary small" onClick={again}>Try again</button></span></div></div></div>;

/** For what the page can do without for a moment, such as the messages at the foot: nothing stands in its place, and it is tried again by itself. */
export function Later({ later }: Say) { useEffect(() => { const one = setTimeout(() => later?.(), 4000); return () => clearTimeout(one); }, []); return null; } // eslint-disable-line react-hooks/exhaustive-deps

/** `on`: what is shown in it. With something else the part begins anew. */
export class Fence extends Component<{ on?: unknown; again?: () => void; say?: (it: Say) => ReactNode; children: ReactNode }, { wrong: Error | null; on: unknown }> {
  override state = { wrong: null as Error | null, on: this.props.on };
  static getDerivedStateFromError(wrong: Error) { return { wrong }; }
  static getDerivedStateFromProps({ on }: { on?: unknown }, state: { on: unknown }) { return on === state.on ? null : { wrong: null, on }; }
  override render() {
    const { wrong } = this.state, { say, again, children } = this.props;
    if (!wrong) return children;
    const it: Say = { missing: wrong instanceof NotHere, again: () => { again?.(); this.setState({ wrong: null }); } };
    return say ? say(it) : <Broken {...it} />;
  }
}

/** A part that is loaded when it is needed. `ahead` brings it before that, and says when it is here or does not come. */
export function part<M, P extends object>(load: () => Promise<M>, pick: (it: M) => ComponentType<P>, { wait = null, say }: { wait?: ReactNode; say?: (it: Say, props: P) => ReactNode } = {}) {
  let failed = false, pressed = false, ready: ComponentType<P> | null = null;
  const bring = async () => { ready = pick(await dressed(load)); return { default: ready }; };
  const make = () => lazy(async () => { try { return await bring(); } catch (error) { failed = true; if (pressed && await isOld()) location.reload(); throw error; } finally { pressed = false; } });
  let now = make();
  function Part({ on, ...props }: P & { on?: unknown }) {
    // When the line is back, or when something else is shown, it is worth a new try.
    const up = useMail((m) => m.line.up), [n, turn] = useState(0), key = `${String(on)} ${up} ${n}`, held = useRef<{ key: string; One: unknown } | null>(null);
    // What came once stays the same for as long as it stands here: somebody may be writing in it. Only one that failed is taken anew.
    if (!held.current || (failed && held.current.key !== key)) { if (failed) { failed = false; now = make(); } held.current = { key, One: ready ?? now }; }
    held.current.key = key;
    const One = held.current.One as ComponentType<object>;
    return <Fence on={key} {...(say ? { say: (it: Say) => say({ ...it, later: () => turn(n + 1) }, props as unknown as P) } : {})} again={() => { pressed = true; turn(n + 1); }}><Suspense fallback={wait}><One {...props} /></Suspense></Fence>;
  }
  // What is here already is drawn in the same moment. Whoever opens it is typing by then.
  return Object.assign(Part, { ahead: () => bring().then(() => {}, () => {}) });
}
