/** A mail whose sender wrote a remark into the address, as the standard of mail allows it. Such a mail comes from nobody's mail program, so its bytes stand here. */
import { MAYA } from './letters.ts';
import type { World } from './world.ts';

export const PAT = { name: 'Pat Moreau', email: 'pat@northwind.example' }, SUBJECT = 'The table on Thursday';
export const bring = async (it: World): Promise<void> => {
  it.house.box(MAYA.email).deliver({ raw: Buffer.from([
    'Message-ID: <remark-1@made-up.example>', `Date: ${new Date().toUTCString()}`, `From: ${PAT.name} <pat(<bea@home.example>)@northwind.example>`, `To: ${MAYA.name} <${MAYA.email}>`, `Subject: ${SUBJECT}`,
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', '', 'Hi Maya,', '', 'can we move the table to Thursday?', '', 'Pat', ''].join('\r\n')), at: Date.now(), unread: true });
};
