# What becomes of typed words, measured in the browser

Head of the app: `899f6d9d321f26a024ac5f97a797faef522ae091` (email/16-first-day, not moved since the order). Date: 2026-12-28. Chromium 1243 of Playwright 1.63.0, only the test server of the repo.

How it was run: each run in a network of its own (so the port 5800 clashes with nothing), a new database for each cell, up to nine cells side by side. 35 cells were run alone, six and nine side by side first: the same answer in all 35. Every cell that was not kept, at every speed and on both screens, was run three more times with nothing else beside it. The answers were the same, but for a file for a new mail with back (below), new-to in two tabs (a fault of the test, below), and signing out at the slow network for new-bcc and ahead (asked 3 of 4 times, kept once). The test is the one of claude/email-typing-table at d5fd4aa2, and its line numbers are of that version.

## Totals

First run of each cell. "Nothing missed" are the words of a search. "Test stopped" are cells in which the test did not get as far as an answer.

| Screen | Speed | Cells | Kept | Asked | Lost | Wrong place | Twice | Nothing missed | Test stopped |
|---|---|---|---|---|---|---|---|---|---|
| wide | normal | 496 | 307 | 5 | 176 | 0 | 1 | 7 | 0 |
| wide | slow server | 496 | 303 | 10 | 175 | 1 | 0 | 7 | 0 |
| wide | slow network | 496 | 305 | 9 | 175 | 0 | 0 | 7 | 0 |
| phone | normal | 126 | 123 | 3 | 0 | 0 | 0 | 0 | 0 |
| phone | slow server | 126 | 116 | 10 | 0 | 0 | 0 | 0 | 0 |
| phone | slow network | 126 | 116 | 10 | 0 | 0 | 0 | 0 | 0 |

Real losses, one line each below: 80. Heavy 2, middle 31, light 47. One line is one place and one cause; its cells stand in it.

## Real losses

Ways out: close = its button, escape, other = another thread or a press beside the window, folder, again = closed and opened with its key at once, reload, tab = tab closed and a new one, back = back in the browser and forward, expired = the sign-in runs out, signout. Counts: lost in so many of so many runs. The last words say whether claude/email-typed-words (dc4b3a99) has something for it; read there, not measured.

### Mails and addresses

- **heavy** (the weights do not name a file; it is a part of the mail), a file for a new mail. Added, and the page goes in the same moment: the draft is there without its file, and the browser has not asked. wide, normal: back (1 of 4 in the table), and in more runs alone: reload 7 of 40, tab 7 of 40, back 1 of 20, close 0 of 20. The file is still being written into the store of the browser (mail/web/src/data/copy.ts:283), and what is at risk counts only files that the store has refused (mail/web/src/data/uploads.ts:63). On email-typed-words: no, both places are the same there.
- **heavy**, an address in To of a new mail, typed before the editor is there, while another tab adds one to the same draft. Backspace in the first tab takes out the address that the other tab has added, and leaves the one that was typed here. Nothing says so. Seen with an extra probe, not a cell of the table (wide, normal: 4 of 4). mail/web/src/write/index.tsx:88 (the last one of the list is taken, whoever put it in). On email-typed-words: the code is another one there (an address is not written into the draft before the editor comes), so this does not arise in this way.

### The form is closed or left inside of the page, and nobody is asked

Comes from: mail/web/src/lib/store.ts:133 (windows), mail/web/src/lib/back.ts:13 (settings), mail/web/src/lib/actions.ts:20 and :71 (another thread, another folder). The file in each line is where the words are held.

