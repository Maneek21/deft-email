/** Finds in Deft by a name what the list on the page may lack. */
import { useEffect, useState } from 'react';
import { Trouble } from '../data/client.ts';
import type { In, Out } from '../data/routes.ts';
import { mail, noLine, useMail } from '../lib/store.ts';
import { askPlaces } from './allow.ts';

/** What Deft offers, as it is when a card or the panel of Defty opens. Whoever goes to Deft for a project or a permission finds it here when they come back. */
export const usePlaces = () => useEffect(() => { const look = () => void askPlaces(); look(); addEventListener('focus', look); return () => removeEventListener('focus', look); }, []);

/** While Deft or the line is away it is asked again after so long, until there is an answer. */
const AGAIN = 3000;
/** Asks a moment after the last letter. `away`: nobody could be asked, in words, so what is not found may be there all the same. `again`: it is asked once more by itself. */
export function useLook(query: string, given: (query: string) => In<'places'>, take: (found: Out<'places'>) => void): { busy: boolean; away: string | null; again: boolean } {
  const [is, setIs] = useState({ query: '', away: false, again: false }), up = useMail((m) => m.line.up), why = useMail(noLine);
  useEffect(() => {
    if (!query) return;
    let mine = true, timer: ReturnType<typeof setTimeout>;
    const look = () => void mail.call('places', { in: given(query) }).then((one) => { if (mine) take(one); return one.away; }, (error: unknown) => { if (!(error instanceof Trouble)) throw error; return error.passing || 'for good'; })
      // A clear no stays one, however often it is asked.
      .then((away) => { if (!mine) return; setIs({ query, away: away !== false, again: away === true }); if (away === true) timer = setTimeout(look, AGAIN); });
    timer = setTimeout(look, 250);
    return () => { mine = false; clearTimeout(timer); };
  }, [query]);
  return { busy: query !== '' && is.query !== query, away: query !== '' && is.query === query && is.away ? (up ? is.again ? 'Deft cannot be reached right now' : 'Deft did not say' : why) : null, again: is.again };
}
