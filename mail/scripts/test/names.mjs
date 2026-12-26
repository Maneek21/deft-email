/** For tests: the name of the made-up mail server is known on this computer. Every program that is started with it in NODE_OPTIONS sees it. */
import names from 'node:dns/promises';
import { syncBuiltinESMExports } from 'node:module';

const real = names.lookup;
names.lookup = async (host, options) => (host === 'mail.example' ? (options?.all ? [{ address: '127.0.0.1', family: 4 }] : { address: '127.0.0.1', family: 4 }) : real(host, options));
syncBuiltinESMExports();
