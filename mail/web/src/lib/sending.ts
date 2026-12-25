/** What a row of the list says about a mail of ours on its way. The list needs these words before anything of a thread is loaded. */
import type { SendState } from '../../../shared/types.ts';

export const STATE: Record<SendState, { row: string; wrong?: boolean }> = {
  held: { row: 'Goes out in a moment' }, scheduled: { row: 'Goes out later' }, queued: { row: 'Waits to go out' }, sending: { row: 'Sending' }, accepted: { row: 'Sent' },
  partly: { row: 'Not sent to everyone', wrong: true }, refused: { row: 'Not sent', wrong: true }, unsure: { row: 'Nobody can say whether this was sent', wrong: true }, 'on-hold': { row: 'Not sent, it waits for you', wrong: true },
};
