# What becomes of typed words, measured in the browser

Head of the app: `3c1b9c7d47bb785009fb29148469af45025cdc1d` (email/17-nothing-typed-is-lost; it had not moved). Date: 2026-12-28. Chromium 1243 of Playwright 1.63.0, only the test server of the repo. The code of the app on this branch is that head; the only files beside it are typing.e2e.ts, typing-known.ts and this one.

How it was run: a new server and a new database for each cell, and a port for each worker. The first run had eight cells side by side at normal speed. Every cell that was lost on the wide screen at normal speed was then run three more times with nothing beside it.

Asked counts when the app asks ("Throw it away?", the window for signing out, two versions of a draft) and when the browser itself asks before the page goes. After "Throw it away?" the test presses "Keep it" and looks whether the words still stand there: they did each time.

## Totals

First run of each cell. "Nothing missed": the words of a search. "Test fault": the test was wrong, not the app.

| Screen | Speed | Cells | Kept | Asked | Lost | Wrong place | Nothing missed | Test fault |
|---|---|---|---|---|---|---|---|---|
| wide | normal | 496 | 312 | 105 | 70 | 0 | 7 | 2 |
| phone | normal | 126 | 124 | 2 | 0 | 0 | 0 | 0 |

Real losses, one line each below: 39. Heavy 0, middle 10, light 29. One line is one place and one cause; its cells stand in it. The same line covers all speeds.


## Real losses

Ways out: close = its button, escape, other = another thread or a press beside the window, folder, again = closed and opened with its key at once, reload, tab = tab closed and a new one, back = back in the browser and forward, expired = the sign-in runs out, signout. Counts: lost in so many of so many runs.


### The sign-in runs out while a form is open. The page puts everything away and shows the sign-in; drafts, begun notes and questions to Defty come back afterwards, forms do not. Pressing the button that saves does not help, that press is what finds the sign-in gone

Comes from: mail/web/src/ui/App.tsx:62 (all windows and the settings are cleared), and the words are only in the form. The file in each line is where the words are held.

- **middle**, the answer of Defty (not typed; only this panel has it, and asking again costs again). wide, normal: expired (4 of 4). mail/web/src/ui/Defty.tsx:57
- **middle**, the signature. wide, normal: expired (4 of 4). mail/web/src/setup/Settings.tsx:107
- **middle**, the text of a new saved reply. wide, normal: expired (4 of 4). mail/web/src/replies/Kept.tsx:98
- **middle**, a saved reply that is changed. wide, normal: expired (4 of 4). mail/web/src/replies/Kept.tsx:98
- **middle**, the words of the automatic reply. wide, normal: expired (4 of 4). mail/web/src/rules/Away.tsx:53
- **middle**, a rule that is put together and not saved. wide, normal: expired (4 of 4). mail/web/src/rules/Window.tsx:35
- **middle**, the text for Knowledge. wide, normal: expired (4 of 4). mail/web/src/deft/cards.tsx:92
- **light**, the name of a mailbox. wide, normal: expired (4 of 4). mail/web/src/setup/Settings.tsx:94
- **light**, one more address to send from. wide, normal: expired (4 of 4). mail/web/src/setup/Settings.tsx:117
- **light**, the name of a new saved reply. wide, normal: expired (4 of 4). mail/web/src/replies/Kept.tsx:98
- **light**, the name of a new agent. wide, normal: expired (4 of 4). mail/web/src/agents/Add.tsx:15
- **light**, the address of a mailbox to connect. wide, normal: expired (4 of 4). mail/web/src/setup/Connect.tsx:26
- **light**, the days of the automatic reply. wide, normal: expired (4 of 4). mail/web/src/rules/Away.tsx:53
- **light**, the words of a rule, typed and not yet pressed "Use them". wide, normal: expired (4 of 4). mail/web/src/rules/Window.tsx:139
- **light**, the name when a mail is saved as a reply. wide, normal: expired (4 of 4). mail/web/src/replies/Kept.tsx:39
- **light**, an hour to snooze until. wide, normal: expired (4 of 4). mail/web/src/ui/Overlays.tsx:45
- **light**, an hour to send at. wide, normal: expired (4 of 4). mail/web/src/ui/Overlays.tsx:45
- **light**, the name of a new label. wide, normal: expired (4 of 4). mail/web/src/ui/Labels.tsx:36
- **light**, the title of a task. wide, normal: expired (4 of 4). mail/web/src/deft/cards.tsx:52
- **light**, the place of an event. wide, normal: expired (4 of 4). mail/web/src/deft/cards.tsx:116
- **light**, the address of a link in a mail. wide, normal: expired (4 of 4). mail/web/src/write/RichText.tsx:255

