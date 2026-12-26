/**
 * Everything about what is inside a mail. Other parts take what they need from here.
 *
 * Mail is opened and built in a thread of its own, so that no mail can hold up the server: the functions that end in `Apart` do that and return a promise.
 * Of a mail that cannot be read, or not in time, `readForStoreApart` and `readMailApart` give its head, and say in `unread` why the rest is not there;
 * all the others then fail with `CannotBuild`, which has words for a person. What does the work in place is in read.ts, kept.ts and build.ts, for work.ts and for tests.
 *
 * - `readForStoreApart`, `readMailApart`, `readFileApart`, `originalFilesApart`, `mailInviteApart`, `mailWayOutApart`, `readForQuoteApart`, `readWholeApart`, `buildMailApart`.
 * - sync and threads: `readOptionsFor` (into the store), `messageFor`, `wholeMessage`, `whyMissing` (out of it).
 * - send: `messageIdFor`, `needsUtf8`, `subjectFor`, `quoteBlock`, `checkFile`, `rawOf`, `toAnswer`, `filePart`, `filesToPassOn` with `ORIGINAL`; for lists `pressOut`; for invitations `inviteAnswer`; `plainDraft` for both.
 * - replies: `cleanReplyApart`.
 * - agents: `seenWordsApart`, `plainWordsApart`, `withoutSigns`.
 * - the page of one message: `shared/message-page.ts`. It needs nothing of the server.
 */
import type { SignedThing } from '../auth/index.ts';
import { notFound, Refusal, stillMay, type Deps, type Routes } from '../http.ts';
import { readKept } from '../store/files.ts';
import { mailboxOf } from '../store/names.ts';
import { readFileApart } from './apart.ts';
import { CannotBuild } from './build.ts';
import { downloadHeaders, SHOWN } from './files.ts';
import { Pictures, Refused } from './outside.ts';
import { rawOf, wholeMessage } from './serve.ts';

export { buildMailApart, cleanReplyApart, mailInviteApart, mailWayOutApart, originalFilesApart, readFileApart, readForQuoteApart, readForStoreApart, readMailApart, plainWordsApart, readWholeApart, seenWordsApart } from './apart.ts';
export { CannotBuild, messageIdFor, needsUtf8, plainDraft, quoteBlock, referencesFor, type BuiltMail, type FileBytes, type MailToBuild } from './build.ts';
export { checkFile, downloadHeaders, realType, safeName, SHOWN, typeOf, type FileCheck } from './files.ts';
export { inviteAnswer, readInvite, type Answer, type ReadInvite } from './invite.ts';
export { LIMITS } from './limits.ts';
export { pressOut } from './outside.ts';
export { DRAFT_HEADER, filesToPassOn, OPERATION_HEADER, ORIGINAL, type ReadMail, type ReadOptions } from './read.ts';
export { FORM, type View } from './kept.ts';
export { messageFor, NoText, rawOf, readOptionsFor, toAnswer, wholeMessage, whyMissing } from './serve.ts';
export { bareSubject, subjectFor, tidySubject } from './subject.ts';
export { snippet, textToHtml } from './text.ts';
export { withoutSigns, type SeenWords, type Unseen } from './unseen.ts';

/** The `part` of a signed address for a file of a message or of a draft. */
export const filePart = (id: string, how: 'show' | 'save'): string => `${how}:${id}`;
/** The person may read the mail, so it can be said plainly that this one file is not in it. */
const noFile = () => new Refusal(404, 'no-file', 'This file is not in the mail.', 'Open the mail again.');
const SOURCE = 'source', pictureAt = (number: number) => `picture:${number}`;

