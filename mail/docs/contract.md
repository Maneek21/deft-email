# How a part plugs in

The contract is `shared/types.ts`, `shared/api.ts`, `shared/events.ts` and `server/providers/provider.ts`. How things work inside is in [design.md](design.md).

**The contract is fixed.** It changes only by a written request: put it into the report of your `slice ready` commit under `Asks for:`, with the line, the reason and what you do without it. Whoever joins the parts decides, and follows it through in all of them. Until then, work with what is there.

## What is where

| Folder | Holds |
| --- | --- |
| `server/{mailboxes,sync,threads,search}` | connecting a mailbox, keeping it like the one at the provider, the threads and their three groups, what a person does with mail, search |
| `server/{send,content}` | drafts and everything that goes out; what is inside of a mail |
| `server/{store,auth,events}` | the files on the disk, who may do what, what the pages hear |
| `server/providers` | what a provider can do, for each kind: `imap`, `gmail`, `graph`, and `fake` for tests. `gmail` and `graph` belong to whoever has `mailboxes`: signing in there and changing the way in are one thing |
| `server/{deft,team}` | tasks, pages, files, events, the panel, what Defty is asked about a thread, notes, who shares a mailbox |
| `server/replies` | saved replies: a person's own, and those for everybody who sends from a shared mailbox |
| `server/rules` | mail that files itself: the rules of a mailbox, what one would do with the mail that is here, and the one time that a rule is offered |
| `server/away` | the automatic reply of a mailbox, as its provider has it |
| `server/push` | the devices of a person, and telling them while no page is open that new mail has come or that a thread is back |
| `server/agents` | the assistants of a person: their keys, the address `/mcp` with its tools, and what they did. For people: [agents.md](agents.md) |
| `web/` | the page, see [web/README.md](../web/README.md) |

- **Every folder is built.** A new route without a handler answers 501. The page shows its words and goes on.
- When several people or sessions build at the same time, each has its folders. A fault in another one that stops you is corrected small, with a test, in a commit of its own that says so.

## A part of the server

`main.ts` knows every folder. Yours has an `index.ts`:

```ts
import { notFound, Refusal, type Deps, type Routes } from '../http.ts';

export const routes = (deps: Deps): Routes<'threads'> => ({
  thread({ params, who }) { … },          // the name of the route in api.ts
});
export const start = (deps: Deps) => () => { /* ends the background work */ };   // only if you need it
export const migrations = [`CREATE TABLE …`];                                     // only for tables of your own
```

- A handler gets `who`, `in` (already read with the schema), `params`, `missing` and the raw `request`. It returns what `out` says; `stream` and `bytes` return a `Response`. In tests and in `npm run dev` every answer is checked with its schema.
- **Access is already checked** when your handler runs: see `guards` in `auth/access.ts`. On `act` and `threadsById` the ids that are not there for this person are taken out of `in` and stand in `missing`. What you look up yourself, in lists, search and background work, goes through `deps.access` (`may`, `must`, `mailboxes`).
- Say no with `throw new Refusal(status, code, text, fix)`, in words for a person. Anything else that is thrown becomes "something went wrong" without details.
- Background work calls `await deps.auth.check(person, 'work')` before each round and at least every five minutes, and `'send'` right before a mail leaves. The person of a mailbox is `store.mailbox(id).person`.
- `deps.inside` is how parts tell each other something: `check`, `wishes`, `outgoing`, `allowed`, `stopped`, `mailbox`, `mailbox-gone`. Emit after the transaction, never in it. `check` with a second word `true` means that a person asked: only that, a new sign-in or `mailbox` ends the silence after a refused password.
- `deps.events.say(event, { mailbox })` tells the pages. For `threads` use `tellPages`, below. A draft is for its writer only: `{ mailbox, person }`. `mailbox-gone` goes to `{ person }`, who has no access any more.
- **A session can end while you wait.** http.ts looks at it again when a body has come in, also a raw one that you read yourself with `readBytes`. After any other long wait, before you do or send something: `who = deps.auth.still(who)`. It throws when the session or key has ended, and gives the person as they are now. `alive(who)` is the same as a question.
- `deps.auth.settings(person)` are the settings of a person, with the defaults filled in.
- `deps.auth.call(person, tool, args)` is the only way to Deft. Give writing tools an `idempotency_key`: after a lost answer (`DeftAway` with `sent`) call again with the same one. The fourth argument runs right before the request leaves, for what may have changed while it waited: is the person still signed in, may they still read the mail. A fifth is the signal of whoever waits for the answer. `needs-files`, `needs-events` and `needs-defty` tell the page to use `signInStart` with `alsoFor`, also when a grant for them has died.
- `deps.auth.sign(who, { message, part })` makes a signed address and `deps.auth.signed(what)` reads it. `deps.auth.begin` and `end` are the one-time secrets for a sign-in at Google or Microsoft.
- A provider exports `open: OpenProvider` from `server/providers/<kind>/index.ts`. Get the open one with `deps.providers.of(mailbox)`. After a refused password it throws `SignedOut` with the words that are known, and asks nobody. After its sign-in changed: `keepSignIn`, then `inside.emit('mailbox', id)`, which closes it and begins again.
- `agents` exports `mcp(request, deps, ask)` for `/mcp`. `deps.auth.agent(key, need)` says whose key it is, and `ask` puts a request to the routes of this server, with the key of the agent. **Only what is asked with `ask` may come with a key**: http.ts knows these requests by the objects themselves, and a key that is sent to a route from outside gets the answer of a made-up one. In tests `rig().inside(key)` asks as `/mcp` does.

## The seams

What a part gives to the others. Call these, do not write them again.