- **middle**, what Defty is asked. wide, normal: close, escape, other, folder, again (4 of 4); wide, slow server: close, escape, other, folder, again (4 of 4); wide, slow network: close, escape, other, folder, again (4 of 4). mail/web/src/ui/Defty.tsx:55. On email-typed-words: yes, it asks "Throw it away?".
- **middle**, the answer of Defty (not typed, only this panel has it). wide, normal: close, escape, other, folder, again (4 of 4); wide, slow server: close, escape, other, folder, again (4 of 4); wide, slow network: close, escape, other, folder, again (4 of 4). mail/web/src/ui/Defty.tsx:55. On email-typed-words: no.
- **middle**, the signature. wide, normal: close, escape, other, folder (4 of 4); wide, slow server: close, escape, other, folder (4 of 4); wide, slow network: close, escape, other, folder (4 of 4). mail/web/src/setup/Settings.tsx:104. On email-typed-words: yes, it asks "Throw it away?".
- **light**, the name of a mailbox. wide, normal: close, escape, other, folder (4 of 4); wide, slow server: close, escape, other, folder (4 of 4); wide, slow network: close, escape, other, folder (4 of 4). mail/web/src/setup/Settings.tsx:91. On email-typed-words: yes, it asks "Throw it away?".
- **light**, one more address to send from. wide, normal: close, escape, other, folder (4 of 4); wide, slow server: close, escape, other, folder (4 of 4); wide, slow network: close, escape, other, folder (4 of 4). mail/web/src/setup/Settings.tsx:114. On email-typed-words: yes, it asks "Throw it away?".
- **light**, the name of a new saved reply. wide, normal: close, other, folder (4 of 4); wide, slow server: close, other, folder (4 of 4); wide, slow network: close, other, folder (4 of 4). mail/web/src/replies/Kept.tsx:98. On email-typed-words: yes, it asks "Throw it away?".
- **middle**, the text of a new saved reply. wide, normal: close, other, folder (4 of 4); wide, slow server: close, other, folder (4 of 4); wide, slow network: close, other, folder (4 of 4). mail/web/src/replies/Kept.tsx:98. On email-typed-words: yes, it asks "Throw it away?".
- **middle**, a saved reply that is changed. wide, normal: close, other, folder (4 of 4); wide, slow server: close, other, folder (4 of 4); wide, slow network: close, other, folder (4 of 4). mail/web/src/replies/Kept.tsx:98. On email-typed-words: yes, it asks "Throw it away?".
- **light**, the name of a new agent. wide, normal: close, escape, other (4 of 4); wide, slow server: close, escape, other (4 of 4); wide, slow network: close, escape, other (4 of 4). mail/web/src/agents/Add.tsx:15. On email-typed-words: no.
- **light**, the address of a mailbox to connect. wide, normal: escape, other, folder (4 of 4); wide, slow server: escape, other, folder (4 of 4); wide, slow network: escape, other, folder (4 of 4). mail/web/src/setup/Connect.tsx:26. On email-typed-words: no.
- **middle**, the words of the automatic reply. wide, normal: close, escape, other (4 of 4); wide, slow server: close, escape, other (4 of 4); wide, slow network: close, escape, other (4 of 4). mail/web/src/rules/Away.tsx:50. On email-typed-words: yes, it asks "Throw it away?".
- **light**, the days of the automatic reply. wide, normal: close, escape, other (4 of 4); wide, slow server: close, escape, other (4 of 4); wide, slow network: close, escape, other (4 of 4). mail/web/src/rules/Away.tsx:50. On email-typed-words: yes, it asks "Throw it away?".
- **light**, the words of a rule, not yet pressed "Use them". wide, normal: escape, other (4 of 4); wide, slow server: escape, other (4 of 4); wide, slow network: escape, other (4 of 4). mail/web/src/rules/Window.tsx:136. On email-typed-words: no.
- **middle**, a rule put together and not saved. wide, normal: close, escape, other (4 of 4); wide, slow server: close, escape, other (4 of 4); wide, slow network: close, escape, other (4 of 4). mail/web/src/rules/Window.tsx:34. On email-typed-words: yes, it asks "Throw it away?".
- **light**, the name when a mail is saved as a reply. wide, normal: close, escape, other (4 of 4); wide, slow server: close, escape, other (4 of 4); wide, slow network: close, escape, other (4 of 4). mail/web/src/replies/Kept.tsx:39. On email-typed-words: yes, it asks "Throw it away?".
- **light**, an hour to snooze until. wide, normal: escape, other, again (4 of 4); wide, slow server: escape, other, again (4 of 4); wide, slow network: escape, other, again (4 of 4). mail/web/src/ui/Overlays.tsx:42. On email-typed-words: no.
- **light**, an hour to send at. wide, normal: escape, other (4 of 4); wide, slow server: escape, other (4 of 4); wide, slow network: escape, other (4 of 4). mail/web/src/ui/Overlays.tsx:42. On email-typed-words: no.
- **light**, the name of a new label. wide, normal: close, escape, other (4 of 4); wide, slow server: close, escape, other (4 of 4); wide, slow network: close, escape, other (4 of 4). mail/web/src/ui/Labels.tsx:34. On email-typed-words: no.
- **light**, the title of a task. wide, normal: close, escape, other, again (4 of 4); wide, slow server: close, escape, other, again (4 of 4); wide, slow network: close, escape, other, again (4 of 4). mail/web/src/deft/cards.tsx:54. On email-typed-words: yes, it asks "Throw it away?".
- **middle**, the text for Knowledge. wide, normal: close, escape, other, again (4 of 4); wide, slow server: close, escape, other, again (4 of 4); wide, slow network: close, escape, other, again (4 of 4). mail/web/src/deft/cards.tsx:91. On email-typed-words: yes, it asks "Throw it away?".
- **light**, the place of an event. wide, normal: close, escape, other (4 of 4); wide, slow server: close, escape, other (4 of 4); wide, slow network: close, escape, other (4 of 4). mail/web/src/deft/cards.tsx:116. On email-typed-words: yes, it asks "Throw it away?".
- **light**, the address of a link in a mail. wide, normal: escape, other, folder (4 of 4); wide, slow server: escape, other, folder (4 of 4); wide, slow network: escape, other, folder (4 of 4). mail/web/src/write/RichText.tsx:255. On email-typed-words: no.

