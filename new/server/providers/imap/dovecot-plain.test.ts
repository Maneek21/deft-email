import { dovecot } from './test/dovecot.ts';

dovecot('hardly anything', ['QRESYNC', 'CONDSTORE', 'ENABLE', 'MOVE', 'ESEARCH', 'LIST-STATUS', 'SPECIAL-USE', 'LIST-EXTENDED', 'UIDPLUS', 'NAMESPACE', 'ID']);
