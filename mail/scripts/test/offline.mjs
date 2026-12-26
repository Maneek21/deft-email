/** For tests: a computer that is not on the internet. No name leads anywhere but to this computer itself. */
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';

const real = dns.lookup;
dns.lookup = (host, options, done = options) => (['localhost', '127.0.0.1'].includes(host) ? real(host, typeof options === 'function' ? {} : options, done) : process.nextTick(done, Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND', syscall: 'getaddrinfo', hostname: host })));
syncBuiltinESMExports();
