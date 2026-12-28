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

`test-results/pictures/index.html` shows them side by side. `PICTURES=2` makes them twice as sharp. The workflow `mail-pictures.yml` does the same on GitHub when somebody starts it by hand, and keeps them for 14 days.

`npm run e2e` runs the same journeys, and the whole way through the real server (`test/e2e`). It leaves out the speed test, which is measured alone.

| Folder | What is in it |
| --- | --- |
| `src/data/` | The mail as the page knows it. `mail.ts` holds it together, `book.ts` rows and lists, `rows.ts` what a press does to a row, `drafts.ts` what is written, `versions.ts` when two versions of a draft are one, `uploads.ts` the files that go up, `waiting.ts` what waits, `copy.ts` the local copy, `forms.ts` what stood in forms when a sign-in ran out, `stream.ts` the events, `session.ts` who is signed in, `tabs.ts` which tabs are open, `start.ts` the start at its own address, `names.ts` whose mail a window is for that Deft has opened. Loaded right after the first picture: `out.ts` what was pressed goes out, `written.ts` what is written is kept in the browser's store, `saving.ts`, `upload.ts`, `reading.ts`, `signing.ts`, `tidy.ts`, `restored.ts`. Loaded where they are needed: `framed.ts` with `frame.ts` in a frame of Deft, `for.ts` in that window ([FRAME.md](FRAME.md)) |
| `src/data/stand-in/` | A made-up server inside the page that answers the whole contract. Not in the built client |
| `src/lib/` | State of the screen, keys (`commands.ts`) and what else people call them (`also.ts`), what a person does with threads (`actions.ts`, and in `deeds.ts` what is only done from a menu, a window or a thread), what lies over the list and how it goes away (`back.ts`), words, times, the page of one message |
| `src/ui/` | The screens. `Part.tsx` loads what comes after the first list, and says so when a part fails |
| `src/write/` | Writing, sending, and everything a mail of ours can become on its way |
| `src/replies/` | Saved replies: `words.ts` what one becomes on its way into a mail and out of it, `Slash.tsx` the list beside the line, `Kept.tsx` where they are named, changed and sorted |
| `src/rules/` | Rules and the automatic reply: `Window.tsx` the sentence whose words are pressed and changed, `words.ts` a rule in words and what a new one begins with, `Kept.tsx` the list in the settings, `Line.tsx` what a thread says of them, `do.ts` what is done with them and the way back, `Away.tsx` and `AwayLine.tsx` out of office. `early.ts` comes with the windows: it adds the two commands and asks the one question |
| `src/deft/` | The cards for a task, a page and an event, the links, what nobody can say is there, and the way to Deft and back for one more permission. The panel of Defty is `src/ui/Defty.tsx` |
| `src/team/` | Who may do what in a mailbox, and whose a thread is: `Give.tsx` the window "Give to", `give.ts` the press and what a colleague has given. `early.ts` comes with the windows and adds the commands |
| `src/agents/` | Assistants with a key: `index.tsx` who has one and what they did, `Add.tsx` the window that makes one, `words.ts` the rights in words and the lines to paste for each program, `asks.tsx` what an agent asks about a draft |
| `src/search/` | Looking for mail. `here.ts` answers from this device without a line |
| `src/setup/` | The first run, connecting and signing in again, the settings |
| `src/hand/` | Email at hand like an app. `early.ts` hears from the first moment on what comes from outside (a pressed address, a pressed notice), `index.ts` comes two seconds after the first list (the worker, the number on the icon, a newer version), `push.ts` switches the notices of this device on and off, `device.ts` knows its name and how Email is installed on it |
| `worker.ts`, `files.ts` | The worker beside the page: it opens the page without a line and shows notices. The build gives it the list of the files |
| `public/` | The manifest and the icons |
| `e2e/` | Tests in a browser. `states.ts` lists every state (`write-states.ts` those of writing, search and setup, `habit-states.ts` those of waiting for an answer, saved replies and names, `second-states.ts` those of a typed time, a muted thread, dragged rows and an answer that archives, `rule-states.ts` those of rules and out of office, `whose-states.ts` those of whose a thread is, `device-states.ts` those of the device in the settings, `agent-states.ts` those of the agents, `deft-states.ts` those of Deft and of sharing, `defty-states.ts` those of asking Defty, `signed-out-states.ts` what comes back after a sign-in that had run out, `more-states.ts` waiting, broken, empty and very full ones with the mail in `odd-mail.ts`), `hand.ts` what a hand does when it writes, `real.ts` the real server, `tabs.e2e.ts` two tabs, closed tabs and lost answers on it. `keys`, `touch`, `focus` what the hands expect, `ends` parts and mail that are not there, `words` that the sentences are true, `typed-note`, `typed-refused`, `typed-leave`, `typed-saving`, `typed-signed-out` and `typed-quote` that nothing a person has typed gets lost, `motion` what moves and for how long, `toasts` that a message covers nothing, `large` letters twice as large and a page enlarged four times, `heard` what a screen reader is told. `axe.ts` runs the rules of axe |

