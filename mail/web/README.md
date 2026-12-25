# The web client

React, no other library for the screen. The server is spoken to only through `src/data/`.

```sh
npm run dev                                                   # with a small Deft and a real server: http://localhost:5190
                                                              # made-up mail and no server: http://localhost:5190/stand-in.html
npx vitest run web                                            # the data, without a browser
npx playwright test -c web/playwright.config.ts               # journeys, the frame, accessibility, then speed alone
npx playwright test -c web/playwright.config.ts journeys      # one of them
npx playwright test -c web/playwright.config.ts --project=real-desk --project=real-phone   # the same journeys on the real server
PICTURES=1 npx playwright test -c web/playwright.config.ts pictures   # every state, light and dark, into test-results/pictures
```

`npm run e2e` runs the same journeys, and the whole way through the real server (`test/e2e`). It leaves out the speed test, which is measured alone.

| Folder | What is in it |
| --- | --- |
| `src/data/` | The mail as the page knows it. `mail.ts` holds it together, `book.ts` rows and lists, `rows.ts` what a press does to a row, `drafts.ts` what is written, `uploads.ts` the files that go up, `waiting.ts` what waits, `copy.ts` the local copy, `stream.ts` the events, `session.ts` who is signed in, `start.ts` and `frame.ts` the two homes |
| `src/data/stand-in/` | A made-up server inside the page that answers the whole contract. Not in the built client |
| `src/lib/` | State of the screen, keys, words, times, the page of one message |
| `src/ui/` | The screens |
| `src/write/` | Writing, sending, and everything a mail of ours can become on its way |
| `src/deft/` | The cards for a task, a page and an event, the links, what nobody can say is there, and the way to Deft and back for one more permission |
| `src/team/` | Who may do what in a mailbox |
| `src/search/` | Looking for mail |
| `src/setup/` | The first run, connecting and signing in again, the settings |
| `e2e/` | Tests in a browser. `states.ts` lists every state (`write-states.ts` those of writing, search and setup, `deft-states.ts` those of Deft and of sharing), `hand.ts` what a hand does when it writes |

## How the data works

- **What the server said and what the person pressed are kept apart.** `book.base` is the server's. Presses that wait lie over it, in order. A refusal only takes the press away.
- **Every press keeps the server's number of its moment** (`Waiting.server`), also over a reload and a new sign-in. Email's server refuses what was pressed before a restore.
- **The local copy** is one IndexedDB database for each Deft address, workspace and person: the inbox and opened threads of 30 days, 1,000 threads at most. After 30 days without an answer of the server it is thrown away; unsent writing stays.
- **A row with a lower `version` never replaces a newer one.** Only after a restore everything starts again.
- **Several tabs are one person.** Before every try a tab takes the waiting thing in one step in the browser's store, or finds that it was stopped or done elsewhere. Without a line nothing is taken, so everything can still be stopped in every tab.
- **`mail.unsure`** holds what was meant for Deft and of which nobody knows whether it was made. It goes out no more by itself: `mail.tryAgainFor(one)` or `mail.settled(one)`.
- **A mailbox that was taken away** leaves with its threads, notes, links and panels (`mail.disconnected`, `mail.onGone`), and an answer that was on its way does not bring it back.
- The screen reads with `useMail(select)` and `useApp(select)`. A selector must give the same thing back while nothing it reads has changed: pick a value, do not build an object.
- `mail.act(ids, what)` for threads, `mail.later({ name, at, in }, thread)` for the rest that may wait, `mail.call(name, …)` for questions.

## A message on the screen

`src/lib/html.ts` cleans the server's HTML once more and writes it into a frame that runs no script and loads nothing from outside. The page inside the frame, the settings of the second cleaning and the measuring are in `shared/message-page.ts`, where the server's tests send hostile mail at them too. It is measured in the same moment, so the text is there with the first paint. A mail without colours of its own takes ours, also in the dark. Everything else stands on white paper, as its sender expects.

## Writing

