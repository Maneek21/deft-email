# What is still lost on 4b158e87

Head of the app: `4b158e87f2746684ec5d36f7a70de27f8b755a1f` (keep/typed). Date: 2026-12-28. Chromium 1243 of Playwright 1.63.0, screen 1280x800 (project `desk`), only the test server of the repo, no real mail. Machine: 4 cores, 15 GB. The code of the app on this branch is that head. Nothing in the app and no test helper was changed.

Decided: the task names 86c38f75 for the three older files. The branch claude/email-typing-table-3 stands at `7a9038a1` by now, one commit later. The files here are from that newer one: it has the finished result, and two mends in the test (it waits for the button "Ask Defty", and it loads the page anew before it calls the note in two tabs gone). So the table says "wrong place" for a note that 86c38f75 would call "LOST". It is the same thing that a person sees.

New files: this one, and `note-two-tabs.e2e.ts`, the copy of one cell with more steps.

## Part A: a note in two tabs, slow server

The steps of the cell: a note is begun in tab 1 ("Quince 5001"). Tab 2 is opened, shows the same begun note, "Medlar 7" is typed behind it, "Add note" is pressed, and 1.5 seconds later tab 2 is closed. Then tab 1 is looked at. The server does everything at once and answers after 3 seconds.

### Numbers

| What was run | Workers | Runs | Kept | Not found in tab 1 and not on the server |
|---|---|---|---|---|
| the cell of the table, `note twotabs slow` | 4 | 12 | 4 | 8 |
| the cell of the table, `note twotabs slow` | 1 | 12 | 12 | 0 |
| the copy | 4 | 12 | 5 | 7 |
| the copy | 1 | 12 | 12 | 0 |
| the copy, tab 2 opened while the first press of tab 1 has no answer yet (`ORDER=during`) | 1 | 6 | 0 | 6 |
| the same | 4 | 8 | 0 | 8 |
| the copy, tab 2 opened after that answer (`ORDER=after`) | 4 | 8 | 8 | 0 |

The number of workers is not the cause. It only decides which of two things comes first (see "Why").

An earlier state of the copy, with other notes about what it saw, lost 2 of 12, 12 of 12, 3 of 8 and 8 of 8 with 4 workers, and 0 of 12 with 1. What is measured moves the moment a little, so the share of lost runs says nothing. That is why `ORDER` was added.

### What was found in the lost runs

The same in all 7 lost runs of the copy, and in all 14 with `ORDER=during`:

| Place | What is there |
|---|---|
| the field of tab 1 | empty. Beside the mail there is no note and no word that one is waiting |
| the server | nothing |
| the store of the browser, `waiting` | one press, `addNote`, with all of the words ("Quince 5001Medlar 7"). No tab has taken it (`taken` is missing) |
| the server after 10 more seconds in which nothing was touched | nothing |
| the server after a new tab was opened | the note is there, once, 3.0 to 3.2 seconds after the new tab began (that is when the first slow answer has come) |
| the page after 30 seconds | the note stands in the new tab, and now in tab 1 too. `waiting` is empty |

3 more runs watched tab 1 for 120 seconds instead of 10: the server still had nothing, and a new tab brought the note each time.

### What a person sees

They press "Add note" in the second tab. The note stands there as "Saving, for you alone". They close that tab. In the first tab the field, where the beginning of the note stood, is now empty, and no note is there. It looks as if the note was thrown away. Nothing asks, and nothing says that a note is waiting.

Do the words come back by themselves? Not in the tab that stays open. Yes as soon as Email is opened or loaded anew in the same browser: 24 of 24. So the words are not gone, but nobody tells the person. Who does not open Email anew, or types the note a second time, has it missing or twice.

### Why

Two things come together. All lines are on 4b158e87, under mail/web/src.

1. **The note of tab 2 has to wait behind a press of tab 1.** Proved.
   - Tab 1 marks the mail as read 0.3 seconds after it was opened (`lib/actions.ts:27`). That press lies in the store until its answer is here, 3 seconds later.
   - Tab 2 begins in this time and reads that press as something of its own that waits (`data/mail.ts:310`).
   - Two presses about the same thread go one after the other (`data/out.ts:19` and `:21` to `:24`), and the first one is taken by tab 1 (`data/copy.ts:249`, "busy"). So tab 2 puts the thread aside for 1.5 seconds (`data/out.ts:30` and `:45`), and the note with it. Tab 2 is closed before it may go.
   - The proof: in every lost run the store held, right before tab 2 closed, the press "read", taken by tab 1, and the note, taken by nobody; and tab 2 had sent no note. With the first press on its way 14 of 14 were lost, and with its answer there 0 of 8. A look into tab 2 while it ran showed that it asked the store for the press of tab 1, found it taken, and asked again after 1.5 seconds.