## How the data works

- **What the server said and what the person pressed are kept apart.** `book.base` is the server's. Presses that wait lie over it, in order. A refusal only takes the press away.
- **Every press keeps the server's number of its moment** (`Waiting.server`), also over a reload and a new sign-in. Email's server refuses what was pressed before a restore.
- **The local copy** is one IndexedDB database for each Deft address, workspace and person: the inbox and opened threads of 30 days, 1,000 threads at most. After 30 days without an answer of the server it is thrown away; unsent writing and what stood in forms stay.
- **A row with a lower `version` never replaces a newer one.** Only after a restore everything starts again.
- **Several tabs are one person.** Before every try a tab takes the waiting thing in one step in the browser's store, or finds that it was stopped or done elsewhere. Without a line nothing is taken, so everything can still be stopped in every tab.
- **A draft of the server is one record** in the browser's store, whichever tab began it or heard of it. Its first name is a key made here; the step to the server's id takes the waiting press, the files and the other version along in one transaction, and `mail.drafts.all` leads whoever still holds the key to the id.
- **A private note that was begun** lies in the store of the browser with every letter, by person and thread (`noting` in `deft/notes.ts`). All windows show the same one. It goes along when threads are joined, and away when it is said, emptied, or the person signs out by hand.
- **Each record says which tab wrote it (`by`) and which words these are (`mark`).** A tab writes over words it has seen, and over its own. Words of another tab that it has not seen stay, and its own are kept beside them with a key and files of their own (`of`). `onParted` tells the editor which of the two it goes on with.
- **A save or a send that left and has no answer is repeated word for word** (`Writing.going`, `Waiting.what.request`) before anything newer is said.
- **What the browser does not keep** stays in memory and is tried again. `mail.atRisk()` counts it, for the one warning before the page is left. The other tabs hear of it through a lock of the browser with the number in its name.
- **A session of somebody else** in the store ends this tab, and this tab never ends that session (`mail.foreign`). Whoever has to look first whose it is calls `mail.enter(may)`: when it is not theirs, nothing is shown, and it stays as it is.
- **`mail.gate`** is what stands in place of the mail in a frame of Deft and in a window that Deft has opened (`Gate` in `ui/SignIn.tsx`). It calls nobody by name. `mail.call` gives no answer any more when the session it was asked with is over; whoever waits for something else looks at `mail.life` afterwards.
- **Two things can be away, and the page says which:** this device has no line, or Email does not answer. `noLine` and `whenBack` in `lib/store.ts` have the words for both.
- **While there is no line** the page asks by itself with growing pauses, and begins the stream again after a sleep or a minute out of sight (`mail.seen`).
- **Rows that the page fetched by itself** go in with `book.show`, which changes no number. `book.tell` is for what the server tells of its own accord.
- **`mail.unsure`** holds what was meant for Deft and of which nobody knows whether it was made. It goes out no more by itself: `tryAgainFor(mail, one)` (`deft/drafts.ts`) or `mail.settled(one)`. Where `open.anew` stands, trying again never helps: the person looks in Deft, and the card that went along with the press opens again with another key. A task, a page or an event that Deft has refused stands there too (`open.no`), with why and with its card, until the person opens it again or leaves it.
- **A mailbox that was taken away** leaves with its threads, notes, links and panels (`mail.disconnected`, `mail.onGone`), and an answer that was on its way does not bring it back.
- The screen reads with `useMail(select)` and `useApp(select)`. A selector must give the same thing back while nothing it reads has changed: pick a value, do not build an object.
- **What was typed in a form** goes only after one question, the same everywhere: a form closes through `useLeave(changed, go)` in `setup/unsaved.ts`, and whatever leads away from the settings or from the panel of Defty looks with `asks` in `lib/store.ts` first. While a form is saved its `fields` rest (`useSaving`), and it closes with `closeWindow`, which takes no other window away.
- **When the sign-in runs out what was typed in a form is kept** (`setup/forms.ts`, `data/forms.ts`) and stands there again after the next one. A new form does two things for it: it gives `useLeave` or `useTyped` a name and what stands in it, and begins with `useCame(name)`. Its element has that name as `data-form`, for the cursor. A form that asks nothing when it is closed uses `useKept`. The name begins with the kind of its window when it has one (`WINDOWS`). What was typed comes back to the tab that it was typed in; that of a closed tab comes to the next page that signs in, one window at a time. Never give it a password or a key.
- `mail.act(ids, what)` for threads, `mail.later({ name, at, in }, thread)` for the rest that may wait, `mail.call(name, …)` for questions.

