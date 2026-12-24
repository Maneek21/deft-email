/** Keeps the mailbox files like the mailboxes at the providers. Not built yet. */
import type { Deps } from '../http.ts';

/** Begins the work in the background. What it returns ends it. */
export const start = (_deps: Deps): (() => Promise<void>) => async () => {};

/** Take this line away with the first real version: until then `npm run dev` fills the mailboxes itself. */
export const notBuilt = true;