2. **No tab that is already open looks for what another tab has left.** Proved for 120 seconds; that it never happens is my reading of the code.
   - What waits in the store is read in one place only, when a page starts (`data/mail.ts:306` to `:310`). When a tab hears of news from other tabs it reads the drafts and the files, and not what waits (`catchUp`, `data/mail.ts:218`, and `written`, `data/copy.ts:281`).
   - The field of tab 1 is emptied, because tab 2 has said that the begun note is done (`ui/Rail.tsx:71`, heard in `deft/notes.ts:43`). That happens when "Add note" is pressed and not when the server has the note.

My reading, not measured: the same can happen to everything else that is pressed in a tab which is closed early and that waits behind a press of another tab about the same thread (a label, a snooze, a task). And with one tab only the note would wait in the same way until Email is opened again, but then there is no other tab that shows an empty field.

### Commands of part A

In `mail/`, after `npm ci`; `npx tsc -p tsconfig.json` and `npx tsc -p tsconfig.web.json` are clean (the second one has the tests of this folder).

```
TYPING=measure npx playwright test --project desk --trace off --workers 4 --repeat-each 12 test/e2e/hand/typing.e2e.ts -g "note twotabs slow"
TYPING=measure npx playwright test --project desk --trace off --workers 1 --repeat-each 12 test/e2e/hand/typing.e2e.ts -g "note twotabs slow"
npx playwright test --project desk --trace off --workers 4 --repeat-each 12 test/e2e/hand/note-two-tabs.e2e.ts
npx playwright test --project desk --trace off --workers 1 --repeat-each 12 test/e2e/hand/note-two-tabs.e2e.ts
ORDER=during npx playwright test --project desk --trace off --workers 1 --repeat-each 6 test/e2e/hand/note-two-tabs.e2e.ts
ORDER=during npx playwright test --project desk --trace off --workers 4 --repeat-each 8 test/e2e/hand/note-two-tabs.e2e.ts
ORDER=after npx playwright test --project desk --trace off --workers 4 --repeat-each 8 test/e2e/hand/note-two-tabs.e2e.ts
ORDER=during WATCH=120000 npx playwright test --project desk --trace off --workers 3 --repeat-each 3 test/e2e/hand/note-two-tabs.e2e.ts
```

## Part B: what was lost on 3c1b9c7d, measured again on 4b158e87

The older result names 70 cells that were lost on the wide screen at normal speed. Each was run on this head, with `TYPING=measure` and project `desk`:

- once at normal speed, 6 workers side by side (no test failed for lack of time; the longest took 15 of its 90 seconds);
- every one that was still lost three more times alone, with one worker. "link signout" too, because it was asked about something else (see below);
- all 70 once at speed `slow`, 6 workers.

| | Runs | Kept | Asked | Lost | Wrong place |
|---|---|---|---|---|---|
| normal, first run | 70 | 0 | 4 | 66 | 0 |
| normal, three times alone | 201 (67 cells) | 0 | 3 | 198 | 0 |
| slow, once | 70 | 0 | 4 | 66 | 0 |

Every cell gave the same answer in all of its runs. By weight: **heavy 0, middle 16 cells in 7 places, light 50 cells in 14 places** (and "link signout", light, which is lost whenever the draft around it is saved already).

### Mended since the older head: 3 cells

- **The words of a rule, typed and not yet pressed "Use them": back, reload, tab.** The browser asks now before the page goes, at normal and at slow speed. The window counts these words while they are typed (`mail/web/src/rules/Window.tsx:39`).

Not mended, although the table says "asked": **the address of a link, signout**. The question is about the draft around the link ("There is 1 draft that is not saved"), which was still being saved in that moment. It does not name the link. In 3 extra runs the test waited until the draft was saved: nothing was asked, and the address was gone, 3 of 3. (That wait was put into a copy of the test which is not on this branch.)

### By place

First run at normal speed. "Alone" and "slow" count the lost ones. Ways out: close = its button, escape, other = another thread or a press beside the window, folder, again = closed and opened with its key at once, reload, tab = tab closed and a new one, back = back in the browser and forward, expired = the sign-in runs out, signout.