### The page goes (loaded anew, tab closed, back in the browser) and the form was only in the page. The question of the browser looks at drafts, files and presses, not at forms

Comes from: mail/web/src/write/index.tsx:18 and mail/web/src/data/mail.ts:206. The file in each line is where the words are held.

- **middle**, a private note. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/deft/notes.ts:12. On email-typed-words: yes, the note is kept.
- **middle**, what Defty is asked. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/ui/Defty.tsx:55. On email-typed-words: no.
- **middle**, the answer of Defty (not typed, only this panel has it). wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/ui/Defty.tsx:55. On email-typed-words: no.
- **middle**, the signature. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/setup/Settings.tsx:104. On email-typed-words: no.
- **light**, the name of a mailbox. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/setup/Settings.tsx:91. On email-typed-words: no.
- **light**, one more address to send from. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/setup/Settings.tsx:114. On email-typed-words: no.
- **light**, the name of a new saved reply. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/replies/Kept.tsx:98. On email-typed-words: no.
- **middle**, the text of a new saved reply. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/replies/Kept.tsx:98. On email-typed-words: no.
- **middle**, a saved reply that is changed. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/replies/Kept.tsx:98. On email-typed-words: no.
- **light**, the name of a new agent. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/agents/Add.tsx:15. On email-typed-words: no.
- **light**, the address of a mailbox to connect. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/setup/Connect.tsx:26. On email-typed-words: no.
- **middle**, the words of the automatic reply. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/rules/Away.tsx:50. On email-typed-words: no.
- **light**, the days of the automatic reply. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/rules/Away.tsx:50. On email-typed-words: no.
- **light**, the words of a rule, not yet pressed "Use them". wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/rules/Window.tsx:136. On email-typed-words: no.
- **middle**, a rule put together and not saved. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/rules/Window.tsx:34. On email-typed-words: no.
- **light**, the name when a mail is saved as a reply. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/replies/Kept.tsx:39. On email-typed-words: no.
- **light**, an hour to snooze until. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/ui/Overlays.tsx:42. On email-typed-words: no.
- **light**, an hour to send at. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/ui/Overlays.tsx:42. On email-typed-words: no.
- **light**, the name of a new label. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/ui/Labels.tsx:34. On email-typed-words: no.
- **light**, the title of a task. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/deft/cards.tsx:54. On email-typed-words: no.
- **middle**, the text for Knowledge. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/deft/cards.tsx:91. On email-typed-words: no.
- **light**, the place of an event. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/deft/cards.tsx:116. On email-typed-words: no.
- **light**, the address of a link in a mail. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/write/RichText.tsx:255. On email-typed-words: no.

### The sign-in runs out: the page puts everything away. Drafts and begun notes come back after signing in, forms do not

