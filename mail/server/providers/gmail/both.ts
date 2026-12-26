/**
 * A mailbox at Gmail that changes its way in, between IMAP and the API: every mail has a name in both. IMAP says Google's own id of a mail beside its number in a folder (X-GM-MSGID), in ten digits where the API
 * uses sixteen: https://developers.google.com/gmail/imap/imap-extensions. So nothing has to be compared or fetched again.
 * When it is told to stop it gives what it has by then: each name is good for itself.
 */
import { readBoxes, refOf } from '../imap/boxes.ts';
import type { SignIn } from '../imap/index.ts';
import { Lines, openBox } from '../imap/lines.ts';
import type { Net } from '../imap/net.ts';
import type { Ref } from '../provider.ts';
import { hex } from './mails.ts';

/** From the ref of IMAP to the ref of the API, for all mail that is shown. */
export async function bothNames({ user, password, imap }: SignIn, net: Net, signal: AbortSignal): Promise<Map<Ref, Ref>> {
  const lines = new Lines({ server: imap, user, password, net }), all = new Map<Ref, Ref>();
  try {
    await lines.use('back', signal, async (line) => {
      const boxes = await readBoxes(line);
      if (!boxes.gmail) return;
      for (const box of boxes.shown) {
        const { validity, exists } = await openBox(line, box.path, { fresh: true });
        if (exists) for await (const row of line.fetch('1:*', { uid: true }, { uid: true })) if (row.emailId) all.set(refOf(box.path, validity, row.uid), hex(row.emailId));
      }
    });
    return all;
  } catch (error) { if (signal.aborted && all.size) return all; throw error; } finally { await lines.close(); }
}
