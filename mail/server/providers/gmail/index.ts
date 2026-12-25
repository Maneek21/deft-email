/** Mailboxes over the Gmail API: how the rest of the server opens one, and the way to sign in. */
import type { OpenProvider } from '../../http.ts';
import { GmailProvider } from './provider.ts';
import { clientOf, type SignIn } from './sign-in.ts';

export { google } from './sign-in.ts';
export const open: OpenProvider = ({ email, signIn, keep, config }) => new GmailProvider({ email, signIn: signIn as SignIn, client: clientOf(config), net: config.net, keep });