| Where | What |
| --- | --- |
| `sync/changes.ts` | `tellPages(deps, mailbox, changed)`: tells the pages about rows. `changed` is what `put`, `change`, `drop` and `refresh` of a mailbox file give back; `together` joins several |
| `sync/index.ts` | `wish(deps, mailbox, […])`: something the provider must be told. In the transaction that writes down what the person did, then `inside.emit('wishes', mailbox)` |
| `threads/actions.ts` | `plan`: one case for each thing a person can do, which says what changes about which mail. Writing it down, showing it, telling the provider and undo are there for all |
| `threads/sort.ts` | `sort`: the groups of these threads, by their mail and by what has gone from here and has no copy yet. `gone`: a mail of ours has gone, so its thread needs the person no longer |
| `sync/file.ts` | `whole(deps, [mailboxes], work)`: one step for the workspace file and the files of mailboxes. Change mail and what people did only in it, and call `tellPages` in it |
| `threads/remind.ts` | whom somebody waits for, in the table `reminders`. `wishFor` in the step that makes a mail that goes out, `follow` after every change to it, `answered` and `found` when mail comes in, `remindDue` at the end of a look at the provider. The clock is the one of `snooze.ts`, and both tell the devices with `cameBack`. `isAutomatic` says whether a mail was written by nobody |
| `threads/mute.ts` | muted threads, in the table `mutes`. `hush`: new mail of one goes to the archive, for the step that stores it, after the rules and before `arrived`. `unmute`: it ends, without moving anything. `archiveAnswered(deps, outgoing)`: the thread of a mail that has gone with `archive` leaves the inbox; `archiveAllAnswered` for all that a stopped server had left |
| `rules/run.ts` | `onArrival`: what the rules do with a mail that has just come into the inbox, for the step that stores it (`store` in `sync/changes.ts`). `rules/said.ts`: `ruledIn`, what a thread says of them |
| `threads/actions.ts` | `byRules`: files mail for rules, as an action that `undo` takes back like any other. `putBack` turns around what rules did and still stands (`leftByRules`) |
| `away/index.ts` | `lookAway`: asks the provider for the automatic reply, in the round of the keeper. `noteAway` writes down from when until when it is on, and tells the pages |
| `threads/index.ts` | `wholeThread(deps, person, id)`: a thread as the page gets it. What cannot be fetched now has `missing` and the thread an older version, so the page asks again |
| `send/index.ts` | `onTheirWay(deps, thread)`: our own mail that no copy in Sent stands for yet |
| `shared/pictures.ts` | `picturesIn(html)`: the files that a draft shows as pictures in its text. The page and `content/build.ts` both ask it, so nothing is attached that the person was not shown |
| `shared/subject.ts` | `bareSubject`: a subject without what an answer puts in front of it, in every language we know |
| `shared/sending.ts` | `STATE`: what a mail of ours on its way is doing, in words. The rows of the page and the agents have the same |
| `shared/outside.ts` | `nameOutside(box, address, writer)`: the name that people outside see on a mail. The server writes it into the mail when Send is pressed, and the page shows it under "From" |
| `team/sender.ts` | `sentBy(deps, outgoing, reader)`: who pressed Send, for `Message.sentBy` |
| `send/written.ts` | `textFrom` and `htmlOf`: words that a program wrote for a person, without anything they would not see, and as the editor writes them |
| `threads/index.ts` | `copiesOf`: the mails of a thread, the true copies of one together |
| `store/owners.ts` | Whose a thread is: `takerOf` before somebody is given one, `ownerOf`, `putOwner`, `answeredBy` where a mail has gone, `letGo` after everything that takes a right away |
| `store/outgoing.ts` | `outgoingWhere`, `outgoingOf`: mail on its way, as the page knows it. `bccOf`, `lastAnswerTo`: what only we know of a mail that went, and of an invitation |
| `content/index.ts` | into and out of the store, building a mail, files, invitations, ways out of a list: the list is at its top |
| `push/index.ts` | `arrived(deps, mailbox, marks)`: this mail has just come into an inbox. Called in the step that stores it. It is told once to each device of whoever may read the mailbox, a moment later, and only when it still lies there unread. The marks (`store/names.ts`) say which mail it is, also when it comes a second time or lies in two mailboxes. `cameBack(deps, mailbox, why, all)`: the same for threads that come back by themselves, once for each time |
| `events/index.ts` | `events.hears(sessions)`: a page of one of these sessions is open and hears what is said |
| `shared/message-page.ts` | the page of one message: what may be in it, its colours, its waiting places, its measure. The page uses it through `web/src/lib/html.ts` |

### `core`

- **A change of the way in has a number** (`mailboxes/way.ts`). A ref, a point in the history and the place of a draft mean something only in the way they came by. Whoever waits for an answer of a provider takes `wayOf` before and compares it in the step that writes: `step` in `sync/changes.ts` does it for the keeper, `write` in `send/copies.ts` for the copies of drafts. The state `way` in the mailbox file says which number its refs belong to. When the two files differ, everything is compared once.
- One keeper for each mailbox (`sync/keep.ts`) does everything in rounds, one thing after the other: `meet` or `relabel`, `tell`, `fill`, `look`, `tryLeft`. Put new work for a mailbox into the round, not beside it.
- `meet` signs in anew and so runs seldom. A label nobody knows is asked for once, with `provider.labels` over the line that is open.
- `apply` says in `place` where a mail lies when that is another place than the one that was asked for: at Google our own mail that is archived lies in Sent. The keeper writes that down in the step in which the wish is done, because the history may have told of it before.
- After `SignedOut` the keeper is shut: no clock, no ring and no `watch` opens it. `SignedOut.only === 'sending'` does not shut it: `mailboxes.cannot_send` says why sending waits.
- A mail that cannot be stored twice in a row, while no file and no disk is at fault, goes into `core_left` with a line in the log. It is tried again after a day and by every new `FORM` of the reader.
- The tables `core_*` in a mailbox file are made again when they are missing. New rules for the groups: raise `FORM` in `threads/signs.ts`.
- `joined_threads` leads from the name of a thread that became one with another to the one it is in. `access.ts` follows it before it checks, so no route has to.

### `send`

