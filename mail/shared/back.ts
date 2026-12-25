/** The way back to a mail that stands in what came out of it in Deft. The page shows it, and the server puts it there and looks for it. */

/** A short mark of one press, out of its key. It is in the way back, so that a thing whose answer was lost can be found again by it. */
export const markOf = (key: string): string => key.replace(/[^0-9a-f]/gi, '').slice(0, 12).toLowerCase();
/** Where a thread opens. With a key, it carries the mark of that press. */
export const backTo = (site: string, thread: string, key: string): string => `${site}/t/${encodeURIComponent(thread)}?press=${markOf(key)}`;
/** Whether a text has the way back of this press in it. */
export const hasMark = (text: string | null | undefined, mark: string): boolean => new RegExp(`[?&]press=${mark}(?![0-9a-f])`, 'i').test(text ?? '');
