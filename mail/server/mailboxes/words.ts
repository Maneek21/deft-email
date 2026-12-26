import { Refusal } from '../http.ts';
import { SignedOut, SlowDown } from '../providers/provider.ts';

/** The mail server's no, for the person who sits there. */
export function inWords(error: unknown): unknown {
  if (error instanceof Refusal) return error;
  if (error instanceof SignedOut) return new Refusal(400, 'signed-out', error.text, error.fix);
  if (error instanceof SlowDown) return new Refusal(503, 'mailbox-busy', 'The mail server asks us to wait a little.', 'Try again in a minute.');
  const { text, fix, code, name } = error as { text?: unknown; fix?: unknown; code?: unknown; name?: unknown };
  if (name === 'TimeoutError') return new Refusal(504, 'mailbox-away', 'The mail server did not answer in time.', 'Check the names of the servers, or try again in a minute.');
  return typeof text === 'string' ? new Refusal(400, typeof code === 'string' ? code : 'mailbox-away', text, typeof fix === 'string' ? fix : null) : error;
}
