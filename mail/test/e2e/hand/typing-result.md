# What becomes of typed words, measured in the browser

Head of the app: `3c1b9c7d47bb785009fb29148469af45025cdc1d` (email/17-nothing-typed-is-lost, as it stood when the run began). Date: 2026-12-28. Chromium 1243 of Playwright 1.63.0, only the test server of the repo. The code of the app on this branch is that head; the only files beside it are typing.e2e.ts, typing-known.ts and this one.

How it was run: a new server and a new database for each cell, and a port of its own for each worker. First run: eight cells side by side at normal speed, twelve at the slow speeds. Every cell lost at normal speed was run three more times with nothing beside it. Every cell lost at a slow speed was run three more times with twelve side by side, and two cells of each cause and slow speed three times more with nothing beside them (signature expired, task expired, label close, agent escape, agent reload, snooze tab, connect signout, defty-says signout: 48 runs, all lost). Pictures were looked at for cells of every cause.

Asked counts when the app asks ("Throw it away?", the window for signing out, two versions of a draft) and when the browser itself asks before the page goes. After "Throw it away?" the test presses "Keep it" and looks whether the words still stand there: they did each time.

## Totals

First run of each cell. "Nothing missed": the words of a search. "Test fault": the test was wrong, not the app.

| Screen | Speed | Cells | Kept | Asked | Lost | Wrong place | Nothing missed | Test fault |
|---|---|---|---|---|---|---|---|---|
| wide | normal | 496 | 312 | 105 | 70 | 0 | 7 | 2 |
| wide | slow server | 496 | 308 | 106 | 70 | 1 | 7 | 4 |
| wide | slow network | 496 | 315 | 105 | 69 | 0 | 7 | 0 |
| phone | normal | 126 | 124 | 2 | 0 | 0 | 0 | 0 |
| phone | slow server | 126 | 116 | 10 | 0 | 0 | 0 | 0 |
| phone | slow network | 126 | 116 | 10 | 0 | 0 | 0 | 0 |

Real losses, one line each below: 40. Heavy 0, middle 11, light 29. One line is one place and one cause; its cells stand in it. The same line covers all speeds.


## Real losses

Ways out: close = its button, escape, other = another thread or a press beside the window, folder, again = closed and opened with its key at once, reload, tab = tab closed and a new one, back = back in the browser and forward, expired = the sign-in runs out, signout. Counts: lost in so many of so many runs.


### The sign-in runs out while a form is open. The page puts everything away and shows the sign-in; drafts, begun notes and questions to Defty come back afterwards, forms do not. Pressing the button that saves does not help, that press is what finds the sign-in gone

Comes from: mail/web/src/ui/App.tsx:62 (all windows and the settings are cleared), and the words are only in the form. The file in each line is where the words are held.

- **middle**, the answer of Defty (not typed; only this panel has it, and asking again costs again). wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/ui/Defty.tsx:57
- **middle**, the signature. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/setup/Settings.tsx:107
- **middle**, the text of a new saved reply. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/replies/Kept.tsx:98
- **middle**, a saved reply that is changed. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/replies/Kept.tsx:98
- **middle**, the words of the automatic reply. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/rules/Away.tsx:53
- **middle**, a rule that is put together and not saved. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/rules/Window.tsx:35
- **middle**, the text for Knowledge. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/deft/cards.tsx:92
- **light**, the name of a mailbox. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/setup/Settings.tsx:94
- **light**, one more address to send from. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/setup/Settings.tsx:117
- **light**, the name of a new saved reply. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/replies/Kept.tsx:98
- **light**, the name of a new agent. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/agents/Add.tsx:15
- **light**, the address of a mailbox to connect. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/setup/Connect.tsx:26
- **light**, the days of the automatic reply. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/rules/Away.tsx:53
- **light**, the words of a rule, typed and not yet pressed "Use them". wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/rules/Window.tsx:139
- **light**, the name when a mail is saved as a reply. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/replies/Kept.tsx:39
- **light**, an hour to snooze until. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/ui/Overlays.tsx:45
- **light**, an hour to send at. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/ui/Overlays.tsx:45
- **light**, the name of a new label. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/ui/Labels.tsx:36
- **light**, the title of a task. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/deft/cards.tsx:52
- **light**, the place of an event. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/deft/cards.tsx:116
- **light**, the address of a link in a mail. wide, normal: expired (4 of 4); wide, slow server: expired (4 of 4); wide, slow network: expired (4 of 4). mail/web/src/write/RichText.tsx:255