Comes from: mail/web/src/ui/App.tsx:62. The file in each line is where the words are held.

- **middle**, what Defty is asked. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/ui/Defty.tsx:55. On email-typed-words: no.
- **middle**, the answer of Defty (not typed, only this panel has it). wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/ui/Defty.tsx:55. On email-typed-words: no.
- **middle**, the signature. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/setup/Settings.tsx:104. On email-typed-words: no.
- **light**, the name of a mailbox. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/setup/Settings.tsx:91. On email-typed-words: no.
- **light**, one more address to send from. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/setup/Settings.tsx:114. On email-typed-words: no.
- **light**, the name of a new saved reply. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/replies/Kept.tsx:98. On email-typed-words: no.
- **middle**, the text of a new saved reply. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/replies/Kept.tsx:98. On email-typed-words: no.
- **middle**, a saved reply that is changed. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/replies/Kept.tsx:98. On email-typed-words: no.
- **light**, the name of a new agent. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/agents/Add.tsx:15. On email-typed-words: no.
- **light**, the address of a mailbox to connect. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/setup/Connect.tsx:26. On email-typed-words: no.
- **middle**, the words of the automatic reply. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/rules/Away.tsx:50. On email-typed-words: no.
- **light**, the days of the automatic reply. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/rules/Away.tsx:50. On email-typed-words: no.
- **light**, the words of a rule, not yet pressed "Use them". wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/rules/Window.tsx:136. On email-typed-words: no.
- **middle**, a rule put together and not saved. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/rules/Window.tsx:34. On email-typed-words: no.
- **light**, the name when a mail is saved as a reply. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/replies/Kept.tsx:39. On email-typed-words: no.
- **light**, an hour to snooze until. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/ui/Overlays.tsx:42. On email-typed-words: no.
- **light**, an hour to send at. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/ui/Overlays.tsx:42. On email-typed-words: no.
- **light**, the name of a new label. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/ui/Labels.tsx:34. On email-typed-words: no.
- **light**, the title of a task. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/deft/cards.tsx:54. On email-typed-words: no.
- **middle**, the text for Knowledge. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/deft/cards.tsx:91. On email-typed-words: no.
- **light**, the place of an event. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/deft/cards.tsx:116. On email-typed-words: no.
- **light**, the address of a link in a mail. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/write/RichText.tsx:255. On email-typed-words: no.

### Signing out counts drafts and presses that have not gone out. Nothing else that was typed is named

Comes from: mail/web/src/ui/Overlays.tsx:137. The file in each line is where the words are held.

- **middle**, a private note. wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/deft/notes.ts:12. On email-typed-words: yes, the question at signing out names begun notes.
- **middle**, what Defty is asked. wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/ui/Defty.tsx:55. On email-typed-words: no.
- **middle**, the answer of Defty (not typed, only this panel has it). wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/ui/Defty.tsx:55. On email-typed-words: no.
- **middle**, the signature. wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/setup/Settings.tsx:104. On email-typed-words: no.
- **light**, the name of a mailbox. wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/setup/Settings.tsx:91. On email-typed-words: no.
- **light**, one more address to send from. wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/setup/Settings.tsx:114. On email-typed-words: no.
- **light**, the name of a new saved reply. wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/replies/Kept.tsx:98. On email-typed-words: no.
- **middle**, the text of a new saved reply. wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/replies/Kept.tsx:98. On email-typed-words: no.
- **middle**, a saved reply that is changed. wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/replies/Kept.tsx:98. On email-typed-words: no.
- **light**, the address of a mailbox to connect. wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/setup/Connect.tsx:26. On email-typed-words: no.
- **light**, the address of a link in a mail. wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/write/RichText.tsx:255. On email-typed-words: no.

## Also seen, nothing lost

Extra probes for addresses typed before the editor is there (its file was held back; 20 ways of typing, once each, in the line To, Cc and Bcc of the open editor, and typed ahead with the editor coming, the page loaded anew, and the tab closed). No address was lost in them, but for the one with another tab above. Cc and Bcc cannot be typed ahead: letters go to To until the editor is there.

