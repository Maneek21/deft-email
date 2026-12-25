import { get, isPhone, set } from '../lib/store.ts';

/** Enter was pressed in the search field, or the arrow down (`open: false`), before there was an answer to the words in it. The first hit opens when that answer is there, and one for other words or from another place never does. */
export const enter = { wants: null as { text: string; box: string | null; open: boolean } | null };
/** The keyboard left a field with nothing in it: beside the thread the search goes with it, but not on the way to the help under the field. */
export const leave = () => { if (get().search === '' && !isPhone()) setTimeout(() => { if (get().search === '' && !document.activeElement?.closest('.search, .search-help')) set({ search: null }); }, 150); };
