/** A field beside a thread that this browser keeps with every letter, as one text in all of its windows: a private note, or a question to Defty. */
import { useEffect, useState } from 'react';
import { NOTES } from '../data/session.ts';
import { mail, useMail } from '../lib/store.ts';
import { tell } from '../setup/unsaved.ts';
import { hear, noting } from './notes.ts';

/** `stays`: what was seen to in another window goes on standing here, as it does in the window where it was seen to. */
export function useBegun(name: string, stays = false): [text: string, write: (next: string) => void] {
  const [text, setText] = useState(() => hear(mail).get(name) ?? ''), back = useMail((m) => m.begun().get(name) ?? '');
  useEffect(() => { const heard = ({ key }: StorageEvent) => { if (key === NOTES) { hear(mail); mail.changed(); } }; addEventListener('storage', heard); return () => removeEventListener('storage', heard); }, []);
  // What was not taken comes back into the field, and so does what was typed in another window. Spaces alone are kept nowhere.
  useEffect(() => { setText((now) => (back || (now.trim() && !stays) ? back : now)); }, [back, stays]);
  return [text, (next) => { setText(noting(mail, name, next)); tell(); }];
}
