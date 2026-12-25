/** Enter was pressed in the search field, or the arrow down (`open: false`), before there was an answer to the words in it. The first hit opens when that answer is there, and one for other words never does. */
export const enter = { wants: null as { text: string; open: boolean } | null };
