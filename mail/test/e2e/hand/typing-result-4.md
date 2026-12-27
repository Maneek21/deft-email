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

## Part B

Follows.