## A message on the screen

`src/lib/html.ts` cleans the server's HTML once more and writes it into a frame that runs no script and loads nothing from outside. The page inside the frame, the settings of the second cleaning and the measuring are in `shared/message-page.ts`, where the server's tests send hostile mail at them too. It is measured in the same moment, so the text is there with the first paint. A mail without colours of its own takes ours, also in the dark. Everything else stands on white paper, as its sender expects.

## Writing

- **`src/write/index.tsx`** is what the rest of the page calls: `compose(mode, { to, subject, html })`, `openDraft(id)`, `sendDraft(id, { sure, goAt, people, archive })`, `stopSending(id)`, `takeBack(out)`, `changeTime(out, at)`, `leaveList(…)`. What an answer begins with is in `answer.ts`, and what happens from Send on in `going.ts`. The editor (`Writing.tsx`) comes with the thread and is not part of the first load, and neither is what happens when somebody turns away from it (`away.ts`). It is shown when `writing` in the store is the id of a draft in `mail.drafts`: at the foot of its thread, in place of a thread for a new message, over the whole page on a phone.
- **`RichText.tsx`** is the field, on Squire. What is pasted or dropped is built anew by `clean.ts`: words, bold, italic, lists, links, quotes, tables and pictures that came with it, nothing else, whatever the clipboard says of itself. `forEditor` is for words that were saved elsewhere and are shown in the page itself: their looks stay, but no styles, names or addresses that this page would follow. The address of a picture from outside waits in `data-away` and goes back with the words. A saved draft keeps the looks it has. A picture in the text is an upload whose place is `mail-file:<id>`, as the contract says.
- **An answer that begins before the text of its mail is here** is a draft without `answers` and without people, from its first letter on (`typeAhead` in `index.tsx`). The editor fills them in when the text comes (`lacks`, `comes`), and sends nothing before that. So words that were typed too early need no place of their own, and nobody has to think of them at a sign-out or when the page goes.
- **`mail.drafts.write(id, change)`** keeps every change on the device at once and saves it a moment later, and each second while a person types on. `mail.drafts.state(id)` is what the small word beside Send says: `saved`, `saving`, `here` (on this device only) or `not`. `mail.drafts.twins(id)` are other versions of the same draft (`versionOf`): both are shown and the person chooses.
- **`check.ts`** decides what stands in the way of sending, one thing after the other. Only some of it can be passed with "Send anyway".
- **A press waits** in `mail.waiting` with its own key until the server answers. `unsend(mail, draft)` and `stop(mail, one)` (`data/stopping.ts`) take it away only while nothing can have left (`Waiting.left`). The press holds what the person saw (`what.saw`): when the draft is another mail by the time it is its turn, or warns of something that was not on the screen, nothing goes and the person is asked. A mail goes only after the first list of drafts is here. `mail.inDoubt(one)`: it has left, and nobody can say yet what became of it. "Not sent" is said only when the server said so.
- **`ui/Sending.tsx`** has the words and the buttons for each `SendState` and `hold`. What nobody can say was sent never gets a button that sends it again.
- **In the text Ctrl K makes a link of marked words**, and changes the one the cursor is in. Otherwise it opens the commands, and what the editor offers (`editor.commands` in `lib/back.ts`) stands first there: a link, a reminder, the saved replies.
- **A saved reply goes into the text and nowhere else** (`Rich.insert`). It is cleaned like what is pasted, and each picture in it becomes a file of the draft.
- Mark every field that takes keys for itself with `data-editor`, so that the shortcuts rest there.

