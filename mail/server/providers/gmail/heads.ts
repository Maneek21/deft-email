/** The few lines of a head by which our own mail is known. */
import { isGone, No, type Api } from './api.ts';
import { answers, getting, type Mail } from './mails.ts';

/** The first two are written into every mail of ours by `server/content/build.ts`. The last is where Google is said to keep our Message-ID when it writes its own; no page of Google says so. */
export const OPERATION = 'x-deft-mail-operation', DRAFT = 'x-deft-mail-draft', MESSAGE_ID = 'message-id', ORIGINAL = 'x-google-original-message-id';
export const HEADERS = [OPERATION, DRAFT, MESSAGE_ID, ORIGINAL];

export function headers(raw: Uint8Array): Map<string, string> {
  const text = Buffer.from(raw.buffer, raw.byteOffset, Math.min(raw.byteLength, 256 * 1024)).toString('latin1'), end = text.search(/\r?\n\r?\n/);
  return new Map((end < 0 ? text : text.slice(0, end)).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/).map((line) => { const at = line.indexOf(':'); return [line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim()] as const; }).reverse());
}

/** What was read, by the address of the mailbox. It outlives a sign-in that did not come to its end: the next try goes on from there. */
const kept = new Map<string, Map<string, Map<string, string>>>();
/** A mail at Google never changes, so its head is asked for once. */
export class Heads {
  readonly #api: Api; readonly #known: Map<string, Map<string, string>>;
  constructor(api: Api, email: string) { this.#api = api; const key = email.trim().toLowerCase(); let one = kept.get(key); if (!one) kept.set(key, one = new Map()); this.#known = one; }
  know(id: string, head: Map<string, string>): void { this.#known.set(id, new Map(HEADERS.flatMap((name) => (head.has(name) ? [[name, head.get(name)!]] : [])))); if (this.#known.size > 2000) this.#known.delete(this.#known.keys().next().value!); }
  /** `unsaid`: Google says nothing about these right now, though it answers about others. When it answers about none it throws, and nobody takes that for an answer. */
  async of(ids: string[], signal: AbortSignal): Promise<{ found: Map<string, Map<string, string>>; unsaid: string[] }> {
    const unsaid: string[] = [], found = new Map<string, Map<string, string>>(), missing = ids.filter((id) => { const one = this.#known.get(id); if (one) found.set(id, one); return !one; });
    let no: No | undefined;
    const said = await this.#api.many<Mail>(missing.map((id) => getting(id, 'metadata', { headers: HEADERS })), 'person', signal);
    said.forEach((one, i) => {
      if (one instanceof No) { if (!isGone(one)) { no = one; unsaid.push(missing[i]!); } return; }
      this.know(missing[i]!, new Map((one.payload?.headers ?? []).map(({ name, value }) => [name.toLowerCase(), value.trim()] as const)));
      found.set(missing[i]!, this.#known.get(missing[i]!)!);
    });
    if (no && unsaid.length === missing.length && !await answers(this.#api, unsaid, 'person', signal)) throw no;
    return { found, unsaid };
  }
}
