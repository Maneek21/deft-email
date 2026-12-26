/**
 * Puts a mail into the Drafts of Microsoft, whole: the words, then its files one by one. Until somebody sends it nothing has gone out, so all of this can break off without harm.
 * A question takes up to 4 MB (https://learn.microsoft.com/en-us/graph/use-the-api). A file under 3 MB goes in one, a larger one in pieces to an address of its own (https://learn.microsoft.com/en-us/graph/outlook-large-attachments).
 */
import { Trouble } from '../imap/words.ts';
import { inWords, isGone, isNotDone, No, part, quoted, type Api } from './api.ts';
import { messageOf, partsOf, propertiesOf, HALF, LEAVES, OPERATION, type File, type Marked, type Parts } from './compose.ts';
import type { Mail } from './mails.ts';

const MB = 1024 * 1024;
/** Files go along with the words as long as all of it together stays under this. For one piece Microsoft advises less than 4 MB. */
const WITH = 2_500_000, SMALL = 3_000_000, PIECE = 3 * MB;
const base64 = (size: number) => Math.ceil(size / 3) * 4;
const attached = ({ name, type, cid, inline, bytes }: File) => ({ '@odata.type': '#microsoft.graph.fileAttachment', name, contentType: type, contentBytes: bytes.toString('base64'), ...(cid ? { contentId: cid } : {}), isInline: inline });