## Asking Defty

- `asking` in the store is the thread whose panel is open. It stands above whatever is written there, and on a phone in the same screen as the editor. Opening it closes nothing, and opening a reply does not close it.
- **The answer stays as long as the page.** It has cost something, so the last one about a thread stands in the panel again when it is opened again, until something else is asked, it was put into a reply, or a newer message has come. It is written down nowhere and goes with the sign-in. A question goes with the panel: when that goes, by whatever way, its request ends (`AbortController`), and what comes later is not looked at. Only the settings end nothing: the mail of the panel stays under them, out of sight (`data-under`), until they are closed. It is no `Waiting`, so neither is kept over a reload.
- **The permission comes first.** Without it the panel has one button, which goes to Deft for it, and no field. What is typed there is written down nowhere, so it would be gone on that way. When the permission was taken back after something was typed, Deft gets a tab of its own.
- Each press makes a new key. A line that breaks counts as a lost answer, because nobody can say here how far the question got.
- `editor.put` in `lib/back.ts` puts plain words where the cursor stood last, as when they are pasted. It may be called in the same moment in which the editor opens. Squire says nothing of a change then, so `put` itself says that something was written.
- As long as nothing is offered, `lookForDefty` in `deft/allow.ts` asks again: when the person comes back to the page, when Deft shows the frame again, and at most once a minute while they go from mail to mail. From then on only the panel asks.
- The panel takes its room from the end of the mail, and what stood there moves up with it. Whoever reads further up stays where they are, also when it opens.

## Keys, and the way back

- **What a key does is decided by what is on the screen** (`onKey` in `lib/commands.ts`), never by where the focus is. Keys for threads work only while the list or the thread has the page. Escape, `?` and Ctrl K work everywhere. A control keeps its own keys. The frame of a mail hands its keys on, so they follow the same rules.
- **An action is only for what is seen:** the open thread, or rows that are chosen and in the list (`targets`, `seen` in `lib/actions.ts`). What was chosen goes with the list it was chosen in.
- **A row is dragged onto the menu with the mouse** (`ui/drag.ts`). `data-to` says where a line of the menu leads, and what takes these rows there is what "Move to" and "Label" do. It works on what is drawn, hears only a mouse, and comes with the parts after the first list.
- **The box over the list** (`HeadBox`) chooses what is loaded, and the bar beside it says when more than that is in the place.
- **The right button of the mouse opens the menu of a row**, or of all that are chosen when it is one of them (`at` in the store is where). It is the same menu as "More" and has the same keys beside its words.
- **The menu has names from 1600 px on**, until somebody chooses (`wide` in the store is null before that).
- **A command that comes late brings its key along** (`COMMANDS` and `KEYS`): `lib/mute.ts` with the thread and the menus.
- **`lib/typed.ts` reads a time that is typed**, by the clock and the language it is given. Its test is a table: a new way to say something is one more line there. `ui/Times.tsx` is the one menu for all times.
- **`lib/back.ts` holds the order in which things close**, for Escape and for the way back of a phone. The state of the screen gives the layers; a menu or a window puts itself on top with `useWindow`, and `useFocusInside` does that for them. Each open thing is one step in the history of the browser on a phone. When the browser does not answer within half a second, the steps are counted anew.
- **The focus is set in a layout effect**, together with what opens. A thread that was asked for with `intoThread(id)` takes it when it is drawn, and no other one does.

## Parts