### The place is closed or left inside the page. These places do not tell the page that something was typed in them (`useTyped` or `useLeave` in mail/web/src/setup/unsaved.ts:9 and :11), so "Throw it away?" does not come

Comes from: the missing call in the file of each line; the question itself is mail/web/src/lib/store.ts:141. The file in each line is where the words are held.

- **middle**, the answer of Defty (not typed; only this panel has it, and asking again costs again). wide, normal: close, escape, other, folder, again (4 of 4). mail/web/src/ui/Defty.tsx:57
- **light**, the name of a new agent. wide, normal: close, escape, other (4 of 4). mail/web/src/agents/Add.tsx:15
- **light**, the address of a mailbox to connect. wide, normal: escape, other, folder (4 of 4). mail/web/src/setup/Connect.tsx:26
- **light**, an hour to snooze until. wide, normal: escape, other, again (4 of 4). mail/web/src/ui/Overlays.tsx:45
- **light**, an hour to send at. wide, normal: escape, other (4 of 4). mail/web/src/ui/Overlays.tsx:45
- **light**, the name of a new label. wide, normal: close, escape, other (4 of 4). mail/web/src/ui/Labels.tsx:36
- **light**, the address of a link in a mail. wide, normal: escape, other, folder (4 of 4). mail/web/src/write/RichText.tsx:255

### The page is loaded anew, the tab is closed, or the browser goes back. The same places do not count as typed, so the browser does not ask either

Comes from: mail/web/src/setup/unsaved.ts:14 looks at `typed`, and it is 0. For the words of a rule: they are noted in a ref (mail/web/src/rules/Window.tsx:39 and :141), and the window counts them only when it is drawn again, which happens when their menu closes. The file in each line is where the words are held.

- **middle**, the answer of Defty (not typed; only this panel has it, and asking again costs again). wide, normal: back, reload, tab (4 of 4). mail/web/src/ui/Defty.tsx:57
- **light**, the name of a new agent. wide, normal: back, reload, tab (4 of 4). mail/web/src/agents/Add.tsx:15
- **light**, the address of a mailbox to connect. wide, normal: back, reload, tab (4 of 4). mail/web/src/setup/Connect.tsx:26
- **light**, the words of a rule, typed and not yet pressed "Use them". wide, normal: back, reload, tab (4 of 4). mail/web/src/rules/Window.tsx:139
- **light**, an hour to snooze until. wide, normal: back, reload, tab (4 of 4). mail/web/src/ui/Overlays.tsx:45
- **light**, an hour to send at. wide, normal: back, reload, tab (4 of 4). mail/web/src/ui/Overlays.tsx:45
- **light**, the name of a new label. wide, normal: back, reload, tab (4 of 4). mail/web/src/ui/Labels.tsx:36
- **light**, the address of a link in a mail. wide, normal: back, reload, tab (4 of 4). mail/web/src/write/RichText.tsx:255

### Signing out names drafts, notes, questions and forms, and does not name these

Comes from: mail/web/src/ui/Overlays.tsx:142 counts `typed`, and it is 0. The file in each line is where the words are held.

- **middle**, the answer of Defty (not typed; only this panel has it, and asking again costs again). wide, normal: signout (4 of 4). mail/web/src/ui/Defty.tsx:57
- **light**, the address of a mailbox to connect. wide, normal: signout (4 of 4). mail/web/src/setup/Connect.tsx:26
- **light**, the address of a link in a mail. wide, normal: signout (1 of 4). mail/web/src/write/RichText.tsx:255

## Notes to single cells

- The address of a link, signout: alone, the page asked in all three runs, but about the draft around it ("There is 1 draft that is not saved"), which was still being saved. When the draft is saved already, nothing is asked. The link is never named.
- The hour to send at: only the hour typed in the menu and not yet used is meant here. The hour of a mail that was refused after Send later is another case, which no cell of this table walks.

## Nothing that a person would miss

- The words of a search. Wide, normal: escape, back, again, reload, tab, signout, expired (4 of 4). mail/web/src/ui/List.tsx.

## Faults of the test, mended on this branch

- The words of a rule, escape and other (wide, normal): the menu of the word closes and its window stays. The app keeps the words for when that menu is opened again (mail/web/src/rules/Window.tsx:139); the test did not open it. It does now, and both cells are kept. mail/test/e2e/hand/typing.e2e.ts, `ruleWord`.
- The window "Throw it away?" was not known to the test, and "another folder" stopped at it. Both are in the test now.
- Signing out: the test looked at the question only for drafts. It looks at it for every place now.
- The browser's own question before the page goes was known already: the test hears it, says yes, and counts the cell as asked.

## Not run

- Firefox and WebKit: Playwright could not download them, the network of this machine refuses its hosts.
- Not yet in this version of the file: both slow speeds on both screens. They follow.
