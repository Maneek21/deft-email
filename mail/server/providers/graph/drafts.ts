/**
 * The person's own Drafts. A draft keeps its name for as long as it is there, and Microsoft gives each version of it a mark (`changeKey`, https://learn.microsoft.com/en-us/graph/api/resources/message).
 * So a ref names both: `draft:<id>:<version>`. A newer version of ours is a draft of its own: it is put there whole, and only then the old one goes. So at every moment one of them lies there with all that was written.
 */
import { nothingPut, SignedOut, SlowDown, type Ref } from '../provider.ts';
import { Gone } from '../imap/words.ts';
import { readHeaders } from '../../content/headers.ts';
import { isGone, No, part, quoted, type Api } from './api.ts';
import { DRAFT, HALF, OPERATION } from './compose.ts';
import type { Folders } from './folders.ts';
import { headBytes, LARGEST_ONE, notNow, type Mail } from './mails.ts';
import { marked, type Outbox, type Put } from './outbox.ts';

const refOf = ({ id, changeKey }: Put): Ref => `draft:${id}:${changeKey}`;
const parse = (ref: Ref): Put | null => { const [, id, changeKey] = /^draft:([\w+/=-]{1,500}):([\w+/=-]{0,200})$/.exec(ref) ?? []; return id ? { id, changeKey: changeKey! } : null; };
const FIELDS = 'id,parentFolderId,isDraft,changeKey,lastModifiedDateTime,internetMessageId';
/** So many of the newest drafts are looked through for one of ours. */
const NEWEST = 50;
const bare = (id: string | undefined) => (id ?? '').replace(/[<>\s]/g, '');

