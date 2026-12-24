import { createRoot } from 'react-dom/client';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/controls.css';
import './styles/mail.css';
import { params, set } from './lib/store';
import { importMail, show } from './lib/actions';
import { App } from './ui/App';

document.documentElement.className = (params.get('theme') ?? '') === 'dark' ? 'dark' : 'light';
createRoot(document.getElementById('root')!).render(<App />);
// A link may name a state to show: ?thread=home, ?state=offline, ?rows=5000 and so on. README.md lists them.
if (params.get('state') === 'syncing') importMail();
const thread = params.get('thread');
if (thread) { set({ box: 'all' }); show(thread, true); }
