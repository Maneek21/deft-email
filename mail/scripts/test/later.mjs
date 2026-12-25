/** For tests: a clock that is ahead by as many milliseconds as stand in a file, from the moment that file is there. */
import { readFileSync } from 'node:fs';

const real = Date.now;
Date.now = () => { try { return real() + Number(readFileSync(process.env.LATER, 'utf8')); } catch { return real(); } };