- The first load holds the list and what keeps the mail safe, and weighs 125 KB at most (`e2e/build.test.ts`). Everything else is a `part(…)`: `ahead()` fetches it when the page rests, the settings and connecting once the first list stands. A part that is here is drawn at once.
- What stands over the list or beside it is asked for at once, while the mail is read, and never pushes the rows: the first ones are drawn together with a notice (`notices` in `List.tsx`), and the first places of the wide menu stand there until its rest comes below them.
- A module that both the first list and a part use goes wholly into the first load. So what only parts need stands in a file of its own.
- A part that breaks or does not come shows a sentence and "Try again" in its place. When the server answers and the file is still not there, the page is loaded anew: it is from before an update.
- `styles/later.css` holds the looks of all parts, with `shared.css` for what several of them wear, and is loaded before each. `mail.css` and `controls.css` hold those of the list.
- The visible height of the page is kept on the root (`--view-height`, `--view-top`, `--under`), so windows and messages stay above the keyboard of a phone.

## Sizes and movement

- **Letters, line heights and what depends on them are in `rem`, and the widths at which the page changes are in `em`.** So whoever sets larger letters in the browser gets the layout that has room for them. The heights of the rows are worked out in `List.tsx` and follow `lib/letters.ts`. Gaps and icons stay in pixels.
- **What is looked for first comes first in a row**: who, what about, what they want. Names of labels give their room to the subject and leave their mark.
- **Nothing moves longer than 200 ms**, nothing moves the text that is being read, and with less motion nothing moves. The row that leaves is closed by `close()` in `ui/motion.ts`. Mail that arrives by itself is just there.
- **A message at the foot lies over nothing.** `--toasts` is how high the messages are, and what stands under them gives way: the list, the words above the tools of a phone, a window. `e2e/toasts.e2e.ts` looks at every width.
- **A group with nothing in it takes no room.** Only "Needs you" stays, because it is good news.
- What waits keeps the place of what comes. A picture that was not asked for has a box with its description.

## Search and setup

- `<Results text />` stands in place of the list while `search` in the store is not null. `found` in the store maps each hit to the message where the words stand. While the server answers `more: 'asking'` it is asked again by itself.
- `<Setup what />` is for `'settings'`, `'connect'` (also shown by itself when there is no mailbox) and `{ reconnect: id }`. A sign-in at Google or Microsoft comes back with a `code` and a `state` that this browser did not ask Deft for: `going.ts` keeps the other half for an hour, `arrive.ts` sees who comes back, and both halves are handed in.

## Rules, and out of office

- **The sentence is the form** (`sentence` in `rules/words.ts`): pieces of text, and words with a `part` that opens a menu. The same pieces stand in the settings as plain text, so what is read there is what is pressed here.
- **What a rule begins with** (`startOf`): the sender, somebody from outside before a colleague, and what the person has done with that thread in this visit (`mail.befores` has how it stood). Out of Ctrl K it speaks of the threads of the last message at the foot, because what was just filed is often out of sight.
- "Put it back" waits like any press (`mail.later`), and its undo is `mail.takeBack(id)`.
- The server offers a rule in the answer to an action. `mail.onOffer` puts the question into the message at the foot that speaks of that action.
- `Mailbox.away` says from when until when a mailbox answers by itself. The line over the list comes and goes with it and with the clock. Everything else about it is asked of the provider when the window opens. For one more permission the person goes there and comes back like for signing in (`Gone.away` in `setup/arrive.ts`), and the window opens again with their words.

## This device

- **Nothing comes up by itself.** That the browser could install Email is kept until somebody presses "Install Email" in the settings, and it is asked for notices only after a press.
- **`worker.ts` keeps the files of the page and nothing else.** Where a browser can go past a worker (`addRoutes`) it does so for everything but the page, and only there the browser may ask for the page ahead: otherwise it would ask for every other address twice.
- **`kept` in `hand/early.ts`** is what was chosen for this device: for whom, and at which address of the push service. `upkeep` compares it with the server once for each visit. While it is on, the page shows no notices of its own (`lib/notify.ts`).
- **A new version**: the worker of the new page is there as soon as it has all of its files, and `renew` loads the page anew when nobody looks and nothing can be lost. Whatever a person can have open belongs into `rests`: also a message at the foot whose Undo is the only way back.
- An address of another program comes as `#mailto=…`, so no server ever sees it. It waits for this tab over the way to Deft and back.
- The dev server and the stand-in have no worker. `e2e/device-states.ts` has made-up browsers for the settings.

