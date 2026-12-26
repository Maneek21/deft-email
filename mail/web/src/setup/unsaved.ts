import { useEffect } from 'react';
import { set } from '../lib/store.ts';

/** Something in the settings was changed and is not saved: a notice that is pressed does not take it away. */
export const useUnsaved = (changed: boolean): void => useEffect(() => { if (!changed) return; set((s) => ({ unsaved: s.unsaved + 1 })); return () => set((s) => ({ unsaved: s.unsaved - 1 })); }, [changed]);
