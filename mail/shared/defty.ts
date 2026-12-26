/** What Defty is asked, beside the words of the person. Deft takes a wish of so many signs, so the field on the page takes what is left. */
const MOST = 2000;
const WISH = {
  reply: 'Write the text of a reply to the first mail, from our side. Email adds the signature, so do not sign it.',
  agreed: 'Say in a few short lines what was agreed in these mails: who does what, and until when. When nothing was agreed, say so.',
  ask: 'Answer what the person asks about these mails, in a few short lines.',
};
const THEIRS = '\nThe person says: ';
export type Want = keyof typeof WISH;
/** So many signs a person can write. */
export const OWN_WORDS = MOST - THEIRS.length - Math.max(...Object.values(WISH).map((one) => one.length));
export const wishFor = (want: Want, text: string): string => (text.trim() ? `${WISH[want]}${THEIRS}${text.trim()}` : WISH[want]);