## The stand-in

`standIn.turn(name, …)` in the console of `stand-in.html` changes the made-up world: `offline`, `arrive`, `restore`, `nextSend` (how the next mail ends), `onItsWay` (a mail in any state), `draftBy` (a draft of an agent, in a thread or a new one, with its question), `agentChanges` (the agent that wrote a draft changes it, which takes its question back), `agentsHere` (two agents with a key and what they did), `changeDraft` (the same draft from another device), `askProvider` (the provider is still looking), `refuse` (it does not do the last thing that was done to a thread), `keepBack` (it does not hand over the text of a mail), `stopReading` (a mail could not be read in time), `waitHere` (somebody waits for an answer in this thread, or was just told), `mailFrom` (a new mail from one of the made-up people), `rulesHere` (some rules, and what they did this month), `answers` (the automatic reply is set at the provider), `long` (a mail is too long to stand whole in one that passes it on), `join` (two threads become one), `may` (what the person may do in a mailbox), `cannotSend`, `largest`, `shareWith` (somebody changes who sees a mailbox), `stands` (how a thing stands in Deft, or `gone`). Fields: `defty` (with `?defty` in the address: whose AI it is, what it writes, `hold` while it goes on writing, `no` for the next question), `refuseNext`, `refuseFile`, `fileMs`, `backup`, `devices` (the browsers that are told of new mail), `loseDeft` (the next answer of Deft is lost), `moreProjects`. Addresses at `gmail.example`, `outlook.example`, `own.example` and `found.example` show the other ways to connect; the password `wrong` is refused.

`stand-in/browser.ts` is for tests without a browser: several tabs over one store, a clock, tabs that die (`kill`, `reload`), answers that get lost (`lose`) or come late (`hold`).

`e2e/real.ts` gives the real server the same mail and turns these switches into what they stand for. A journey that uses one without a counterpart there is left out on the real server, and says so.

## What the page needs from the server

- The page policy must allow styles in tags and pictures from `blob:` and `data:`; the frames of the mails inherit it.
- The pictures of people come from the server itself, under signed addresses. It fetches them from Deft (`server/auth/faces.ts`).
- Deft sends the browser back to `/signed-in?code=…&state=…`.
- The address of its Deft stands in the page (`deft-address`), and the page itself is kept by no browser: in a frame on another site it is another one ([FRAME.md](FRAME.md)).
- `/worker.js` comes with `Cache-Control: no-cache`, or a new version is not seen. The page is the same at `/`, at `/index.html`, at `/for` and at `/t/…`.
- `/t/<thread id>` and `/#/t/<thread id>` open one thread, `/#/drafts` the drafts. `?press=` behind it is for the server alone, and goes from the address.

## How it looks

![The inbox in three groups](docs/inbox.webp)
![A thread, dark, with what Deft knows beside it](docs/thread-dark.webp)
![An answer with a list and a file](docs/writing.webp)

More in [docs/](docs/): [search](docs/search.webp), [connecting a mailbox](docs/connect.webp), the [settings](docs/settings-dark.webp), an [invitation](docs/invitation.webp), a [mail with looks of its own](docs/mail-with-looks.webp), [many chosen](docs/chosen.webp), the [keyboard map](docs/keys.webp), the [wide menu](docs/menu-wide.webp), [offline](docs/offline.webp), the [end of a session](docs/session-ended.webp), and on a phone the [inbox](docs/phone-inbox.webp), a [thread](docs/phone-thread-dark.webp), the [editor](docs/phone-writing.webp) and the [places](docs/phone-places.webp). All people and mail in them are made up.

The design is the clickable prototype on the branch `claude/email-screens`. Colours, pictures of the made-up colleagues and the logo come from [Deft](https://github.com/Maneek21/Deft), AGPL-3.0-only. Fonts: Instrument Sans, Literata and JetBrains Mono, SIL Open Font License 1.1. Icons: Lucide, ISC. DOMPurify: Apache-2.0 or MPL-2.0. React and Squire: MIT.
