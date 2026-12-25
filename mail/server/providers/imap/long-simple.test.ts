import { longRun } from './test/long.ts';

longRun('no counted changes', ['QRESYNC', 'CONDSTORE', 'ENABLE', 'MOVE', 'ESEARCH', 'LIST-STATUS', 'SPECIAL-USE', 'LIST-EXTENDED']);
