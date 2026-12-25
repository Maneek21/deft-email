/**
 * For CI: what has changed since a commit. Prints two lines.
 * - `code`: anything but documents.
 * - `own`: something the start on one's own computer is made of. Its nine jobs run on Mac, Windows and Linux, so a branch where one part is built has them only for that. Everywhere else they run with every change of the code.
 */
import { spawnSync } from 'node:child_process';

const [since = '', ref = ''] = process.argv.slice(2), asked = /^[0-9a-f]{40}$/.test(since) && !/^0+$/.test(since) ? spawnSync('git', ['diff', '--name-only', `${since}...HEAD`], { encoding: 'utf8' }) : { status: 1, stdout: '' };
const files = asked.stdout.split('\n').filter((name) => name.startsWith('mail/') || name === '.github/workflows/mail.yml');
const documents = /^mail\/(docs\/|web\/docs\/|(.*\/)?[A-Z]+\.md$)/, own = /^(\.github\/|mail\/([^/]+$|scripts\/|server\/([^/]+$|auth\/|store\/)|test\/(help|fake-deft)\/))/;
const code = files.filter((name) => !documents.test(name)), part = /^refs\/heads\/claude\/email-(?!client$)/.test(ref);
console.log(`code=${asked.status !== 0 || code.length > 0}\nown=${asked.status !== 0 || code.some((name) => !part || own.test(name))}`);
