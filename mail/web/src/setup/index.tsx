/** Settings, and connecting a mailbox. They come after the first list, and are there when they are asked for. */
import { useMail, type State } from '../lib/store.ts';
import { part } from '../ui/Part.tsx';

const wait = <div className="first-run"><div className="first-box center" role="status"><span className="ring big" aria-hidden="true" /><span className="sr-only">Opening</span></div></div>;
const Settings = part(() => import('./Settings.tsx'), (it) => it.Settings, { wait }), Connect = part(() => import('./Connect.tsx'), (it) => it.Connect, { wait });
export const bringSetup = () => { Settings.ahead(); Connect.ahead(); };
export function Setup({ what }: { what: Exclude<State['setup'], null> }) {
  const box = useMail((m) => (typeof what === 'object' ? m.mailbox(what.reconnect) : undefined));
  return what === 'connect' ? <Connect key="new" /> : typeof what === 'object' && box ? <Connect key={box.id} again={box} /> : <Settings at={what === 'settings' || typeof what === 'object' ? null : `set-${what}`} />;
}
