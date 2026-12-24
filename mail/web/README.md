# The web client

React, no other library for the screen. The server is spoken to only through `src/data/`.

```sh
npm run dev                                                   # with a small Deft and a real server: http://localhost:5190
                                                              # made-up mail and no server: http://localhost:5190/stand-in.html
npx vitest run web                                            # the data, without a browser
npx playwright test -c web/playwright.config.ts               # journeys, the frame, accessibility, then speed alone
npx playwright test -c web/playwright.config.ts journeys      # one of them
PICTURES=1 npx playwright test -c web/playwright.config.ts pictures   # every state, light and dark, into test-results/pictures
```

`npm run e2e` runs the same journeys, and the whole way through the real server (`test/e2e`). It leaves out the speed test, which is measured alone.

| Folder | What is in it |
| --- | --- |
| `src/data/` | The mail as the page knows it. `mail.ts` holds it together, `book.ts` rows and lists, `rows.ts` what a press does to a row, `drafts.ts` what is written, `waiting.ts` what waits, `copy.ts` the local copy, `stream.ts` the events, `session.ts` who is signed in, `start.ts` and `frame.ts` the two homes |
| `src/data/stand-in/` | A made-up server inside the page that answers the whole contract. Not in the built client |
| `src/lib/` | State of the screen, keys, words, times, the page of one message |
| `src/ui/` | The screens |
| `src/write/` | Writing an answer. Thin, see below |
| `src/search/`, `src/setup/` | Places for the next sessions, see below |
| `e2e/` | Tests in a browser. `states.ts` lists every state |

## How the data works

- **What the server said and what the person pressed are kept apart.** `book.base` is the server's. Presses that wait lie over it, in order. A refusal only takes the press away.
- **Every press keeps the server's number of its moment** (`Waiting.server`), also over a reload and a new sign-in. Email's server refuses what was pressed before a restore.
- **The local copy** is one IndexedDB database for each Deft address, workspace and person: the inbox and opened threads of 30 days, 1,000 threads at most. After 30 days without an answer of the server it is thrown away; unsent writing stays.
- **A row with a lower `version` never replaces a newer one.** Only after a restore everything starts again.
- The screen reads with `useMail(select)` and `useApp(select)`. A selector must give the same thing back while nothing it reads has changed: pick a value, do not build an object.
- `mail.act(ids, what)` for threads, `mail.later({ name, at, in }, thread)` for the rest that may wait, `mail.call(name, …)` for questions.

## A message on the screen

`src/lib/html.ts` cleans the server's HTML once more and writes it into a frame that runs no script and loads nothing from outside. The page inside the frame, the settings of the second cleaning and the measuring are in `shared/message-page.ts`, where the server's tests send hostile mail at them too. It is measured in the same moment, so the text is there with the first paint. A mail without colours of its own takes ours, also in the dark. Everything else stands on white paper, as its sender expects.

## Clean places

Each has the names the screens already call. Keep the names, build what is behind them.

- **`src/write/`**: an answer in plain text is there, all the way. In `index.tsx`: `compose(mode, { to })`, `openDraft(id)`, `sendDraft(id, { sure })` and `takeBack(out)`. New messages and forwarding only say that they are not built. `Writing.tsx` is the editor, `<Writing draft thread />`; it is loaded with the thread and shown when `writing` in the store is the id of a draft in `mail.drafts`: at the foot of its thread, or in place of a thread for a new message. `text.ts` makes HTML of what is typed and back, so a draft with looks of its own loses them at the first change: that ends with the real editor. `mail.drafts.write(id, change)` keeps every change on the device at once and saves it a moment later. `mail.send(id, { goAt, sure })` sends, also offline. `one.mayHaveGone` must be shown before sending; then send with `sure`. Times for later: `timeItems` in `ui/Overlays.tsx`. Mark the editor with `data-editor`, so that Ctrl K stays its own.
- **`src/search/index.tsx`**: `<Results text />` stands in place of the list while `search` in the store is not null. The field and `/` are there.
- **`src/setup/index.tsx`**: `<Setup what />` for `'settings'`, `'connect'` (also shown by itself when there is no mailbox) and `{ reconnect: id }`. A sign-in at Google or Microsoft comes back with a `code` and a `state` that this browser did not ask Deft for: `mail.asked(state)` is false then.

## What the page needs from the server

- The page policy must allow styles in tags and pictures from `blob:` and `data:`; the frames of the mails inherit it.
- Deft sends the browser back to `/signed-in?code=…&state=…`.
- `/t/<thread id>` and `/#/t/<thread id>` open one thread.

## How it looks

![The inbox in three groups](docs/inbox.webp)
![A thread, dark, with what Deft knows beside it](docs/thread-dark.webp)

More in [docs/](docs/): an [invitation](docs/invitation.webp), a [mail with looks of its own](docs/mail-with-looks.webp), [many chosen](docs/chosen.webp), the [keyboard map](docs/keys.webp), the [wide menu](docs/menu-wide.webp), [offline](docs/offline.webp), the [end of a session](docs/session-ended.webp), and on a phone the [inbox](docs/phone-inbox.webp), a [thread](docs/phone-thread-dark.webp) and the [places](docs/phone-places.webp). All people and mail in them are made up.

The design is the clickable prototype on the branch `claude/email-screens`. Colours, pictures of the made-up colleagues and the logo come from [Deft](https://github.com/Maneek21/Deft), AGPL-3.0-only. Fonts: Instrument Sans, Literata and JetBrains Mono, SIL Open Font License 1.1. Icons: Lucide, ISC. DOMPurify: Apache-2.0 or MPL-2.0. React: MIT.
