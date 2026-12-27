/** A field beside a thread that this browser keeps with every letter, as one text in all of its windows: a private note, or a question to Defty. */
import { useEffect, useState } from 'react';
import { NOTES } from '../data/session.ts';
import { mail, useMail } from '../lib/store.ts';
import { tell } from '../setup/unsaved.ts';
import { hear, heard, noting } from './notes.ts';

// Also when no such field is on the screen.
addEventListener('storage', ({ key, oldValue, newValue }) => { if (key === NOTES) heard(mail, oldValue, newValue); });

/** `stays`: what was seen to in another window goes on standing here, as it does in the window where it was seen to. */
export function useBegun(name: string, stays = false): [text: string, write: (next: string) => void] {
  const [text, setText] = useState(() => hear(mail).get(name) ?? ''), back = useMail((m) => m.begun().get(name) ?? '');
  // What was not taken comes back into the field, and so does what was typed in another window. Spaces alone are kept nowhere.
  useEffect(() => { setText((now) => (back || (now.trim() && !stays) ? back : now)); }, [back, stays]);
  return [text, (next) => { setText(noting(mail, name, next)); tell(); }];
}