- One press is one row in `outgoing`, and it never becomes another. `takeBack`, `hour` and `dispatch` all ask that row, in one `UPDATE … WHERE state IN …`, and only one of them gets it. Do it like that for whatever you add.
- `dispatch.ts` is the only file that calls `provider.send`. `sending` is on the disk before.
- Our own mail in Sent is found with `copyInSent` (`send/ours.ts`): by the place the provider named, by the mark of the operation or by our Message-ID, and by the last two only in Sent. Never compare the Message-ID alone: Google can write one of its own.
- A mail that waits (`scheduled`, `queued`, `on-hold`) has no copy in the provider's Drafts. `clearToSend` in `send/copies.ts` is asked before a mail leaves.
- After a stop in the middle, or a lost answer, a mail is `unsure`. `look.ts` asks `provider.findSent` for it, which mostly spares the person the question.
- `send` with `people` is the yes to so many: it counts only while the mail goes to exactly that number.
- `send` names the signature that stood under the words (`signature`). The mail is made with that one or not at all.
- `outgoing.words` has what was written until the copy lies in Sent: what we asked in it says in which group the thread stands.
- `settle` closes a mail for the person, and `Outgoing.closed` tells the page to ask nothing more.
- The largest mail stands in `mailboxes.largest`: from the provider when it says it, or learned from its no.
- `unsubscribe` and `answerInvite` are operations too (`kind`), with the same key, hold and states.
- `buildMail` gives `people`, each once. They go into `outgoing_people` as they are, because the provider answers with the same addresses.

### `write`

- `web/README.md` says it in full. `compose`, `openDraft`, `sendDraft` and `takeBack` in `write/index.tsx` are called by the screens. `write/Writing.tsx` is the editor and is loaded with the thread, so that the first load stays small.
- The first load may weigh 125 KB at most, packed (`web/e2e/build.test.ts`). An editor, the search and whatever is not on the first screen belong behind an `import()`.
- The editor base is Squire: small, made for mail, keeps the HTML it is given. Its cleaner is DOMPurify, which the page has anyway.

### `deft`