| Place | Cells | Kept | Asked | Lost | Alone | Slow | Weight | Lost at |
|---|---|---|---|---|---|---|---|---|
| the answer of Defty | 10 | 0 | 0 | 10 | 30 of 30 | 10 of 10 | middle | expired, close, escape, other, folder, again, back, reload, tab, signout |
| the signature | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | middle | expired |
| the text of a new saved reply | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | middle | expired |
| a saved reply that is changed | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | middle | expired |
| the words of the automatic reply | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | middle | expired |
| a rule that is put together and not saved | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | middle | expired |
| the text for Knowledge | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | middle | expired |
| the name of a mailbox | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | light | expired |
| one more address to send from | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | light | expired |
| the name of a new saved reply | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | light | expired |
| the name of a new agent | 7 | 0 | 0 | 7 | 21 of 21 | 7 of 7 | light | expired, close, escape, other, back, reload, tab |
| the address of a mailbox to connect | 8 | 0 | 0 | 8 | 24 of 24 | 8 of 8 | light | expired, escape, other, folder, back, reload, tab, signout |
| the days of the automatic reply | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | light | expired |
| the words of a rule, not yet "Use them" | 4 | 0 | 3 | 1 | 3 of 3 | 1 of 4 | light | expired |
| the name when a mail is saved as a reply | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | light | expired |
| an hour to snooze until | 7 | 0 | 0 | 7 | 21 of 21 | 7 of 7 | light | expired, escape, other, again, back, reload, tab |
| an hour to send at | 6 | 0 | 0 | 6 | 18 of 18 | 6 of 6 | light | expired, escape, other, back, reload, tab |
| the name of a new label | 7 | 0 | 0 | 7 | 21 of 21 | 7 of 7 | light | expired, close, escape, other, back, reload, tab |
| the title of a task | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | light | expired |
| the place of an event | 1 | 0 | 0 | 1 | 3 of 3 | 1 of 1 | light | expired |
| the address of a link in a mail | 8 | 0 | 1 | 7 | 21 of 24 | 7 of 8 | light | expired, escape, other, folder, back, reload, tab |
| **All** | **70** | **0** | **4** | **66** | **198 of 201** | **66 of 70** | | |

### What a person sees, for each lost cell

The pictures of all 66 lost cells of the first run were looked at: the empty field is there each time. The file is where the words are held; all files are under mail/web/src.

**The sign-in runs out while something is open (21 cells, `expired`).** In all 21 the page puts everything away and shows the sign-in. Drafts come back afterwards, these do not. To press the button that saves does not help: that press is what finds the sign-in gone. Cause: `ui/App.tsx:62` clears all windows and the settings, and the words are only in the form.

| Cell | Weight | What a person sees | File |
|---|---|---|---|
| defty-says expired | middle | The panel of Defty is empty. The answer has to be asked for, and paid for, once more. | ui/Defty.tsx:57 |
| signature expired | middle | The field of the signature has what was saved last, and the new text is gone. | setup/Settings.tsx:107 |
| saved-text expired | middle | The form for a new saved reply is closed. Opened again, its text is empty. | replies/Kept.tsx:98 |
| saved-change expired | middle | The saved reply has its old text, without the change. | replies/Kept.tsx:98 |
| away expired | middle | "Out of office" is off, and its words are empty. They may think that it was switched on. | rules/Away.tsx:52 |
| rule-whole expired | middle | The rule begins again from the mail, without the condition that was added. | rules/Window.tsx:35 |
| page expired | middle | The window has the text of the mail again, without what was added to it. | deft/cards.tsx:94 |
| box-name expired | light | The mailbox has its old name. | setup/Settings.tsx:94 |
| send-as expired | light | The field for the address is empty. | setup/Settings.tsx:117 |
| saved-name expired | light | The name of the new saved reply is empty. | replies/Kept.tsx:98 |
| agent expired | light | The name of the new agent is empty, and what was ticked is as at the beginning. | agents/Add.tsx:15 |
| connect expired | light | The field for the address is empty. | setup/Connect.tsx:27 |
| away-days expired | light | "Until" has the day again that the page proposes. | rules/Away.tsx:52 |
| rule expired | light | The word for the rule is empty. | rules/Window.tsx:39 |
| save-as expired | light | The reply is still a draft, and the name for it is empty. | replies/Kept.tsx:39 |
| snooze expired | light | "Another time" says tomorrow at nine again. | ui/Overlays.tsx:45 |
| send-later expired | light | The mail is still a draft, and "Another time" says tomorrow at nine again. | ui/Overlays.tsx:45 |
| label expired | light | The name of the new label is empty. | ui/Labels.tsx:36 |
| task expired | light | The task has the title again that the page proposes. | deft/cards.tsx:54 |
| event expired | light | The place of the event is empty. | deft/cards.tsx:119 |
| link expired | light | The mail is still there, and the field for the address of the link is empty. | write/RichText.tsx:255 |

**It is closed or left inside the page (22 cells).** Nothing asks. "Throw it away?" does not come, because these places do not say that something was typed in them (`useTyped` and `useLeave`, `setup/unsaved.ts:18` and `:20`; the question itself is `lib/store.ts:141`).

