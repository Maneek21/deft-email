/** What a mail of ours on its way is doing, in the words of the page. A row of the list says it, and an assistant gets the same words. */
import type { SendState } from './types.ts';

export const STATE: Record<SendState, { row: string; wrong?: boolean }> = {
  held: { row: 'Goes out in a moment' }, scheduled: { row: 'Goes out later' }, queued: { row: 'Waits to go out' }, sending: { row: 'Sending' }, accepted: { row: 'Sent' },
  partly: { row: 'Not sent to everyone', wrong: true }, refused: { row: 'Not sent', wrong: true }, unsure: { row: 'Nobody can say whether this was sent', wrong: true }, 'on-hold': { row: 'Not sent, it waits for you', wrong: true },
};