export class Drafts {
  readonly #api: Api; readonly #folders: Folders; readonly #outbox: Outbox;
  constructor(api: Api, folders: Folders, outbox: Outbox) { this.#api = api; this.#folders = folders; this.#outbox = outbox; }

  /** The version that is there now. Null: it was sent, deleted, or thrown into the bin. */
  async #now(id: string, signal: AbortSignal): Promise<Mail | null> {
    try {
      const mail = await this.#api.ask<Mail>({ path: `messages/${part(id)}`, query: { $select: FIELDS } }, 'person', signal);
      await this.#folders.known('person', signal);
      return mail.isDraft === false || this.#folders.of(mail.parentFolderId)?.role !== 'hidden' ? null : mail;
    } catch (error) { if (isGone(error)) return null; throw error; }
  }
  async read(ref: Ref, signal: AbortSignal): Promise<{ ref: Ref; raw: Uint8Array } | null> {
    const it = parse(ref);
    if (!it) return null;
    for (let round = 0; ; round++) {
      const before = await this.#now(it.id, signal);
      if (!before) return null;
      let raw: Buffer;
      try { raw = (await this.#api.bytes({ path: `messages/${part(it.id)}/$value`, most: LARGEST_ONE }, 'person', signal)).body; } catch (error) { if (isGone(error)) return null; throw error; }
      const now = await this.#now(it.id, signal);
      // Somebody writes in it right now. The words and the version must belong together.
      if (now && now.changeKey !== before.changeKey && round < 3) continue;
      return now && { ref: refOf({ id: it.id, changeKey: before.changeKey ?? '' }), raw: new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) };
    }
  }
  async save(before: Ref | null, mime: Uint8Array, signal: AbortSignal): Promise<Ref> {
    const old = before === null ? null : parse(before), draft = readHeaders(Buffer.from(mime.buffer, mime.byteOffset, mime.byteLength)).headers.get('x-deft-mail-draft')?.trim() ?? '';
    if (before !== null && (!old || (await this.#now(old.id, signal))?.changeKey !== old.changeKey)) throw new Gone();
    let made: Put;
    try { made = await this.#outbox.put(mime, draft ? { draft } : {}, null, signal); }
    catch (error) { throw before === null && (error as { away?: boolean }).away ? nothingPut(error) : error; }
    if (before === null) return refOf(made);
    // Somebody went on with the old one in this moment, sent it or deleted it. Then ours goes away again, and whoever keeps the copies looks at theirs first.
    if (await this.drop(before, signal) !== 'dropped') { await this.#outbox.drop(made.id, signal); throw new Gone(); }
    return refOf(made);
  }
  async drop(ref: Ref, signal: AbortSignal): Promise<'dropped' | 'changed' | 'gone'> {
    const it = parse(ref);
    if (!it) return 'gone';
    const now = await this.#now(it.id, signal);
    if (!now) return 'gone';
    if (now.changeKey !== it.changeKey) return 'changed';
    // Its version goes along with the question. When the answer is lost, nobody can say who took it away.
    try { await this.#api.ask({ method: 'DELETE', path: `messages/${part(it.id)}`, only: `W/"${it.changeKey}"`, single: true }, 'person', signal); return 'dropped'; }
    catch (error) {
      if (isGone(error)) return 'gone';
      if (error instanceof No && error.code === 'changed') return 'changed';
      throw error;
    }
  }
  /** By our own mark first, then by the Message-IDs it can have, and then in the heads of the newest ones: another program may have written it anew and left our mark out. */
  async find(draft: string, messageIds: string[], signal: AbortSignal, except: Ref[] = []): Promise<Ref | null> {
    if (!draft) return null;
    const not = new Set(except.map((ref) => parse(ref)?.id)), markOf = (mail: Mail, name: string) => mail.singleValueExtendedProperties?.find((one) => one.id.toLowerCase() === name.toLowerCase())?.value;
    const list = async (query: Record<string, string | number>) => (await this.#api.ask<{ value?: Mail[] }>({ path: 'mailFolders/drafts/messages', query: { $select: FIELDS, $expand: `singleValueExtendedProperties($filter=id eq ${quoted(DRAFT)} or id eq ${quoted(OPERATION)} or id eq ${quoted(HALF)})`, ...query } }, 'person', signal)).value ?? [];
    // What lies there to be sent in this moment is no copy of a draft. One without all of its files is none either: the server ended while they were put there.
    const halves: string[] = [], some = (all: Mail[]) => all.filter((mail) => { const is = mail.isDraft !== false && !not.has(mail.id) && !markOf(mail, OPERATION), half = is && markOf(mail, HALF) === '1'; if (half) halves.push(mail.id); return is && !half; }), newest = (all: Mail[]) => all.sort((a, b) => Date.parse(b.lastModifiedDateTime ?? '') - Date.parse(a.lastModifiedDateTime ?? ''))[0], ids = new Set(messageIds.map(bare).filter(Boolean));
    const found = (mail: Mail | undefined): Ref | null => (mail ? refOf({ id: mail.id, changeKey: mail.changeKey ?? '' }) : null);
    const fits = async (filter: string) => { try { return some(await list({ $filter: filter, $top: 20 })); } catch (error) { if (signal.aborted || !(error instanceof No) || error.status >= 500) throw error; return []; } };
    const byMark = newest((await fits(marked(DRAFT, draft))).filter((mail) => markOf(mail, DRAFT) === draft)), byId: Mail[] = [];
    for (const id of ids) byId.push(...(await fits(`internetMessageId eq ${quoted(`<${id}>`)}`)).filter((mail) => { const mark = markOf(mail, DRAFT); return mark === undefined || mark === draft; }));
    // Nobody goes on with half of this one, and nobody shall send it from there.
    for (const id of halves) await this.#outbox.drop(id, signal, '');
    const there = byMark ?? newest(byId);
    let unsaid = false, newer: Mail[] = [];
    try { newer = await list({ $orderby: 'lastModifiedDateTime desc', $top: NEWEST }); } catch (error) { if (!there || !(error instanceof No)) throw error; }
    // Beside the one that is there already only a half one is of interest: Microsoft can have given it another Message-ID.
    const whole = new Set(there ? [] : some(newer));
    for (const mail of newer) {
      const half = markOf(mail, HALF) === '1' && mail.isDraft !== false && !not.has(mail.id) && !markOf(mail, OPERATION);
      if (markOf(mail, DRAFT) !== undefined || !(half || whole.has(mail))) continue;
      try { const { headers } = readHeaders(Buffer.from(await headBytes(this.#api, mail.id, 'person', signal))); if (headers.get('x-deft-mail-draft')?.trim() !== draft || headers.get('x-deft-mail-operation')) continue; if (!half) return found(mail); await this.#outbox.drop(mail.id, signal, ''); }
      catch (error) { if (isGone(error)) continue; if (signal.aborted || error instanceof SignedOut || error instanceof SlowDown || !(error instanceof No)) throw error; unsaid = true; }
    }
    if (there) return found(there);
    if (unsaid) throw notNow();
    return null;
  }
}
