/**
 * One step of putting a version together: npm, or our own build, in a process that holds a lock and ends with its window. A window that was killed would leave it at work otherwise,
 * in the very folder in which the next start begins.
 *   node step.ts <lock> <script> [what the script is given]
 */
import { pathToFileURL } from 'node:url';
import { waitForLock } from './places.ts';

const [node, , lock, script, ...given] = process.argv as [string, string, string, string, ...string[]];
process.once('disconnect', () => process.exit(1));
if (!process.connected) process.exit(1);
// The line to the window alone does not keep a step alive that is done.
process.channel?.unref();
await waitForLock(lock);
process.argv = [node, script, ...given];
await import(pathToFileURL(script).href);
