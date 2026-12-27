/** Why something that was pressed did not happen. "It tries again by itself" is true for what the page reads, and for presses that wait in the queue. Of a press in a window nothing is tried again, so whoever pressed is asked to. */
import { Trouble } from '../data/client.ts';

export const whatToDo = (fix: string | null): string => (fix ?? '').replace(/It tries again by itself\./, (_, at: number) => (at ? 'Then try again.' : 'Try again in a moment.'));
/** In one line. What is no answer of Email is a fault of the page, and goes on. */
export const why = (error: unknown): string => { if (!(error instanceof Trouble)) throw error; return `${error.text} ${whatToDo(error.fix)}`.trim(); };