- **`src/write/index.tsx`** is what the rest of the page calls: `compose(mode, { to, subject, text })`, `openDraft(id)`, `sendDraft(id, { sure, goAt, people })`, `stopSending(id)`, `takeBack(out)`, `changeTime(out, at)`, `discard(id)`, `answerInvite(…)`, `leaveList(…)`. The editor (`Writing.tsx`) comes with the thread and is not part of the first load. It is shown when `writing` in the store is the id of a draft in `mail.drafts`: at the foot of its thread, in place of a thread for a new message, over the whole page on a phone.
- **`RichText.tsx`** is the field, on Squire. What is pasted or dropped is built anew by `clean.ts`: words, bold, italic, lists, links, quotes, tables and pictures that came with it, nothing else. A saved draft keeps the looks it has. A picture in the text is an upload whose place is `mail-file:<id>`, as the contract says.
- **`mail.drafts.write(id, change)`** keeps every change on the device at once and saves it a moment later, and each second while a person types on. `mail.drafts.state(id)` is what the small word beside Send says: `saved`, `saving`, `here` (on this device only) or `not`. `mail.drafts.twins(id)` are other versions of the same draft (`versionOf`): both are shown and the person chooses.
- **`check.ts`** decides what stands in the way of sending, one thing after the other. Only some of it can be passed with "Send anyway".
- **A press waits** in `mail.waiting` with its own key until the server answers. `mail.unsend(draft)` and `mail.stop(one)` take it away only while nothing can have left (`Waiting.left`).
- **`ui/Sending.tsx`** has the words and the buttons for each `SendState` and `hold`. What nobody can say was sent never gets a button that sends it again.
- Mark every field that takes keys for itself with `data-editor`, so that the shortcuts rest there.

## Search and setup

- `<Results text />` stands in place of the list while `search` in the store is not null. `found` in the store maps each hit to the message where the words stand. While the server answers `more: 'asking'` it is asked again by itself.
- `<Setup what />` is for `'settings'`, `'connect'` (also shown by itself when there is no mailbox) and `{ reconnect: id }`. A sign-in at Google or Microsoft comes back with a `code` and a `state` that this browser did not ask Deft for: `arrive.ts` keeps the other half for an hour and hands both in.

## The stand-in

`standIn.turn(name, …)` in the console of `stand-in.html` changes the made-up world: `offline`, `arrive`, `restore`, `nextSend` (how the next mail ends), `onItsWay` (a mail in any state), `draftBy` (a draft of an agent), `changeDraft` (the same draft from another device), `askProvider` (the provider is still looking), `refuse` (it does not do the last thing that was done to a thread), `keepBack` (it does not hand over the text of a mail), `join` (two threads become one), `may` (what the person may do in a mailbox), `cannotSend`, `largest`, `shareWith` (somebody changes who sees a mailbox), `stands` (how a thing stands in Deft, or `gone`). Fields: `refuseNext`, `refuseFile`, `fileMs`, `backup`, `loseDeft` (the next answer of Deft is lost), `moreProjects`. Addresses at `gmail.example`, `outlook.example`, `own.example` and `found.example` show the other ways to connect; the password `wrong` is refused.

`e2e/real.ts` gives the real server the same mail and turns these switches into what they stand for. A journey that uses one without a counterpart there is left out on the real server, and says so.

## What the page needs from the server

- The page policy must allow styles in tags and pictures from `blob:` and `data:`; the frames of the mails inherit it.
- Deft sends the browser back to `/signed-in?code=…&state=…`.
- `/t/<thread id>` and `/#/t/<thread id>` open one thread. `?press=` behind it is for the server alone, and goes from the address.

## How it looks

![The inbox in three groups](docs/inbox.webp)
![A thread, dark, with what Deft knows beside it](docs/thread-dark.webp)
![An answer with a list and a file](docs/writing.webp)

More in [docs/](docs/): [search](docs/search.webp), [connecting a mailbox](docs/connect.webp), the [settings](docs/settings-dark.webp), an [invitation](docs/invitation.webp), a [mail with looks of its own](docs/mail-with-looks.webp), [many chosen](docs/chosen.webp), the [keyboard map](docs/keys.webp), the [wide menu](docs/menu-wide.webp), [offline](docs/offline.webp), the [end of a session](docs/session-ended.webp), and on a phone the [inbox](docs/phone-inbox.webp), a [thread](docs/phone-thread-dark.webp), the [editor](docs/phone-writing.webp) and the [places](docs/phone-places.webp). All people and mail in them are made up.

The design is the clickable prototype on the branch `claude/email-screens`. Colours, pictures of the made-up colleagues and the logo come from [Deft](https://github.com/Maneek21/Deft), AGPL-3.0-only. Fonts: Instrument Sans, Literata and JetBrains Mono, SIL Open Font License 1.1. Icons: Lucide, ISC. DOMPurify: Apache-2.0 or MPL-2.0. React and Squire: MIT.
