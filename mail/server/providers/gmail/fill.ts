/**
 * The mailbox from the newest backwards. The first page comes out of one short list, so that a screen fills in seconds. For the next one all ids are listed, which costs very little, and from then on
 * the cursor is the last mails that were given: whatever comes or goes meanwhile, the next page begins right behind them. What came since the filling began is told by `changes`, whose point is older than the first page.
 */
import type { Ref, RemoteMessage } from '../provider.ts';
import type { Api } from './api.ts';
import { everything, isFull, list, several } from './mails.ts';

/** A page ends after so long, so that what people do gets its turn between two pages. */
const LONG = 8000, FIRST = 500, MARKS = 20;

export class Fill {
  readonly #api: Api;
  /** Everything that was there when it was listed. Listed again after a restart. */
  #ids: string[] | null = null;
  constructor(api: Api) { this.#api = api; }

  async page(cursor: string | null, limit: number, signal: AbortSignal): Promise<{ messages: RemoteMessage[]; cursor: string | null; total: number | null; later: Ref[] }> {
    const api = this.#api, began = api.time.now(), most = Math.max(1, limit);
    let ids = this.#ids, total: number;
    if (cursor === null) {
      ids = await list(api, { maxResults: FIRST }, 'person', signal, FIRST);
      ({ messagesTotal: total } = await api.ask<{ messagesTotal: number }>({ is: 'profile', path: 'profile' }, 'person', signal));
      this.#ids = null;
    } else { ids ??= this.#ids = await everything(api, 'fill', signal); total = ids.length; }

    const marks = new Set(cursor?.split(',')), from = marks.size ? ids.findLastIndex((id) => marks.has(id)) + 1 : 0, wanted = ids.slice(from, from + most);
    const { messages, done, later } = await several(api, wanted, 'fill', signal, (_, bytes) => isFull(bytes) || api.time.now() - began > LONG);
    const at = from + done, over = at >= ids.length && (cursor !== null || ids.length < FIRST);
    if (over) this.#ids = null;
    return { messages: messages.sort((a, b) => b.at - a.at), cursor: over || !ids.length ? null : ids.slice(Math.max(0, at - MARKS), at).join(','), total: Math.max(total, at), later };
  }
  drop(): void { this.#ids = null; }
}
