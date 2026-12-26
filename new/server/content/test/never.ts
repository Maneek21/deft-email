/** The worker of the tests: some mails never end in it, whatever the readers can do, and some take their time. */
import { JOBS, work } from '../work.ts';

const forEver = (raw: Uint8Array) => {
  const text = Buffer.from(raw).toString('latin1');
  if (text.includes('This never ends')) for (;;);
  if (text.includes('This takes a while')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  if (text.includes('This wants all memory')) for (const all: string[] = []; ;) all.push(`${all.length}`.repeat(1000).toUpperCase());
};
work({
  ...JOBS,
  read: (raw, options) => { forEver(raw); return JOBS.read(raw, options); },
  head: (raw, options) => { if (raw && Buffer.from(raw).includes('Not even its head')) forEver(raw); return JOBS.head(raw, options); },
  file: (raw, id) => { forEver(raw); return JOBS.file(raw, id); },
  files: (raw) => { forEver(raw); return JOBS.files(raw); },
  build: (mail) => { if (mail.answers) forEver(mail.answers); return JOBS.build(mail); },
});