### The place is closed or left inside the page. These places do not tell the page that something was typed in them (`useTyped` or `useLeave` in mail/web/src/setup/unsaved.ts:9 and :11), so "Throw it away?" does not come

Comes from: the missing call in the file of each line; the question itself is mail/web/src/lib/store.ts:141. The file in each line is where the words are held.

- **middle**, the answer of Defty (not typed; only this panel has it, and asking again costs again). wide, normal: close, escape, other, folder, again (4 of 4); wide, slow server: close, escape, other, folder, again (4 of 4); wide, slow network: close, escape, other, folder, again (4 of 4). mail/web/src/ui/Defty.tsx:57
- **light**, the name of a new agent. wide, normal: close, escape, other (4 of 4); wide, slow server: close, escape, other (4 of 4); wide, slow network: close, escape, other (4 of 4). mail/web/src/agents/Add.tsx:15
- **light**, the address of a mailbox to connect. wide, normal: escape, other, folder (4 of 4); wide, slow server: escape, other, folder (4 of 4); wide, slow network: escape, other, folder (4 of 4). mail/web/src/setup/Connect.tsx:26
- **light**, an hour to snooze until. wide, normal: escape, other, again (4 of 4); wide, slow server: escape, other, again (4 of 4); wide, slow network: escape, other, again (4 of 4). mail/web/src/ui/Overlays.tsx:45
- **light**, an hour to send at. wide, normal: escape, other (4 of 4); wide, slow server: escape, other (4 of 4); wide, slow network: escape, other (4 of 4). mail/web/src/ui/Overlays.tsx:45
- **light**, the name of a new label. wide, normal: close, escape, other (4 of 4); wide, slow server: close, escape, other (4 of 4); wide, slow network: close, escape, other (4 of 4). mail/web/src/ui/Labels.tsx:36
- **light**, the address of a link in a mail. wide, normal: escape, other, folder (4 of 4); wide, slow server: escape, other, folder (4 of 4); wide, slow network: escape, other, folder (4 of 4). mail/web/src/write/RichText.tsx:255

### The page is loaded anew, the tab is closed, or the browser goes back. The same places do not count as typed, so the browser does not ask either

Comes from: mail/web/src/setup/unsaved.ts:14 looks at `typed`, and it is 0. For the words of a rule: they are noted in a ref (mail/web/src/rules/Window.tsx:39 and :141), and the window counts them only when it is drawn again, which happens when their menu closes. The file in each line is where the words are held.

- **middle**, the answer of Defty (not typed; only this panel has it, and asking again costs again). wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/ui/Defty.tsx:57
- **light**, the name of a new agent. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/agents/Add.tsx:15
- **light**, the address of a mailbox to connect. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/setup/Connect.tsx:26
- **light**, the words of a rule, typed and not yet pressed "Use them". wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/rules/Window.tsx:139
- **light**, an hour to snooze until. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/ui/Overlays.tsx:45
- **light**, an hour to send at. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/ui/Overlays.tsx:45
- **light**, the name of a new label. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/ui/Labels.tsx:36
- **light**, the address of a link in a mail. wide, normal: back, reload, tab (4 of 4); wide, slow server: back, reload, tab (4 of 4); wide, slow network: back, reload, tab (4 of 4). mail/web/src/write/RichText.tsx:255

### Signing out names drafts, notes, questions and forms, and does not name these

Comes from: mail/web/src/ui/Overlays.tsx:142 counts `typed`, and it is 0. The file in each line is where the words are held.

- **middle**, the answer of Defty (not typed; only this panel has it, and asking again costs again). wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/ui/Defty.tsx:57
- **light**, the address of a mailbox to connect. wide, normal: signout (4 of 4); wide, slow server: signout (4 of 4); wide, slow network: signout (4 of 4). mail/web/src/setup/Connect.tsx:26
- **light**, the address of a link in a mail. wide, normal: signout (1 of 4). mail/web/src/write/RichText.tsx:255

