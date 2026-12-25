/** For CI: whether anything but documents has changed since a commit. Prints `code=true` or `code=false`. */
import { spawnSync } from 'node:child_process';

const since = process.argv[2] ?? '', asked = /^[0-9a-f]{40}$/.test(since) && !/^0+$/.test(since) ? spawnSync('git', ['diff', '--name-only', `${since}...HEAD`], { encoding: 'utf8' }) : { status: 1, stdout: '' };
const files = asked.stdout.split('\n').filter((name) => name.startsWith('mail/') || name === '.github/workflows/mail.yml');
const documents = /^mail\/(docs\/|web\/docs\/|(.*\/)?[A-Z]+\.md$)/;
console.log(`code=${asked.status !== 0 || files.some((name) => !documents.test(name))}`);