export function routes(deps: Deps, pictures = new Pictures()): Routes<'content'> {
  const { auth, store } = deps;
  const messageOf = (id: string) => { const one = store.mail(mailboxOf(id)).message(id); if (!one) throw notFound(); return one; };
  // Our own page can stand in a frame of Deft, and then what it shows does too.
  const around = `'self' ${deps.config.deft.url}`;
  const bytes = (file: { name: string; type: string; bytes: Uint8Array }, show: boolean) => new Response(new Uint8Array(file.bytes), { headers: downloadHeaders({ ...file, size: file.bytes.length }, show, around) });

  return {
    // A person who asks for this one mail has pressed "Try again": it is read at once, however long ago its reading was stopped.
    message: ({ who, params }) => wholeMessage(deps, params.id, who.person.id, who.is === 'person'),

    file({ who, params }) {
      const file = messageOf(params.id).files.find((one) => one.id === params.file);
      if (!file) throw noFile();
      const save = auth.sign(who, { message: params.id, part: filePart(file.id, 'save') });
      return { show: SHOWN.has(file.type) ? auth.sign(who, { message: params.id, part: filePart(file.id, 'show') }).address : null, save: save.address, until: save.until };
    },

    addresses({ who, params, in: { outside } }) {
      const message = messageOf(params.id);
      let until = Infinity;
      const sign = (part: string) => { const one = auth.sign(who, { message: params.id, part }); until = Math.min(until, one.until); return one.address; };
      const files = Object.fromEntries(message.files.filter((file) => file.inline).map((file) => [file.id, sign(filePart(file.id, 'show'))]));
      const count = outside ? store.mail(mailboxOf(params.id)).part<string[]>(params.id, 'outside')?.length ?? 0 : 0;
      const shown = Object.fromEntries(Array.from({ length: count }, (_one, i) => [String(i + 1), sign(pictureAt(i + 1))]));
      return { files, pictures: shown, until: Number.isFinite(until) ? until : store.now() };
    },

    source({ who, params }) { const one = auth.sign(who, { message: params.id, part: SOURCE }); return { save: one.address, until: one.until }; },

    /** auth.who() has checked the address, its time and the right of the person behind it. Opening it can wait for the provider, so the right is looked at once more before the bytes go out. */
    async signed({ who, params, request }) {
      const thing = auth.signed(params.what), answer = await open(thing, request);
      if (!('face' in thing)) stillMay(deps, who!, 'read', 'draft' in thing ? { draft: thing.draft } : { mailbox: mailboxOf(thing.message) });
      return answer;
    },
  };

  async function open(thing: SignedThing, request: Request): Promise<Response> {
    if ('face' in thing) {
      const one = store.db.prepare('SELECT type, bytes FROM faces WHERE name = ?').get(thing.face) as { type: string; bytes: Uint8Array } | undefined;
      if (!one) throw new Refusal(404, 'no-picture', 'This picture is not here any more.');
      const answer = bytes({ name: 'Face', ...one }, true);
      answer.headers.set('cache-control', 'private, max-age=86400');
      return answer;
    }
    const [kind = '', ...rest] = thing.part.split(':'), id = rest.join(':');
    if (!['show', 'save', 'picture', SOURCE].includes(kind)) throw new Refusal(501, 'not-built', 'This server does not know this kind of address.');
    if ('draft' in thing) {
      const row = store.db.prepare('SELECT name, type, file FROM draft_files WHERE id = ? AND draft = ?').get(id, thing.draft) as { name: string; type: string; file: string } | undefined;
      const kept = row && (kind === 'show' || kind === 'save') ? await readKept(deps, row.file) : null;
      if (!row || !kept) throw noFile();
      return bytes({ name: row.name, type: row.type, bytes: kept }, kind === 'show');
    }
    const message = messageOf(thing.message);
    if (kind === 'picture') {
      const address = store.mail(mailboxOf(message.id)).part<string[]>(message.id, 'outside')?.[Number(id) - 1];
      if (!address) throw noFile();
      try { const picture = await pictures.get(address, { signal: request.signal, mail: message.id }); return bytes({ name: `Picture ${id}`, ...picture }, true); }
      catch (error) { if (error instanceof Refused) throw new Refusal(404, 'no-picture', 'This picture could not be shown.', error.message); throw error; }
    }
    const raw = await rawOf(deps, message);
    if (kind === 'source') return bytes({ name: `${message.subject || 'Mail'}.eml`, type: 'message/rfc822', bytes: raw }, false);
    const file = await readFileApart(raw, id).catch((error: unknown) => { throw error instanceof CannotBuild ? new Refusal(422, error.code, error.text, error.fix) : error; });
    if (!file) throw noFile();
    return bytes(file, kind === 'show');
  }
}
