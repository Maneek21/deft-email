import { dovecot } from './test/dovecot.ts';

dovecot('no counted changes and no moving', ['QRESYNC', 'CONDSTORE', 'ENABLE', 'MOVE', 'ESEARCH', 'LIST-STATUS', 'SPECIAL-USE', 'LIST-EXTENDED']);