### A file was added, and the page goes in the same moment (tab closed, page loaded anew, back in the browser). The draft is there afterwards without its file, and the browser did not ask. It happens now and then, when the machine is busy: the file is still being written into the store of the browser

Comes from: mail/web/src/data/uploads.ts:63: a file counts as at risk only after the store has refused it (:80), and not while it is still being written (:76); mail/web/src/write/index.tsx:18 asks only for what is at risk. The file in each line is where the words are held.

- **middle**, a file for a new mail (the weights name no file). wide, normal: back (1 of 13), tab (2 of 13); wide, slow server: reload (1 of 28); wide, slow network: tab (1 of 13). mail/web/src/data/uploads.ts:63 and :76

## Kept, but in the wrong place

- A private note, and the same in a second tab (wide, slow server; 1 of 4, and with twelve side by side 8 of 60). "Add note" was pressed in the second tab, the note stood there as "Saving, for you alone", and that tab was closed before the note had gone out. The note lies in the store of the browser. The tab that stays open does not show it and does not send it, and its field is empty. When the page is loaded anew the note goes out (5 of 5 looked at). mail/web/src/data/mail.ts:308: a tab reads what waits in the store only when it starts.

## Notes to single cells

- The file for a new mail: 108 further runs with fourteen side by side (nine cells, twelve each) lost it 4 times, and 24 further runs of reload none. The counts in its line hold all of these runs. Alone (3 runs of reload, slow server) it was kept.
- The address of a link, signout, at the slow speeds: the page asked, about the draft around the link and not about the link; both cells are counted as asked. At normal speed, alone, the page asked in all three runs, but about the draft around it ("There is 1 draft that is not saved"), which was still being saved. When the draft is saved already, nothing is asked. The link is never named.
- The hour to send at: only the hour typed in the menu and not yet used is meant here. The hour of a mail that was refused after Send later is another case, which no cell of this table walks.

## Nothing that a person would miss

- The words of a search. Wide, all three speeds: escape, back, again, reload, tab, signout, expired (4 of 4). mail/web/src/ui/List.tsx.

## Faults of the test, mended on this branch

- The words of a rule, escape and other (wide, normal): the menu of the word closes and its window stays. The app keeps the words for when that menu is opened again (mail/web/src/rules/Window.tsx:139); the test did not open it. It does now, and both cells are kept. mail/test/e2e/hand/typing.e2e.ts, `ruleWord`.
- What Defty is asked: back, reload, tab, expired (wide, slow server): the test pressed the key D before the page knew that Defty is offered, and then found no panel (4 of 4). It waits for the button "Ask Defty" now. All 30 cells of this place at the slow speeds were run once more with that: 28 kept, 2 asked.
- The window "Throw it away?" was not known to the test, and "another folder" stopped at it. Both are in the test now.
- Signing out: the test looked at the question only for drafts. It looks at it for every place now.
- The browser's own question before the page goes was known already: the test hears it, says yes, and counts the cell as asked.

- For the note in two tabs the test loads the page anew before it says that the note is gone.

## The app moved while this was measured

email/17-nothing-typed-is-lost became `0d64a24df154fc2aaffdb6fa9a1bddcadcf3c5b7` during the run; everything above is about 3c1b9c7d. The wide screen at normal speed was run once on the newer one, with the same test: 496 cells, 315 kept, 108 asked, 66 lost, 7 where nothing is missed. What is different there: the words of a rule not yet pressed "Use them" are asked about at back, reload and tab. The address of a link at signing out was asked about in that run, which it is now and then here too. Every other loss of that screen and speed came again, and nothing new was lost. The slow speeds and the phone were not run on it.

## Not run

- Firefox and WebKit: Playwright could not download them, the network of this machine refuses its hosts.
- On the phone only new mails and answers are walked (126 cells a speed); the other places are not part of the test there, nor are Escape and the keys.
- The hour of Send later after a refusal, and 'Quote the mail' off and on: no cells of this table.
