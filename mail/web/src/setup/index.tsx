/** Settings, and connecting a mailbox. They come when they are asked for, not with the first load. */
import { lazy, Suspense } from 'react';
import { useMail, type State } from '../lib/store.ts';

const Settings = lazy(async () => ({ default: (await import('./Settings.tsx')).Settings })), Connect = lazy(async () => ({ default: (await import('./Connect.tsx')).Connect }));
export function Setup({ what }: { what: Exclude<State['setup'], null> }) {
  const box = useMail((m) => (typeof what === 'object' ? m.mailbox(what.reconnect) : undefined));
  return <Suspense fallback={<div className="first-run"><div className="first-box center" role="status"><span className="ring big" aria-hidden="true" /><span className="sr-only">Opening</span></div></div>}>
    {what === 'settings' ? <Settings /> : what === 'connect' ? <Connect key="new" /> : box ? <Connect key={box.id} again={box} /> : <Settings />}</Suspense>;
}