/** `others`: somebody has changed there to whom it goes. */
export type Put = { id: string; changeKey: string; others?: true };
/** It is not put there again: it was sent from Drafts by hand while it waited here. */
export class Went extends Error { readonly id: string; constructor(id: string) { super('it went'); this.id = id; } }
export class Outbox {
  readonly #api: Api;
  /** Sends that broke off and certainly did not go, whose mail may still lie in Drafts: its name there and the version in which we left it, when they are known. */
  readonly #loose = new Map<string, Put | null>();
  /** A mail that is older than this may have been tried by the server that ran before, and nobody here knows what that one has left there. */
  readonly #since: number;
  constructor(api: Api) { this.#api = api; this.#since = api.time.now(); }

  /** Throws when it does not lie there whole. What was begun is taken away then, and `away` on the error says whether surely nothing of it is left there. */
  async put(mail: Uint8Array, marked: Marked, to: readonly string[] | null, signal: AbortSignal): Promise<Put> {
    const parts = partsOf(mail), /** Finished mail gets our marks only after it is there. Until then it is known by its Message-ID, which no copy of a draft has. */ name = parts.calendar ? parts.headers.get('message-id')?.trim() : undefined;
    if (marked.operation && (this.#loose.has(marked.operation) || !(Date.parse(parts.headers.get('date') ?? '') > this.#since))) await this.#clear(marked.operation, signal, name);
    let id: string | null = null, /** The version in which we left it, as long as we have not touched it since. */ ours: string | undefined;
    try {
      const made = await (parts.calendar ? this.#asItIs(mail, marked, signal, (now, version) => { id = now; ours = version; }) : this.#inParts(parts, marked, to, signal, (now, version) => { id = now; ours = version; }));
      id = made.id;
      return made;
    } catch (error) {
      // Its answer was lost when it was made, or some of its files are missing. In both cases nobody wants it any more.
      const over = AbortSignal.timeout(15_000), done = async (work: Promise<void>) => { try { await work; return true; } catch (why) { if (why instanceof Went && marked.operation) throw why; return false; } };
      const away = id !== null ? await done(this.drop(id, over, ours)) : isNotDone(error) || (marked.operation !== undefined && await done(this.#clear(marked.operation, over, name)));
      if (!away && marked.operation) this.#loose.set(marked.operation, id === null ? null : { id, changeKey: ours ?? '' });
      if (error instanceof Error) Object.assign(error, { away });
      throw error;
    }
  }
  /** Takes away what an earlier try has left in Drafts, and then looks whether it went all the same. In this order, so that nobody can send it in between, and it is looked for also when it could not be taken away. */
  async #clear(operation: string, signal: AbortSignal, name?: string): Promise<void> {
    const left = this.#loose.get(operation), not = await this.sweep(operation, true, signal, name).then(() => null, (why: unknown) => ({ why }));
    if (not?.why instanceof Went) throw not.why;
    const went = left && (await this.#now(left.id, signal))?.isDraft === false ? left.id : await this.#inSent(operation, signal, name);
    if (went) throw new Went(went);
    if (not) throw not.why;
    this.#loose.delete(operation);
  }
  /** As it is, for a part that only a calendar understands. Its lines name everybody it goes to. */
  async #asItIs(mail: Uint8Array, marked: Marked, signal: AbortSignal, begun: (id: string, ours?: string) => void): Promise<Put> {
    const made = await this.#api.ask<Mail>({ method: 'POST', path: 'messages', mail, single: true }, 'person', signal);
    begun(made.id, made.changeKey);
    return keyOf(await this.#api.ask<Mail>({ method: 'PATCH', path: `messages/${part(made.id)}`, json: { singleValueExtendedProperties: finished(marked) } }, 'person', signal), made.id);
  }
  async #inParts(parts: Parts, marked: Marked, to: readonly string[] | null, signal: AbortSignal, begun: (id: string, ours?: string) => void): Promise<Put> {
    // While files are missing it goes by no name of a draft and says that it is not whole, so nobody takes half of it for the whole.
    const first: File[] = [], rest: File[] = [];
    let room = WITH - Buffer.byteLength(parts.html ?? parts.text);
    for (const file of parts.files) { const size = base64(file.bytes.length); if (size <= room) { room -= size; first.push(file); } else rest.push(file); }
    const { draft: _, ...unnamed } = marked, message = { ...messageOf(parts, rest.length ? { ...unnamed, half: true } : marked, to), ...(first.length ? { attachments: first.map(attached) } : {}) };
    const made = await this.#api.ask<Mail>({ method: 'POST', path: 'messages', json: message, single: true }, 'person', signal), path = `messages/${part(made.id)}`;
    // Each file that follows makes another version of it.
    begun(made.id, rest.length ? undefined : made.changeKey);
    for (const file of rest) {
      try { await (file.bytes.length < SMALL ? this.#api.ask({ method: 'POST', path: `${path}/attachments`, json: attached(file), single: true }, 'person', signal) : this.#large(path, file, signal)); }
      // The last one may be there all the same, and then all of it is there.
      catch (error) { if (file === rest.at(-1) && !isNotDone(error)) begun(made.id, ''); throw error; }
    }
    // All of it is there, so somebody can have written in it for good, and which version is ours nobody has said.
    if (rest.length) begun(made.id, '');
    const wanted = message as { internetMessageId?: string }, other = wanted.internetMessageId !== undefined && made.internetMessageId !== undefined && made.internetMessageId !== wanted.internetMessageId;
    if (!rest.length && !other && !marked.operation) return keyOf(made, made.id);
    // Now it is whole. When Microsoft gave it another Message-ID it gets ours, which is possible as long as it is a draft.
    const whole = await this.#api.ask<Mail>({ method: 'PATCH', path, json: { ...(other ? { internetMessageId: wanted.internetMessageId } : {}), singleValueExtendedProperties: [...finished(marked), ...(rest.length ? [{ id: HALF, value: '0' }] : [])] } }, 'person', signal);
    // When somebody has written in it since it was made, or put a file there, this version is theirs, and a send that is taken back must not delete it for good. The files are looked at after it was read: whatever is changed later makes another version.
    const ours = !marked.operation || (wordsOf(whole) === wordsOf(made) && (!rest.length || await this.#hasOnly(parts.files, path, signal)));
    return { ...(ours ? keyOf(whole, made.id) : { id: made.id, changeKey: '' }), ...(whomOf(whole) === whomOf(made) ? {} : { others: true as const }) };
  }
  /** Whether the files there are the ones that we have put there. When Microsoft does not say it now, nobody knows it. */
  async #hasOnly(files: readonly File[], path: string, signal: AbortSignal): Promise<boolean> {
    const names = (some: readonly { name?: string }[]) => JSON.stringify(some.map((one) => one.name).sort());
    try { return names(await this.#api.list<{ name?: string }>({ path: `${path}/attachments`, query: { $select: 'name' } }, 'person', signal, (all) => all.length > files.length)) === names(files); } catch { return false; }
  }
  /** Piece by piece, in their order. After a break Microsoft says which piece it waits for, and with a 201 that it has all of them. */
  async #large(path: string, file: File, signal: AbortSignal): Promise<void> {
    const size = file.bytes.length, { uploadUrl } = await this.#api.ask<{ uploadUrl?: string }>({ method: 'POST', path: `${path}/attachments/createUploadSession`, json: { AttachmentItem: { attachmentType: 'file', name: file.name, size, contentType: file.type, ...(file.cid ? { contentId: file.cid } : {}), isInline: file.inline } }, single: true }, 'person', signal);
    if (!uploadUrl) throw new Trouble('odd-answer', 'We could not read what Microsoft answered.', 'It is tried again by itself.');
    for (let at = 0; ;) {
      const answer = await this.#api.up(uploadUrl, file.bytes.subarray(at, at + PIECE), at, size, signal);
      if (answer.status === 201) return;
      if (answer.status !== 200) { const said = this.#api.said(answer); throw this.#api.busy(said) ?? inWords(said); }
      let next = at + PIECE;
      try { const it = JSON.parse(answer.body.toString()) as Record<string, unknown>, all = it.nextExpectedRanges ?? it.NextExpectedRanges; if (Array.isArray(all) && all.length) next = Number.parseInt(String(all[0]), 10); } catch { /* In their order then. */ }
      // It waits for what it has already, or does not say that it has the end.
      if (!Number.isInteger(next) || next <= at || next >= size) throw new Trouble('odd-answer', 'A file could not be put there whole.', 'It is tried again by itself.');
      at = next;
    }
  }
  /** Takes it out of Drafts. Somebody may send it from there by hand while we wait for our turn, and its name stays the same then. So it is looked at first, and its version goes along with the question: what they have sent is theirs. `ours`: the version in which we left it, or '' when nobody knows that any more. In another one there can be words of theirs, so that one goes into the bin and not for good. A move can not say which version it means. When it has been sent right before, the answer shows that, and it goes back to Sent. */
  async drop(id: string, signal: AbortSignal, ours?: string): Promise<void> {
    for (let round = 0; ; round++) {
      const now = await this.#now(id, signal);
      if (!now) return;
      if (now.isDraft === false) throw new Went(id);
      try {
        if (ours !== undefined && now.changeKey !== ours) {
          const into = (destinationId: string) => this.#api.ask<Mail>({ method: 'POST', path: `messages/${part(id)}/move`, json: { destinationId } }, 'person', signal);
          if ((await into('deleteditems')).isDraft !== false) return;
          await into('sentitems').catch(() => {});
          throw new Went(id);
        }
        await this.#api.ask({ method: 'DELETE', path: `messages/${part(id)}`, ...(now.changeKey ? { only: `W/"${now.changeKey}"` } : {}) }, 'person', signal); return;
      } catch (error) { if (isGone(error)) return; if (!(error instanceof No && error.code === 'changed') || round === 3) throw error; }
    }
  }
  /** A mail that was put there to be sent, and certainly did not go. True when somebody has sent it by hand in the meantime. When it can not be taken away now, the next try looks at it before anything else. */
  async back(it: Put, operation: string): Promise<boolean> { try { await this.drop(it.id, AbortSignal.timeout(15_000), it.changeKey); return false; } catch (error) { if (error instanceof Went) return true; this.#loose.set(operation, it); return false; } }
  /** Wherever it lies by now. */
  async #now(id: string, signal: AbortSignal): Promise<Mail | null> {
    try { return await this.#api.ask<Mail>({ path: `messages/${part(id)}`, query: { $select: 'id,isDraft,changeKey' } }, 'person', signal); } catch (error) { if (isGone(error)) return null; throw error; }
  }
  /** This send, when it went: in Sent, or wherever somebody has put it since. `name`: a Message-ID that only this send has, for one that went before it had our mark. */
  async #inSent(operation: string, signal: AbortSignal, name?: string): Promise<string | null> {
    for (const path of ['mailFolders/sentitems/messages', 'messages']) for (const filter of [marked(OPERATION, operation), ...(name ? [`internetMessageId eq ${quoted(name)}`] : [])]) {
      try { const one = (await this.#api.ask<{ value?: Mail[] }>({ path, query: { $select: 'id,isDraft', $filter: filter, $top: 5 } }, 'person', signal)).value?.find((it) => it.isDraft !== true); if (one) return one.id; }
      // A search it does not want to do says nothing.
      catch (error) { if (!(error instanceof No) || error.status >= 500) throw error; }
    }
    return null;
  }
  /** What earlier sends of the same draft have left there, of which the person said that they did not go. The draft has gone now, and nobody shall send it once more from there. It is only cleaned up, so nobody waits for long, and a no is no matter. */
  async tidy(operations: readonly string[]): Promise<void> { for (const one of operations) await this.sweep(one, true, AbortSignal.timeout(15_000)).catch(() => {}); }
  /** Takes away what a send that broke off has left in Drafts. `all`: it is known that none of it went. Otherwise only what was never told to go: the server ended before that, and nobody may send it from there by mistake. `name`: a Message-ID that only this send has. Each of them can have been changed by a person since. */
  async sweep(operation: string, all: boolean, signal: AbortSignal, name?: string): Promise<void> {
    const some: Mail[] = [], left = this.#loose.get(operation);
    for (const filter of [marked(OPERATION, operation), ...(name ? [`internetMessageId eq ${quoted(name)}`] : [])]) some.push(...(await this.#api.ask<{ value?: Mail[] }>({ path: 'mailFolders/drafts/messages', query: { $select: 'id,isDraft', $expand: `singleValueExtendedProperties($filter=id eq ${quoted(LEAVES)})`, $filter: filter, $top: 20 } }, 'person', signal)).value ?? []);
    for (const one of some) { const told = Boolean(one.singleValueExtendedProperties?.length); if (one.isDraft === true && (all || !told)) await this.drop(one.id, signal, left?.id === one.id ? left.changeKey : ''); }
  }
}
const finished = (marked: Marked) => [...propertiesOf(marked), ...(marked.operation ? [{ id: LEAVES, value: '1' }] : [])];
/** What a person can change in it, as Microsoft writes it in its answers. */
const wordsOf = (mail: Mail) => { const { subject, body, toRecipients, ccRecipients, bccRecipients, replyTo, importance } = mail as Record<string, unknown>; return JSON.stringify([subject, body, toRecipients, ccRecipients, bccRecipients, replyTo, importance]); };
const whomOf = (mail: Mail) => { const all = mail as unknown as Record<string, { emailAddress?: { address?: string } }[] | undefined>; return ['toRecipients', 'ccRecipients', 'bccRecipients'].flatMap((line) => all[line] ?? []).map((one) => one.emailAddress?.address?.toLowerCase()).sort().join('\n'); };
const keyOf = ({ changeKey }: Mail, id: string): Put => { if (!id) throw new No('odd-answer', 'We could not read what Microsoft answered.', 'It is tried again by itself.', 502); return { id, changeKey: changeKey ?? '' }; };
/** Mail that carries this mark of ours: https://learn.microsoft.com/en-us/graph/api/singlevaluelegacyextendedproperty-get */
export const marked = (id: string, value: string): string => `singleValueExtendedProperties/any(ep: ep/id eq ${quoted(id)} and ep/value eq ${quoted(value)})`;