- Backspace over letters, over a finished address, and until the second address is empty again: the same as in the line itself.
- The same address twice, and the page loaded anew before the editor has come: it stands there twice, and the mail that left was addressed to `ann@far.example, ann@far.example` (3 of 3). When the editor comes, or in the line itself, it stands there once. mail/web/src/write/index.tsx:88-96, the check is only in mail/web/src/write/Writing.tsx:124.
- A name with an address (`Ann Lee <ann@far.example>`, also `Ann Lee ann@far.example`), and the page loaded anew before the editor has come: opened out of Drafts it stands there whole as "not an email address", and Send stops with these words (3 of 3). Nothing is lost, the person has to press it and finish it again. When the editor comes in the same page it is read as name and address. Same place in the code.
- A name with a comma in it (`Lee, Ann <ann@far.example>`, also in quotes): becomes two, "Lee" as no address and Ann with hers, in the line itself too. mail/web/src/write/People.tsx (`onKey`, the comma finishes).
- Another tab adds an address while the editor is not there: both stay when the first tab goes on typing, finishes a half address, or loads the page anew (3 of 3 each).
- The same draft open in two tabs with the editor there, an address added in the second while the first has one finished or half typed, in To, Cc and Bcc, normal and slow network: all addresses are kept (36 of 36).
- All ten ways to write a mail or an answer were run ten more times each, alone, with reload, tab, back and expired (wide, normal): kept 400 of 400.

## Asked, fine

- Signing out with a draft that is not saved yet (all ways to write but the draft of Defty; at normal speed only some of them, because the others are saved by then): "There is 1 draft that is not saved. Wait a moment, or it is lost."
- An address in To in two tabs (new-to twotabs): both versions are kept, and the page shows "Two versions of this draft" or "3 versions of this draft" (once with the same address in two of the three) to choose from.

## Nothing that a person would miss

- The words of a search (search: escape, back, again, reload, tab, signout, expired). `mail/web/src/ui/List.tsx`.

## Faults of the test

- twotabs for new-cc and new-bcc at every speed, new-to at the slow network, new-subject at the slow server and the slow network: nothing that the second tab should have typed is on the server afterwards, and the test does not say whether it was typed at all, because it swallows that error. The word of the first tab was kept. mail/test/e2e/hand/typing.e2e.ts:268. For To, Cc and Bcc it was looked at with an extra probe that checks that the address stands in the second tab: kept 36 of 36 (see above). The subject was looked at in the same way at normal speed and at the slow network: both words are kept (6 of 6).
- defty and defty-says at the slow server (back, reload, tab, expired), away and away-days at the slow network (back, reload, tab): the test presses the key before the page knows that Defty is offered, or does not wait until the window is there. It says "lost" without having looked. In the losses above these 14 cells are counted as they were with a repaired copy, run alone. mail/test/e2e/hand/typing.e2e.ts:123, :149 and :150.
- new-to twotabs: the test does not hear the question about the versions, because its words stand in a heading that comes later or begin with a number, and says "twice" or "wrong place". mail/test/e2e/hand/typing.e2e.ts:191.
- new-text on the phone, all of its cells: the offered person lies over the line Subject after the address was typed, and the test waits in vain to press it. mail/test/e2e/hand/typing.e2e.ts:129.
- reply on the phone, every cell that comes back to it: the button is called "Go on with your reply" when there is a draft, and the test looks for "Reply". mail/test/e2e/hand/typing.e2e.ts:100.
- The numbers of the phone, and of the 14 cells, come from a copy of the test in which these faults are repaired (Enter after the address; both names of the button; the headings; the waiting). Everything else on the wide screen comes from the test as it is. The copy is not on this branch; claude/email-typing-table has since repaired the three faults of the phone and of the versions too (e9676880).

## Not run

- The test does not look whom a mail goes to. That was looked at once more in every cell in which a mail is sent (new-text, reply, all, ahead) at normal speed on both screens: 92 of 92 went to the right one. Not at the slow speeds, and not with more than one person in the mail that is answered.
- A phone has no keys for typing ahead of the editor, so those probes ran on the wide screen only. The places other than mails and answers (settings, windows, note, Defty) are not asked on the phone by this test.
- Firefox and WebKit: Playwright could not download them here, the network of this machine does not allow its hosts.
