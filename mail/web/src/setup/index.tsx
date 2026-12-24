/** The place of the settings and of connecting a mailbox. Another session builds them here; see "Clean places" in web/README.md. */
import type { State } from '../lib/store.ts';

export function Setup({ what }: { what: Exclude<State['setup'], null> }) {
  const [title, text] = what === 'settings' ? ['Settings', 'The settings are not built yet.'] : what === 'connect' ? ['Bring in your mail', 'Connecting a mailbox is not built yet.'] : ['Sign in to your mailbox again', 'Signing in to a mailbox is not built yet.'];
  return <div className="first-run"><div className="first-box"><h1 className="page-title">{title}</h1><p className="lede">{text}</p></div></div>;
}