| Cells | Weight | What a person sees | File |
|---|---|---|---|
| defty-says close, escape, other, folder, again | middle | The panel closes or another mail comes, and when they come back the answer of Defty is gone. | ui/Defty.tsx:57 |
| agent close, escape, other | light | The window closes at once. Opened again, the name is empty. | agents/Add.tsx:15 |
| connect escape, other, folder | light | The page to connect a mailbox goes away. Opened again, the address is empty. | setup/Connect.tsx:27 |
| snooze escape, other, again | light | The menu closes. Opened again, it says tomorrow at nine. | ui/Overlays.tsx:45 |
| send-later escape, other | light | The menu closes and the mail stays. Opened again, it says tomorrow at nine. | ui/Overlays.tsx:45 |
| label close, escape, other | light | The window closes at once. Opened again, the name is empty. | ui/Labels.tsx:36 |
| link escape, other, folder | light | The field for the link closes, and the mail stays. Opened again, the address is empty. | write/RichText.tsx:255 |

**The page is loaded anew, the tab is closed, or the browser goes back (21 cells).** The browser does not ask, because it looks at the same count (`setup/unsaved.ts:23`), and that is 0.

| Cells | Weight | What a person sees | File |
|---|---|---|---|
| defty-says back, reload, tab | middle | Email opens anew. In the panel of Defty the answer is gone. | ui/Defty.tsx:57 |
| agent back, reload, tab | light | Email opens anew. In "Add an agent" the name is empty. | agents/Add.tsx:15 |
| connect back, reload, tab | light | Email opens anew. In "Connect a mailbox" the address is empty. | setup/Connect.tsx:27 |
| snooze back, reload, tab | light | The menu is closed. Opened again, it says tomorrow at nine. | ui/Overlays.tsx:45 |
| send-later back, reload, tab | light | The mail is in Drafts. The hour says tomorrow at nine again. | ui/Overlays.tsx:45 |
| label back, reload, tab | light | The window is closed. Opened again, the name is empty. | ui/Labels.tsx:36 |
| link back, reload, tab | light | The mail is in Drafts. The field for the link is closed, and its address is empty. | write/RichText.tsx:255 |

**Signed out by hand (2 cells).** The window "Sign out of Email?" names drafts, notes, questions and forms. It does not name these, because it reads the same count (`ui/Overlays.tsx:142`).

| Cell | Weight | What a person sees | File |
|---|---|---|---|
| defty-says signout | middle | They sign out without a warning. When they are back the answer of Defty is gone. | ui/Defty.tsx:57 |
| connect signout | light | They sign out without a warning. When they are back the address is empty. | setup/Connect.tsx:27 |

That these counts are the cause is my reading of the code. It fits all 45 cells: places that call `useTyped` are asked about, and these do not call it.

### Two more losses of the older result

- **A file for a new mail** (back, reload, tab; the older head lost it now and then on a busy machine, 4 of 108). Here 3 of 3 kept, and 36 of 36 with twelve side by side. That is no proof that it is mended: `mail/web/src/data/uploads.ts` is the same on both heads.
- **A note in two tabs**: still there, see part A.

### Commands of part B

```
TYPING=measure npx playwright test --project desk --trace off --workers 6 -g "<the 70 cells> quick:" test/e2e/hand/typing.e2e.ts
TYPING=measure npx playwright test --project desk --trace off --workers 1 --repeat-each 3 -g "<67 cells> quick:" test/e2e/hand/typing.e2e.ts
TYPING=measure npx playwright test --project desk --trace off --workers 6 -g "<the 70 cells> slow:" test/e2e/hand/typing.e2e.ts
TYPING=measure npx playwright test --project desk --trace off --workers 12 --repeat-each 12 -g " (new-file back|new-file reload|new-file tab) quick:" test/e2e/hand/typing.e2e.ts
```

The filter is made of the names of the cells, as in " (signature expired|agent close|...) quick:".

## Extra: the branch has moved

keep/typed became `7c1443629a1abb139575029a0dadbad9ce8c40eb` during the run. Everything above is about 4b158e87. Only the note in two tabs was run on the newer one too, in a folder of its own:

- `ORDER=during`, 4 workers, 8 runs: after about 8 seconds the note is still nowhere in tab 1 and not on the server (8 of 8). But then the tab that stayed open sends it by itself, about 12 seconds after the other tab was closed (8 of 8).
- the cell of the table, 4 workers, 12 runs: 12 kept. That cell waits ten seconds more before it calls the note gone, so it can miss the time in between.

So there the words do come back by themselves. For about 12 seconds the field is still empty and nothing says why. Part B was not run on the newer head.

## Not run

- The 426 other cells of the wide screen, the phone, and the speed `late`: not asked for.
- Firefox and WebKit: they are not on this machine.
- A note in two tabs at other speeds, and other presses left behind in a closed tab.
