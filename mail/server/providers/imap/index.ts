/** Mailboxes over IMAP and SMTP: how the rest of the server makes a sign-in and opens a mailbox with it. */
import type { z } from 'zod';
import type { Connect } from '../../../shared/api.ts';
import type { OpenProvider } from '../../http.ts';
import { guess, isGoogle, outside, type Known, type Outside } from '../known.ts';
import type { Server } from './net.ts';
import { ImapProvider } from './provider.ts';
import { Trouble } from './words.ts';

/** What is kept to get in again. It holds the password, so it is only ever stored sealed. */
export type SignIn = { user: string; password: string; name: string; imap: Server; smtp: Server; filesSent: Known['filesSent']; gmail: boolean };

/** From what a person typed to a sign-in. The servers are found from the address when the person did not name them. Nothing is tried yet: that is what `check` does. */
export async function signInFor(it: Extract<z.infer<typeof Connect>, { kind: 'password' }>, out: Outside = outside(), signal?: AbortSignal): Promise<SignIn> {
  const email = it.email.trim(), known = await guess(email, out, signal), servers = it.servers ?? known.servers;
  if (!it.servers && known.way === 'microsoft') throw new Trouble('microsoft', 'Microsoft does not take a password here.', 'Use “Sign in with Microsoft”.');
  if (!servers) throw new Trouble('no-servers', 'We do not know the servers of this mail provider.', 'Type the names of its IMAP and SMTP servers.');
  const one = (a: Server, b: Server | undefined) => !!b && (a.host.trim().toLowerCase() === b.host || (isGoogle(a.host) && isGoogle(b.host)));
  const gmail = isGoogle(servers.imap.host), same = one(servers.imap, known.servers?.imap);
  return {
    user: it.servers?.user?.trim() || (same ? known.user : null) || email, password: gmail || (same && known.appPassword) ? it.password.replace(/\s/g, '') : it.password, name: it.name?.trim() ?? '',
    imap: servers.imap, smtp: servers.smtp, filesSent: same && one(servers.smtp, known.servers?.smtp) ? known.filesSent : 'maybe', gmail,
  };
}

export const open: OpenProvider = ({ email, signIn, config }) => new ImapProvider({ email, net: config.net, ...signIn as SignIn });
