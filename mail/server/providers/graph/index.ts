/** Mailboxes at Microsoft over Graph: how the rest of the server opens one, and the way to sign in. */
import type { OpenProvider } from '../../http.ts';
import { GraphProvider } from './provider.ts';
import { clientOf, type SignIn } from './sign-in.ts';

export { microsoft } from './sign-in.ts';
export const open: OpenProvider = ({ email, signIn, keep, config }) => new GraphProvider({ email, signIn: signIn as SignIn, client: clientOf(config), net: config.net, keep });
