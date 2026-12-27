/**
 * What gets lost today: the place, the ways to leave it that lose what was typed, and what a person finds then. Nobody is asked before. Each was seen four times out of four, on a quick line, with a slow server and on a slow line.
 * Such a test is expected to fail, so it turns red as soon as its fault is mended. Then the way is taken out of its line here.
 */
const LOST: [place: string, ways: string, finds: string][] = [
  ['note', 'back reload tab signout', 'the note that was not added yet is gone'],
  ['defty', 'close escape back other folder again reload tab signout expired', 'the question is gone'],
  ['defty-says', 'close escape back other folder again reload tab signout expired', 'the answer is gone, and it was paid for'],
  ['signature', 'close escape back other folder reload tab signout expired', 'the signature that was not saved is gone'],
  ['box-name', 'close escape back other folder reload tab signout expired', 'the new name is gone'],
  ['send-as', 'close escape back other folder reload tab signout expired', 'the address is gone'],
  ['saved-name', 'close back other folder reload tab signout expired', 'the name of the saved reply is gone'],
  ['saved-text', 'close back other folder reload tab signout expired', 'the text of the saved reply is gone'],
  ['saved-change', 'close back other folder reload tab signout expired', 'the change of the saved reply is gone'],
  ['agent', 'close escape back other reload tab expired', 'the name of the agent is gone'],
  ['connect', 'escape back other folder reload tab signout expired', 'the address is gone'],
  ['away', 'close escape back other reload tab expired', 'the words of the automatic reply are gone'],
  ['away-days', 'close escape back other reload tab expired', 'the days are gone'],
  ['rule', 'escape back other reload tab expired', 'the words of the rule are gone'],
  ['rule-whole', 'close escape back other reload tab expired', 'the rule is gone'],
  ['save-as', 'close escape back other reload tab expired', 'the name of the reply is gone'],
  ['task', 'close escape back other again reload tab expired', 'the title of the task is gone'],
  ['page', 'close escape back other again reload tab expired', 'what was added to the text is gone'],
  ['event', 'close escape back other reload tab expired', 'the place of the event is gone'],
  ['label', 'close escape back other reload tab expired', 'the name of the label is gone'],
  ['link', 'escape back other folder reload tab signout expired', 'the address of the link is gone'],
  ['snooze', 'escape back other again reload tab expired', 'the hour is gone'],
  ['send-later', 'escape back other reload tab expired', 'the hour is gone'],
  ['search', 'escape back again reload tab signout expired', 'the words of the search are gone'],
];
export const KNOWN: Record<string, string> = Object.fromEntries(LOST.flatMap(([place, ways, finds]) => ways.split(' ').map((way) => [`${place} ${way}`, `KNOWN FAULT: ${finds}, and nobody was asked`])));
/** What gets lost only now and then. It is measured, and does not fail. */
export const SOMETIMES: Record<string, string> = {
  'new-file tab': 'a file that was attached in the very last moment is gone, and the empty draft stays',
  'new-file reload': 'a file that was attached in the very last moment is gone, and the empty draft stays',
};
