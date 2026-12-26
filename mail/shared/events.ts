/**
 * What the server tells an open page, over one stream (server-sent events, read with fetch so that it can carry the session).
 * Each event has a number that only goes up within a workspace. A page that comes back says the last number it saw and gets the rest.
 * When the server no longer has that point it says `start-again`, and the page reads its lists again.
 * A person only ever gets events of mailboxes they may open. The check is made when the event is sent, not when it was made.
 */
import { z } from 'zod';
import { Draft, Id, Label, Mailbox, Note, Outgoing, DeftLink, ThreadRow } from './types.ts';

export const Event = z.discriminatedUnion('is', [
  z.object({ is: z.literal('start-again') }),
  /** Rows that are new or changed, whoever changed them. */
  z.object({ is: z.literal('threads'), rows: z.array(ThreadRow), gone: z.array(Id), /** Mail that has just arrived, for a notification. */ arrived: z.array(Id) }),
  z.object({ is: z.literal('mailbox'), mailbox: Mailbox }),
  z.object({ is: z.literal('mailbox-gone'), id: Id }),
  z.object({ is: z.literal('labels'), mailbox: Id, labels: z.array(Label) }),
  z.object({ is: z.literal('draft'), draft: Draft }),
  z.object({ is: z.literal('draft-gone'), id: Id }),
  z.object({ is: z.literal('outgoing'), outgoing: Outgoing }),
  /** Taken back, or put back to a draft: it is on its way no more. */
  z.object({ is: z.literal('outgoing-gone'), id: Id }),
  z.object({ is: z.literal('link'), link: DeftLink }),
  z.object({ is: z.literal('note'), note: Note }),
  z.object({ is: z.literal('writing'), thread: Id, who: Id, on: z.boolean() }),
  z.object({
    is: z.literal('defty'), thread: Id, key: z.uuid(), state: z.enum(['working', 'done', 'failed']),
    /** For a reply: a draft that waits in the editor. For the rest: text, with the messages it rests on. */
    draft: Id.nullable(), text: z.string().nullable(), from: z.array(Id), problem: z.string().nullable(),
  }),
  /** `ended`: the session or Deft's grant ran out: the page locks its copy and keeps unsent writing for the same person. `refused`: Deft no longer lets this person in: the page wipes everything. */
  z.object({ is: z.literal('signed-out'), why: z.enum(['ended', 'refused']) }),
  /** The mail provider did not do what somebody did here. It is shown as it is at the provider again. Told to the one who did it. `action` is null when the server did it by itself. */
  z.object({ is: z.literal('refused'), mailbox: Id, action: z.uuid().nullable(), threads: z.array(Id), text: z.string(), fix: z.string() }),
  /** The search at the provider of this mailbox is over. What it found is here, so a search that got `asking-provider` can be asked once more. */
  z.object({ is: z.literal('searched'), mailbox: Id }),
  /** The saved replies are others now. The page asks for them again when it has shown them. */
  z.object({ is: z.literal('replies') }),
  /** The rules of this mailbox are others now. The page asks for them again when it has shown them. */
  z.object({ is: z.literal('rules'), mailbox: Id }),
  /** Something in Deft that belongs to this thread is new or stands otherwise. The page asks for its links, notes and panel again, and gets what this person may see. */
  z.object({ is: z.literal('look-again'), thread: Id }),
]);
export type Event = z.infer<typeof Event>;
export type Numbered = { n: number; event: Event };