- One press makes one thing. How is in [design.md](design.md#deft). `make.ts` asks for it, `find.ts` looks for it after a lost answer, `rows.ts` says who is told of it.
- `not-known` means that nobody can say whether it was made. With 503 the page asks again by itself, with 409 only the person can. `cannot-find`: asking again never helps, so the person looks in Deft and makes it anew, with another key. `other-press`: this key belongs to another person, thread or kind.
- `DeftLink.key` and `from` are for the maker only. `gone` says that it was deleted there or is not shown to this person any more. `earlier`: the answer to a press shows what an earlier wish with this key made.
- `Note.own` is a note that only its writer sees, also in a shared mailbox. `addNote` says with `shared` whether others could read the mailbox when the note was written, and the server takes the narrower of then and now. Without the word it is the writer's own.
- `access` says with `notes` how many notes are for others too, also from an earlier time. Whoever is added sees them.
- `setAccess` sends back `list` as `from`, as `access` gave it. `list-changed` (409) says that somebody else changed the list since then.
- `places` takes a part of the name of a project or a person, for those beyond the first 100 or 200.
- What a person sees of a thing that somebody else made is what Deft said to them: ask `linksFor` with their id, never `links` itself.
- `places` with a part of a name says `away` when Deft was not asked. Then nobody may say that there is no such project or person.
- The panel of a thread is asked for once and kept (`mail.panels`). When it cannot be had, the page shows the sender and says "Not known right now."
- To keep a file in Deft one more tool is needed, `drive_list`, for the drive it goes to. It is on the list of tools. The list is empty until the person has made a first document in Deft: then only `document_create` can make their drive.
- Deft lists at most 200 people at once. `auth.colleagues` has those; the others are found by name with `member_list`.

### Defty

- **One press is one question** (`askDefty` in `deft/defty.ts`), and `key` is its name at Deft too (`request`). Deft asks nobody twice for a key, so nothing here tries again, and after `defty-lost` only a press asks anew, with another key. It waits in no queue and tells no page: the text is in the answer to the one who asked, or in the draft that is theirs.
- `places.defty` says whose AI writes and the mark of the exact place (`to`). It comes from `platform_context` (`deft/offer.ts`), asked at most once a minute for each person, every five seconds as long as there is nothing, and at once after a no that says it is something else now. The question carries the mark that belongs to the name that stood on the page, never the one that the server knows by then.
- **What goes there** is made in `deft/given.ts`: the mails that the page named, each in this very thread and open to the person, looked at once more right before the question leaves. The name, the time and the words as `wordsOf` gives them to an assistant, no address beside them, no subject, no files, no notes. The mail that is answered goes first. What did not fit, was not to be had or may be hidden is in `notes`, in words for the person, and in the text for Defty too.
- **The draft** is made by `newDraft` with `by`, whose `before` runs in the step that writes: may the person still, has nobody else written since, and is there no draft of theirs in this thread. Otherwise the text comes alone. `begun` says that a reply lies on the page and is perhaps not saved, and the page looks once more when the answer comes. Then it throws the draft of Defty away with `dropDraft` and `seen`, the revision it came with: one that has been changed since stays.
- `call` waits 58 seconds for `defty_write` and 15 for the rest, the page 65 and 30. Deft gives up after 50. The end of the request of the page ends the question, here and at Deft (`request.signal`).
- What Deft refuses becomes words in `noOf`. A new no of Deft needs a line there, in the made-up Deft (`defty` in `test/fake-deft`) and in `NOES` of `web/e2e/defty-states.ts`.
- Nothing of the words is written into a log, an event or a table.

### `push`

- An agent that asks for a mail to be sent calls `asked`: once for each draft and device, however often it asks. The row of `push_mail` names the draft (`draft:<id>`) in place of a mail, and stays as long as that is there. It is told where only what needs the person is told, and not any more when the question is over by then.
- **Whoever adds a way for mail to come in calls `arrived` for it**, with the same conditions as `sync/changes.ts`: new, unread, in the inbox, from somebody else who is not blocked, of the last day, and with its head. Whoever adds a way for a thread to come back by itself calls `cameBack`. Nothing else makes a notice.
- A row of `push_mail` is one mail, or one time at which a thread came back (`back`). A snooze is told to whoever may read the mailbox, a reminder to the one who waited, and the one who asked for either hears of it also where only what needs them is told. An answer that wakes a thread writes the row down as `over`: that mail is what is told.
- A device belongs to one person and to the sign-in it was switched on with (`sessions.root`). `sweep` throws its address away with either, and when no mailbox is left that the person may read. It listens to `session-ended`, `stopped` and `mailbox-gone`, and looks again after every event.
- Nobody uses a session by being told something, so background work asks `auth.alive` and `auth.check`, never `auth.still`: that one makes a session last longer.
- `going` stands in the row before anything leaves. What became of it nobody knows after a stop or a lost answer, and then it is not said again.
- The address of a browser is as little trusted as one in a mail. `door.ts` is the only way out to it. `config.push` is for tests alone: it lets one made-up service on this machine through.
- No answer holds an address or a key of a browser. The routes have no `agent`.
- The page asks for a device anew by itself only when the sign-in ended by itself or the last mailbox went (`again` in `web/src/hand/early.ts`), when the browser has another address by now, or when the server has thrown the address away; never after a sign-out or after somebody ended it on another device. For that it says the address it had (`before`), and is refused with `ended`. While nobody is signed in here the browser has no address.
- What the worker beside the page (`web/worker.ts`) gets is `Notice` in `push/notices.ts`: both change together. An older worker can be there for one more visit, so take nothing away from it. `Notice.back` names the threads that came back: they can have been read long ago, so the page takes such a notice away when somebody has the thread open or is done with it. `Notice.where` is `drafts` when there is nothing but new mails an agent wants sent: a press leads there (`#/drafts`). `Notice.drafts` names those, and the page takes the notice away when the person has dealt with them.

### `agents`

- **A tool goes through the routes.** `mcp.ts` speaks the protocol and `tools.ts` has one entry for each tool: what it takes and gives, the right it needs, and which routes it asks with the key of its agent. So what a route refuses is refused there too, and nothing is checked a second time. Without `agent:` a route in `api.ts` says no. `/mcp` is the only door: past it nothing would be counted, marked as the words of strangers or written down. Only `add_file` does without a route, because bytes come in the message: it asks the guard of `addFile` itself.
- A `Refusal` becomes a result with `isError` and its words. What only the program did wrong is an error of the protocol.
- **Whatever comes from a mail stands under `from_the_mail`** (`give.ts`), also names, subjects and the names of files, and the description of the tool says that nothing in it is an instruction. The words are those of `seenWordsApart`: what a person would not see is left out, and `left_out` says what it was, for a whole mail and for its first words in a list or a search. A mail of ours that has not gone yet says so in `sending`, in the words of the page (`shared/sending.ts`), and has no id, because none would open it.
- One draft of an agent for each thread, and none beside an answer of its person: `newDraft` looks for one, and once more in the step that writes. Its `key` belongs to the agent, so the same key gives the same draft, also after the person has changed it.
- **The person sees everything that goes out when they press Send, and what they saw is what goes.** So what an agent writes loses every sign that nobody sees (`plainly` in `tools.ts`), empty lines without end, and a name that looks like another address, and `left_out` in the answer says so. An answer takes no other subject than the one of its thread, because the page does not show it.
- The page does its part in `web/src/write`. In a draft of an agent (`Draft.writtenBy`, and `Writing.author` when the page had to begin it anew), also after the person has gone on with it, everybody stands with their address, every file with its whole name and a way to open it, and nothing is shortened. When the agent changes a draft that is open, a line says so, and a press of Send within two seconds of that sends nothing (`MOMENT`). What the list of files leaves out, and what the mail does not attach, because it is a picture in the text, is one function: `shared/pictures.ts`.
- `log.ts` writes down what was done (`AgentDid`), about which thread or draft and in which action, and no word of a mail. The subject beside a line, a draft to open and an action to take back are asked for when somebody looks, with what they may do then. Lists and reading are written down once an hour, and a line then gets the time of the last look, so the list goes by time.
- **What is refused is written down too** (`tried`, `AgentTried`): a tool that the key has no right to, a thread, draft or mailbox that is not there for it, a draft that is the person's by now, and threads that `file_threads` left as they were. One line for each tool, each reason and each hour, and never what it was about, because this person may not see it either. A call that was only put wrongly is none of them.
- `sweep` ends the keys that have no ground any more: it listens to `session-ended`, `mailbox-gone` and `said`. `access.ts` has asked before that anyway, with every call. The end of a key is said to nobody: `session-ended` would end the other keys of a person whose pages have only run out.
- **A question is `Draft.askedToSend`, and for the list `ThreadRow.asks`.** The person who is asked has the thread on top of the inbox and nobody else, as with `waits.back`. `notNow` ends it, and so do sending, throwing the draft away, and putting the thread away; an undo of that brings it back. It changes no word, so the draft keeps its `revision`. Every change by the agent (words, people, subject, files) ends the question in the same step, and so an undo brings it back only for the revision it was about. The agent asks again when it is ready.
- What the content of a mail is for somebody without eyes is in `content/unseen.ts` (`seenWords`). The measure is the page as we show it, in three widths. It works out lengths and colours (`worth.ts`), and what it can not work out it names (`perhaps`). A style counts in the order in which it stands: every short form becomes its long forms first (`longForms`), so it takes back what stood before it, and what is no value counts for nothing. What a sheet says of `html`, of `body` and of the place of the mail goes down to the words like the rest. What is said about place or room and is not worked out here makes the words doubtful, which is said, and never silently fine. Whoever lets one more look through in `css.ts` asks whether it can hide words, adds it to `READ`, and puts a mail that hides with it into `content/test/hidden.ts`: `unseen.test.ts` asks what we say of it, and `frame.test.ts` whether a browser hides it. The mails of every day there, and the made-up ones, must not become doubtful by it. All of this helps the assistant. The guard is that it never sends.
- Such looks go one after the other (`seenWordsApart`), so that a thread is left for mail that comes in, and `give.ts` remembers what they found, by the content (`look`), also that one took too long. Of one key one reading question goes at a time (`inTurn`), and it looks at one mail after the other: an assistant that reads without end holds up nobody but itself.
- A thread that is read in parts has one version, the one of its first part: it stands in the cursor, is given with each part and is what is written down. What came between two parts is new at the next look, and filing by that version leaves it where it is.
- What agents do to the drafts of one person goes one after the other (`inTurn` in `tools.ts`): a tool looks first and writes then, and Deft can be asked between the two.

### `rules`

- **Whoever adds a way for mail to come in lets the rules see it in the step that stores it**, before `tellPages` and before `arrived`, so that nobody sees it in the inbox first and no device is told of what they take away. They touch mail that is new here, lies in the inbox, comes from somebody else and is younger than the rule (`store` in `sync/changes.ts`, `beginsAt` in `rules/kept.ts`). Ten minutes before the rule still count, because the clock of a mail server is not ours: such a mail is new to the person too.
- **A mail whose head came without its text waits**, when a rule would hide it or asks for its files or its list (`waits` in `rules/run.ts`): only the text says that it is an invitation. Whoever stores the text gives it its turn (`rules-wait` in the state of the mailbox), and that is also whoever opens it first. Until then nobody is told of it, but its row lies in the inbox, and an open page shows it: a mail whose text never comes would be lost otherwise. When it stays there after its turn, `lateStays` in `sync/changes.ts` tells of it and wakes what sleeps in its thread. Whether somebody has to do with it, because they waited for this answer, is looked at when its head comes, since that ends the waiting. A mail over `LARGE` is not read by itself, and there the head has to do.
- **What rules did stands in `actions` and `action_messages`**, like what people did: `what` is `{ do: 'rule', rules }`, and the names of its mails are kept for 91 days. A mail that stands there, or that a person has put back, is touched by no rule again, whatever a mailbox tells twice. One action can have taken many mails, so what was put back is asked of each mail (`STANDS` in `rules/kept.ts`) and is no word about the others.
- `fit.ts` has no state and knows no thread: `fits` holds one mail against one rule, `decide` puts together what all that fit want. Something new that a rule can look at or do begins there, with a line in `RuleWhen` or `RuleThen`.
- The rules of a mailbox are one list in `mailboxes.rules`, in their order. A removed one lies there for a day, so that the same press (`Rule.key`) brings it back to its place.
- `newRule` and `changeRule` with `now` do the same with what lies in the inbox, as one action with that id: `undo` takes it back, and `filed` says how many mails it was. It is done in pieces, and the same press goes on where it broke off. Before each piece it asks whether the person may still, and whether the rule is still the one they saw.
- Only whoever manages the mailbox makes or changes one, and whoever reads it sees them. No route of `rules` has `agent`, so no tool can.

### `away`

- A provider that can do it has `away` with `read` and `set` (`providers/provider.ts`). `NotAllowed` from it means that the person has to allow it there first: the page hears `needs-away` and asks for `reconnect` with `alsoFor: 'away'`. The mailbox goes on meanwhile.
- `set` gives back what the provider has then, and only that is shown. Whoever adds a provider keeps what this page does not know, such as a subject. `Away.outside` is null for "the same words" and `''` for "no words", and the second never becomes the first by itself.
- An answer that was asked for before somebody set the reply is not written down after it (`countOf` in `away/index.ts`).

## The store

- `store.mail(mailbox)` is one mailbox file: `put`, `renew`, `change`, `moved`, `drop`, `list`, `messages`, `message`, `part`, `find`, `state`, `threadRef`, `copies`, `nowThread`. `renew` is for a mail that is read once more by a newer reader. `put` takes the `RemoteMessage` and what the reader of mail made of it; everything in `parts` is kept packed under its name. `change` takes only what changed.
- `store.db` is the workspace file; its tables are in `store/workspace.ts`. **After every change to a row there that names a thread, call `store.mail(mailbox).refresh([thread])`** and give what comes back to `tellPages`. It brings the row, the lists and the counts up to date and gives the thread a new version.
- `listPage` and `rowFor` in `store/lists.ts` make a page of a list and the `ThreadRow` of one person.
- **A mail that comes costs the same in a thread of two and in one of thousands.** The row is made out of what the mails add up to (table `sums`, kept by triggers), the rules of the groups read the newest 50 mails that count, and a thread that hangs together moves as one. `messages(thread)` reads all of it: call it for a person who opens or moves a thread, never for each mail that comes in. `sync/large.test.ts` watches over it.
- `surely` says whether a mail is the one its name was given to, also while the mailbox fills. `unproved` names the mails whose text must be read before anybody can say which of several with the same head was meant.
- When the provider gave a mail a new ref, call `moved` before `change`, so that it stays the same mail. It gives back what changed, like the others: a second copy can go with it. Give that to `tellPages`.
- **A mail can get another name** when its text comes after its headers (`put` of a ref that is here). Keep the ref over a `put`, and look the mail up with `byRef`.
- `refresh` also pins mail with a wish that waits. So write the wish first, then change the mail.
- `people.refused_at` is the time of a refusal. Thirty days later `auth/tidy.ts` throws away what is kept for the person, also in `deft_drives`, `deft_projects`, and links only they could see. A new table that names a `person` needs a line there. The rows of `reminders` and `replies` go there too, and with their mailbox.
- `wishes` is what a provider has not been told yet. It outlives a mailbox file.

- Bytes of files and of finished mail are not in the workspace file. `store/files.ts` keeps each sealed in the folder `files`, and a row names it. Write the file first, then the row; `sweepFiles` takes away what no row names.

## Mail that is not whole

- **Mail is read and built in two threads of their own** (`content/apart.ts`), with 10 seconds and 512 MB for each job. Everything outside of `content` uses the functions that end in `Apart`. `readForStoreApart` never fails: when a mail cannot be read it gives the head, and `unread` says why.
- **"Not now" is not "gone".** `get` puts mail the provider says nothing about into the set `later`, or throws `NotNow` without one. `page` and `changes` name it in `later`, and their cursor and state are behind it already: go on only in the step that writes it down (`insist` and `noteLater` in `sync/changes.ts`, table `core_later`). It is asked for again with growing pauses. When a provider answers about no mail at all it throws, and nobody gets any further.
- **A reading that was stopped is not the last word.** `View.stopped` says when that was and how often in a row. It never takes the place of words that are here. Whoever opens the thread has the mail read once more after a minute, and after twice as long each time, up to an hour. The route `message`, asked by a person, reads it at once: that is "Try again" on the page. Such mails are read one after the other in one of the two threads, and a thread shows its other mails without waiting for them.
- **A mail that is too long to stand whole in one that passes it on** has `Message.original`: the whole mail as a file, without the Bcc line and our own marks. The page puts it behind the files of the mail in a new draft, with the id `original` (`ORIGINAL` in `content`), and `newDraft` does so when it gets no `files`. It goes along only while it stands in the list, and otherwise the text says that the rest is left out. It holds all files of the mail, so when a save lacks one of them the answer lacks `original` too.
- What a person sees of a mail is decided in one place (`markSeen` in `content/css.ts`), on the whole page, before anything is taken out of it. Whoever reads the tree asks `gone`, `quiet` and `blind` of its elements.
- `raw: null` from a provider: only the head is here. Empty `headers` beside it: only its marks are known, and its name comes from its ref.
- `get` of several mails gives those over 32 MB with their head only. Whoever needs one whole asks for it alone.
- `RemoteMessage.notNow` stands beside `raw: null` when the provider has trouble with the text and will most likely give it later. Without it, it does not hand the text over.
- `findSent` says `cannot-tell` also when mail lies in Sent that the provider does not hand out and that could be the one that is looked for.
- `raw: null` also after that: the provider does not hand it over. `Message.missing` has the words for the person. Our words about a mail are never its words: an answer goes without them, and passing it on or saving it fails with `NoText`.
- `Message.copies` counts true copies of a mail in its thread. The page shows one of them.

## Rules worth knowing

- Every request with a body in our schema says `Content-Type: application/json`, or it is answered with 415. Raw bytes (`addFile`) say what they are.
- Every request that is not GET and not `open` needs `X-Email-Server`, also `threadsById`, `addresses` and `guess`, which only read. One rule is easier to keep than a list.
- The page Deft sends the browser back to is `/signed-in?code=…&state=…`. A window that Deft opens for one person begins at `/for#<person>.<workspace>`, and what Email and Deft say to each other in a frame is in [FRAME.md](../web/FRAME.md).
- **A link to something in Deft** is made with `linkTo`, or opened with `openInDeft` (`web/src/deft/links.tsx`), with its kind and its id: in a frame Deft makes the address.
- Codes a page must know: `sign-in`, `sign-in-again` (Deft's grant ended), `refused` (wipe everything), `server-restored`, `deft-away`, `needs-files`, `needs-events`, `needs-defty`, `needs-away` (the provider has to allow the automatic reply first), `no-defty` (from `signInStart`: this Deft does not know the permission), `defty-guest`, `not-found`, `not-allowed`, `not-understood`, `not-built`, `newer-draft` and `may-have-gone` (from `send`), `gone-out` (from `newDraft`, `saveDraft` and `addFile`: this draft has gone out), `other-signature` (from `send`: the mailbox has another signature than the one `send` names), `many-people` (with `people`, how many) and `mail-too-big` (from `send`), `too-late` (from `takeBack` and `undo`), `person-has-it` (an agent and a draft the person changed), `not-known`, `cannot-find`, `other-press` and `list-changed` (see `deft`). At the end of a sign-in also `another-workspace`, `workspace-not-set` and `not-an-admin`; `door-closed`, at its beginning too, when the address from the log counts no more; and `wrong-setting`, when Deft goes by another address than this server has for it. From `askDefty`: `defty-lost`, `defty-moved` (another provider than the page showed), `defty-off`, `defty-not-you`, `defty-busy`, `defty-day` (with `at`, when a new day begins), `defty-provider`, `defty-silent`, `defty-no`, `nothing-to-read` and `stopped`. From the routes of `push`: `no-mailbox`, `bad-address`, `not-now` (the push service was not found), `many-devices`, `no-hours` and `ended`.
- `deft-away` as the answer to a press or a save means that nothing was done: the server cannot ask whether this person still may. The page says it once, keeps what was written and pressed, and goes on by itself when Deft is back (`waitsForDeft` in `web/src/data/mail.ts`).
- Ids of threads, messages and labels begin with the id of their mailbox and a dot.
- A changed draft is looked at as it will be: mailbox, thread and answered mail belong together. Whether they are there is asked only for what changes, so writing can be saved when the answered mail is gone.
- A press of Send that comes again gets its mail only for the same person, key and draft, while the mailbox it was sent from is open to them, and before the draft is looked at.
- `newDraft` with a known key gives the draft of that key as it is now, which may be newer than what is asked. `Draft.key` is that key, for its writer. `versionOf` in `newDraft`: the draft of which this one is another version.
- For an agent `sort` is the right to `file` and `reply` the right to `draft`; neither stands for the other. With one of them and without `read` it reads nothing but its own drafts: `mailboxes(who)` is empty for it, `mailboxes(who, 'sort')` or `mailboxes(who, 'reply')` is not. What a route gives back must keep to that too: `act` gives it no rows, and says nothing of a mail in what was refused.
- `Mailbox.may` is what this person may do there. The page shows no button that the server would refuse. Who is blocked (`blocked`) is for those who may manage it.
- The event `refused` goes to the person whose action the provider did not do, with its words. `searched` says that the provider has looked to the end.
- `teamOf` gives a guest only themselves.
- A draft belongs to the one who writes it, also in a shared mailbox. Outgoing mail is seen by all who may read the mailbox; its sender, or somebody who manages the mailbox, may change it.
- `ThreadRow.draft`, `ThreadRow.waits` and `ThreadRow.asks` differ from person to person in a shared mailbox, and with `waits.back` or `asks` so do `group` and `places`: the thread stands on top of the inbox of whoever waited or is asked, and of nobody else. `at` stays that of its last mail: only in the inbox a row stands at `waits.back` or `asks.at` (`listPage` in `store/lists.ts`, `standsAt` in `web/src/data/rows.ts`). The server takes care of it; a page must not share rows between people.
- `remind` in `act` asks only for the right to read, and an agent may not do it. An agent with the right to read sees what its person waits for, and nothing it files ends that. An answer that is taken out of spam does, whoever takes it out. A draft an agent writes has no `remind`.
- `mute` in `act` needs what archiving needs. It counts for everybody who reads the mailbox, and `ThreadRow.muted` is there for all of them. **An agent may not** (`not-allowed`), and nothing it files ends one: a thread that is quiet is one of which nobody hears any more, and an agent that reads the words of strangers could be talked into making the wrong one quiet. What it archives comes back with the next mail; this would not.
- `archive` in `send`: the answered thread leaves the inbox when the mail has gone, only with the mail that the press has seen (`seen`). `Outgoing.archive` is there as long as that is still to come, also for a mail of a later hour. The page puts the thread away at the press, and the server's rows say the same until it is settled. `Me.settings.archive` is only what the button offers first: the server archives nothing that `send` did not ask for.
- The event `replies` says only that they are others now: ask again. An agent reads them with the right to `draft` and changes none. Whoever changes the words of one or drops one names the `version` they were looking at in `seen`: with `changed-since` nothing is done, and the page asks again.
- The event `rules` says only that those of this mailbox are others now: ask again. Whoever changes the words of one or removes one names the `version` they were looking at in `seen`, as with replies. `half-a-rule` (400) says what is missing in one, `no-label` (409) that its label is not there, `too-many` (409) that there are 200, `nothing-left` (409, from `putBack`) that the mail stands otherwise by now.
- `Done.offer` comes with the answer to `act`, once for each sender and mailbox. The page asks, and the server never offers it again, whatever the person says.
- `Mailbox.names` is `address` for a mailbox that was shared before anybody could choose. Sharing it for the first time sets it. `Message.sentBy` comes for every mail that this server knows of; the page shows it in a shared mailbox.
- `act` with `own` gives threads to somebody who may `reply` in their mailbox, or to nobody. It asks for the right to sort. A thread that this person may not have stays as it is, and the answer says so beside it (`ok: false`). The event `threads` with the rows comes first, and `given` after it, only to the one who has them now.
- `Mailbox.people` is there when the mailbox is shared, in the order in which "Give to" shows them. `ThreadRow.owner` is an id of Deft, or `somebody` for a guest whom Deft does not show who that is.
- `mine`, `mine-elsewhere` and `nobody` in `Where` are lists over all shared mailboxes. `mine` and `nobody` stand in the order of the inbox.
- `RuleThen.give` names somebody who may answer there when the rule is made or gets other words. `Rule.gives.gone`: they may not any more.
- Whoever stands in `mentions` of a note hears of it. The page puts in those whose names stand in it with an `@`.
- An agent's key: a person needs `manage` to open a mailbox to an agent. It is shown once, by `newAgent`; the server keeps its hash.
- In a shared mailbox colleagues see what an agent did to a thread (`why`, `draftedBy`), with its name beside that of its person. Its key, its log, its drafts and its questions are for its person alone.
- A draft that comes back, because its mail was taken back or refused, has a higher `revision`. Send it with that one: an older press gets `newer-draft`.
- `outgoing.closed_at` is set when the person took a mail back or settled it. The row stays, so its key never sends again. For `send-again` set `again_of`: the database takes a new mail for a draft that has reached somebody only with it, only for the same draft, and never after `accepted`. After `unsure` the person settles it first, and then a new one needs no `again_of`.
- No state of a mailbox says "waits because its person must sign in to Deft again". The page learns it from the code `sign-in-again`.

## Tests

`npm test` needs nothing. `npm run e2e` needs Chromium; without `npm run build` before it, `start.e2e.ts` is left out. As root with Dovecot and Postfix installed, both also run against real mail servers; `REAL_SERVERS=1` makes a missing one a failure instead of a skipped test. CI does all of it and keeps pictures and videos of what failed.

| | |
| --- | --- |
| `test/help/server.ts` | `rig()`: a whole server with a small Deft and a clock (`clock.ahead`). `signIn`, `connect` (a made-up mailbox), `live` (begins its sync and waits until all is here), `share`, `agent`, `restart`, and `page.ask('route', { params, in })`. `until(look, why)` waits for something |
| `test/help/agent.ts` | `Assistant`: a program with a key that speaks to `/mcp`. What a tool gives is held against its own schema. `does` gives what came, `must` throws at a no |
| `server/providers/fake` | `box.deliver`, `box.elsewhere`, `box.mails`, and `box.behaviour` to let it misbehave. `box.went` is every mail that truly left. `style: 'labels'` is like Gmail, `'folders'` like IMAP: try both |
| `test/fake-deft` | can remove people, lose answers and be unreachable. `remove` ends their grants and tokens, as Deft does, so sign in a colleague who can be asked; `removeButKeepTokens` is the other case. `behaviour.meanwhile` does something while an answer is on its way. `defty` is Defty for apps with a made-up AI: `knows` (a Deft without it says nothing of it, as at first), `on`, `place`, `answer` (words, or a no by its name), `holds` (it goes on writing), and `questions` with what it was given |
| `test/fake-deft/try-real.ts` | the link with a real Deft API that is empty, over a line that is cut: what the small Deft does is held to it |
| `test/help/disk.ts` | `withDisk`: a disk that breaks, or that is watched |
| `scripts/try-deft.ts` | the same with a real Deft API that is empty: two people, one is taken out, one only disconnects |
| `test/beside` | a whole Deft from its image, Email from `compose.yml` beside it, a proxy, real mail servers and three people in a browser (`walk.ts`, in the workflow `mail-beside.yml`), the same with Email inside of a Deft that is built from its source (`inside.ts`, in `mail-inside.yml`), Defty that drafts a reply there, with an AI provider that is made up (`defty.ts` and `provider.ts`, in the same workflow), and what the server takes (`measure.ts`). What the walks inside of Deft have in common is in `walking.ts`. It needs root and Docker. `DEFT_IMAGE` takes an image that was built here, `MORE_COMPOSE` one more compose file |
| `test/provider-suite.ts` | what every provider must pass. Give it a `World` |
| `test/fake-google` | the Gmail API and the sign-in, over real HTTP. `behaviour` lets it misbehave: `mailsAway` (5xx about every mail, and not about the history), `sick` (one mail), `say` (any answer, also inside a batch), `meanwhile` (something changes between two pages), `oddSendAnswer`. `two-ways.ts` is one mailbox that can be entered by the API and over IMAP |
| `test/fake-microsoft` | Microsoft Graph and the sign-in, over real HTTP, with its page for a browser. `account` makes a mailbox, personal or of a company. `behaviour` lets it misbehave: `cut` (a line that breaks before, in or after an answer), `say`, `hold` (it is done, and nobody hears of it), `loseSendAnswer`, `away`, `adminFirst`, `ownMessageIds`, `tellsLittle`. `same-microsoft.test.ts` changes a mailbox at random and compares: `CHANGES=20000` for a long story. `child.ts` is a server that gets killed in the middle of a send |
| `server/providers/graph/test/world.ts` | `hurry(email)` lets the minutes of Microsoft pass in milliseconds, `quick()` is a mailbox on such a clock |
| `server/providers/imap/test` | real servers (`rig.ts`), made-up ones that misbehave (`fake-smtp.ts`), another mail program (`other.ts`) |
| `server/push/test` | `push-service.ts`: a made-up push service with browsers of its own, which opens what was sent. `start.ts`: a server beside it. Set `GATHER` low, so that a test does not wait for more mail |
| `sync/keep.ts` | set `PAUSE.ms` low, so that a test does not wait after a fault |
| `test/e2e/journey.ts` | the whole way through page, server, Deft and mailbox. `journey.e2e.ts` walks it with the fake provider, `journey-imap.e2e.ts` with Dovecot and Postfix. **Add your steps here** |
| `test/e2e/site.ts` | `test` with the built page (`site`) and `quiet(page)`, which fails a test for every error in the console |
| `test/e2e/connect.e2e.ts` | a mailbox comes in by hand on the page, with small mail servers behind the real one |
| `test/e2e/microsoft.e2e.ts` | one at Microsoft comes in, with every no in words. Then the whole way of `journey.ts` with it |
| `test/e2e/ways` | every way a person goes, walked with the mouse at 1440x900, with the keyboard alone and with a finger at 390x844 (projects `mouse`, `keys`, `touch`). A journey is written once with the hands of `hands.ts` (`way.open`, `way.act`, `way.write`, `way.send`), and what each hand does for it stands there. At its end the page, the server and the mailbox must say the same, no mail may have left twice or after it was taken back, and nothing may have gone wrong without words on the screen; what may, a journey names with `way.watch.quietly`. The projects `servers-…` walk the first run, reading and writing on Dovecot and Postfix (`house.ts`). `day.e2e.ts` is a day of work |
| `test/e2e/ways/told.ts` | the same push service with the true worker of the page: what stands on the screen of the device, and what a press on it does. The big Chromium shows notices, the small one of the other tests does not (`channel: 'chromium'`) |
| `test/e2e/inside` | Email in a frame of Deft: both under two names with a certificate, behind one proxy (`town.ts`), with a page of Deft that says and hears the words of FRAME.md (`deft.html`). `place.browser()` is an empty browser, `place.deft(context, person)` opens Deft at Email. With `names` they stand on two sites, or on one computer. With `ALL_BROWSERS=1` also in Firefox and WebKit |
| `test/e2e/hand` | the page without a line, on a server that can become another version (`world.update`) behind a line that can be slow, cut or answered by a proxy (`line.ts`). With `ALL_BROWSERS=1` also in Firefox and WebKit |
| `test/e2e/speed` | what a person waits for, with 100,000 mails on the server and 5,000 threads in the page, in one table: `npx playwright test --project=speed --workers=1` |
| `web/e2e` | the page alone, with a made-up server inside it (`src/data/stand-in`). It must answer like the real one: change both. The projects `real-desk` and `real-phone` walk the same journeys on the real server (`web/e2e/real.ts`), so write a journey with the helpers of `page.ts` and not with `window.standIn` |
| `test/speed.test.ts`, `server/sync/speed.test.ts` | how long things take. `MAILS=100000` for the full size |

`PICTURES=1 npx playwright test test/e2e/journey.e2e.ts` keeps a picture of every step at 1440x900 and 390x844, light and dark, in `test-results/journey`.

## Traps

- One more permission of Deft gives a new session, which belongs to the same sign-in as the one it was asked from (`sessions.root`). A sign-out ends all of them, and a permission that comes back after it signs nobody in.
- **What a session began ends with it.** Everything in `web/src/data` that waits for an answer must look, after each `await`, whether it still belongs to the same session (`client.ts`, `mail.ts`). A late answer of the old one has signed the next one out before.
- An answer that was asked for before a save may come after it. What the person wrote meanwhile wins.
- A mail is in its thread before the mailbox has it, then the copy in Sent takes its place. The two have different ids. Compare the Message-ID.
- With labels, one mail has one ref for life. With folders, every move gives it a new one, and between two looks the old one is gone. Tests with only one style miss half of the faults.
- That a mail went and that its copy lies in Sent are two things. `accepted` with `copy: 'failed'` is a mail that went.
- `outgoing.goes_at` may be long ago when the server was off. Look at the clock, not at the state.
- A mailbox at Microsoft has folders, and its names of mails stay all the same when a mail moves. Do not take `labels: false` for "the ref changes".
- "Removed" from a folder at Microsoft says nothing about where the mail is now. Ask for the mail.
- Microsoft tells the time of a mail in whole seconds. A test in which an answer comes right after our mail waits for the next second.
- An empty thread row, or a mail without a body, is normal while a mailbox fills. `whole` says whether the text is here.
- nodemailer does not say whether a server knows SMTPUTF8, and gives such an address to one that does not. `providers/imap/send.ts` looks for itself, at something private of the library. A test watches over it.
- What a page asks for right before its server ends shows as an error in the console. Leave the page first (`page.goto('about:blank')`).
- `test/dev.ts` sets `CI`, because Vite otherwise ends the process when nobody is at the keyboard.
- Playwright in `package.json`, the picture of the container in `.github/workflows/mail.yml` and the browser belong together. Raise them in one commit.
- The MCP SDK is only for tests, as a real client.

- **The built page has a worker beside it** (`web/worker.ts`), two seconds after the first list. From the second load on it stands between the page and the server, so `page.route` does not see what it answers: the page itself and its files, and nothing of `/api`.
- **One server, one workspace.** In tests the first sign-in decides which, on a server with an address of this machine that listens on it alone. Any other one needs `workspace`, or the code from its log (`auth/door.test.ts`). Somebody of another one can not sign in.
- For an action on mail that lies in the inbox and in Sent there are two mails with one Message-ID. Never take the first of `byMessageId` for the one you mean.
