# How a part plugs in

The contract is `shared/types.ts`, `shared/api.ts`, `shared/events.ts` and `server/providers/provider.ts`. How things work inside is in [design.md](design.md).

**The contract is fixed.** It changes only by a written request: put it into the report of your `slice ready` commit under `Asks for:`, with the line, the reason and what you do without it. Whoever joins the parts decides, and follows it through in all of them. Until then, work with what is there.

## Who owns what

| Part | Changes | Builds |
| --- | --- | --- |
| `core` | `server/{mailboxes,sync,threads,search}` | `guess`, `reconnect`, changing and removing a mailbox, send-as addresses, labels; the other things in `act` (snooze, label, group, own), `block`; the groups; waking what sleeps; search and people |
| `send` | `server/send` | files of a draft, forwarding, new messages, `send-again`, looking in Sent after a lost answer, the provider's copy of a draft, `unsubscribe`, `answerInvite`, the crash test |
| `write` | `web/src/{write,search,setup}` | the editor, new messages and forwarding, the search results, settings, connecting a mailbox, the first run |
| `deft` | `server/{deft,team}`, `web/src/{deft,team}`, `web/src/ui/{Rail,Defty}.tsx` | tasks, pages, files, events, the panel, notes |

- **Nobody's alone:** `server/{auth,store,events,content,providers}`, `server/{main,http,config}.ts`, `shared/message-page.ts`, `test/`, `package.json`, and in the page `data/`, `lib/`, `styles/` and the rest of `ui/`. Correct a fault there when it stops you: small, with a test, in a commit of its own that says so. Do not tidy up there.
- **Nobody's yet:** `server/agents`, `server/providers/{gmail,graph}`. Leave them.
- What is there in your folder is thin, but it is the real thing. Grow it and keep its names: others call them.
- A route without a handler answers 501. The page shows its words and goes on.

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
- `deps.inside` is how parts tell each other something: `check`, `wishes`, `outgoing`, `allowed`, `stopped`, `mailbox`, `mailbox-gone`. Emit after the transaction, never in it.
- `deps.events.say(event, { mailbox })` tells the pages. For `threads` use `tellPages`, below. A draft is for its writer only: `{ mailbox, person }`. `mailbox-gone` goes to `{ person }`, who has no access any more.
- **A session can end while you wait.** http.ts looks at it again when a body has come in, also a raw one that you read yourself with `readBytes`. After any other long wait, before you do or send something: `who = deps.auth.still(who)`. It throws when the session or key has ended, and gives the person as they are now. `alive(who)` is the same as a question.
- `deps.auth.settings(person)` are the settings of a person, with the defaults filled in.
- `deps.auth.call(person, tool, args)` is the only way to Deft. Give writing tools an `idempotency_key`: after a lost answer (`DeftAway` with `sent`) call again with the same one. The fourth argument runs right before the request leaves, for what may have changed while it waited: is the person still signed in, may they still read the mail. `needs-files` and `needs-events` tell the page to use `signInStart` with `alsoFor`, also when a grant for them has died.
- `deps.auth.sign(who, { message, part })` makes a signed address and `deps.auth.signed(what)` reads it. `deps.auth.begin` and `end` are the one-time secrets for a sign-in at Google or Microsoft.
- A provider exports `open: OpenProvider` from `server/providers/<kind>/index.ts`. Get the open one with `deps.providers.of(mailbox)`. After its sign-in changed: `keepSignIn`, then `inside.emit('mailbox', id)`, which closes it and begins again.
- `agents` exports `mcp(request, deps)` for `/mcp`. `deps.auth.agent(key, need)` says whose key it is.

## The seams

What a part gives to the others. Call these, do not write them again.

| Where | What |
| --- | --- |
| `sync/changes.ts` | `tellPages(deps, mailbox, changed)`: tells the pages about rows. `changed` is what `put`, `change`, `drop` and `refresh` of a mailbox file give back; `together` joins several |
| `sync/index.ts` | `wish(deps, mailbox, […])`: something the provider must be told. In the transaction that writes down what the person did, then `inside.emit('wishes', mailbox)` |
| `threads/actions.ts` | `plan`: one case for each thing a person can do, which says what changes about which mail. Writing it down, showing it, telling the provider and undo are there for all |
| `threads/index.ts` | `wholeThread(deps, person, id)`: a thread as the page gets it |
| `send/index.ts` | `onTheirWay(deps, thread)`: our own mail that no copy in Sent stands for yet |
| `store/outgoing.ts` | `outgoingWhere`, `outgoingOf`: mail on its way, as the page knows it |
| `content/index.ts` | into and out of the store, building a mail, files, invitations, ways out of a list: the list is at its top |
| `shared/message-page.ts` | the page of one message: what may be in it, its colours, its waiting places, its measure. The page uses it through `web/src/lib/html.ts` |

### `core`

- One keeper for each mailbox (`sync/keep.ts`) does everything in rounds, one thing after the other: `check`, `tell`, `fill`, `look`. Put new work for a mailbox into the round, not beside it.
- `tell` keeps the order and tries again with the next round. The columns `tries` and `next_at` of `wishes` are there for you; `next_at` is not read yet.
- Every thread is in the group `rest`. `mail.guess(thread, …)` writes what the server thinks, a row in `groups` what a person chose.
- Snooze is ours: with a row in `snoozes` the store shows a mail as `snoozed`, wherever the provider has it. Nothing writes that row and nothing wakes a mail yet.
- `connect` knows passwords only. `signInFor` tries the servers, `providers.attempt` opens it once, and nothing is kept before `check` said yes.

### `send`

- One press is one row in `outgoing`, and it never becomes another. `takeBack` and `dispatch` both ask that row, in one `UPDATE … WHERE state IN …`, and only one of them gets it. Do it like that for whatever you add.
- `dispatch.ts` is the only file that calls `provider.send`. `sending` is on the disk before.
- After a stop in the middle, or a lost answer, a mail is `unsure`. `provider.findSent` is there and nobody calls it yet: with what it says, the person can be spared the question.
- `unsubscribe` and `answerInvite` are operations too (`kind`), with the same key, hold and states.
- `buildMail` gives `people`, each once. They go into `outgoing_people` as they are, because the provider answers with the same addresses.

### `write`

- `web/README.md` says it in full. `compose`, `openDraft`, `sendDraft` and `takeBack` in `write/index.tsx` are called by the screens. `write/Writing.tsx` is the editor and is loaded with the thread, so that the first load stays small.
- The first load must stay under 130 KB, packed (`web/e2e/build.test.ts`). An editor belongs behind an `import()`.
- The editor base is Squire: small, made for mail, keeps the HTML it is given. It is in `package.json`. Its cleaner is DOMPurify, which the page has anyway.

### `deft`

- One press makes one thing. How is in [design.md](design.md#deft). `make.ts` asks for it, `find.ts` looks for it after a lost answer, `rows.ts` says who is told of it.
- `not-known` means that nobody can say whether it was made. With 503 the page asks again by itself, with 409 only the person can. `other-press`: this key belongs to another person, thread or kind.
- `DeftLink.key` and `from` are for the maker only. `gone` says that it was deleted there or is not shown to this person any more. `earlier`: the answer to a press shows what an earlier wish with this key made.
- `Note.own` is a note that only its writer sees, also in a shared mailbox.
- `setAccess` sends back `list` as `from`, as `access` gave it. `list-changed` (409) says that somebody else changed the list since then.
- `places` takes a part of the name of a project or a person, for those beyond the first 100 or 200.
- The panel of a thread is asked for once and kept (`mail.panels`). When it cannot be had, the page shows the sender and says "Not known right now."
- To keep a file in Deft one more tool is needed, `drive_list`, for the drive it goes to. It is on the list of tools. The list is empty until the person has made a first document in Deft: then only `document_create` can make their drive.
- Deft lists at most 200 people at once. `auth.colleagues` has those; the others are found by name with `member_list`.

## The store

- `store.mail(mailbox)` is one mailbox file: `put`, `change`, `moved`, `drop`, `list`, `messages`, `message`, `part`, `find`, `state`, `threadRef`. `put` takes the `RemoteMessage` and what the reader of mail made of it; everything in `parts` is kept packed under its name. `change` takes only what changed.
- `store.db` is the workspace file; its tables are in `store/workspace.ts`. **After every change to a row there that names a thread, call `store.mail(mailbox).refresh([thread])`** and give what comes back to `tellPages`. It brings the row, the lists and the counts up to date and gives the thread a new version.
- `listPage` and `rowFor` in `store/lists.ts` make a page of a list and the `ThreadRow` of one person.
- When the provider gave a mail a new ref, call `moved` before `change`, so that it stays the same mail. It gives back what changed, like the others: a second copy can go with it. Give that to `tellPages`.
- **A mail can get another name** when its text comes after its headers (`put` of a ref that is here). Keep the ref over a `put`, and look the mail up with `byRef`.
- `refresh` also pins mail with a wish that waits. So write the wish first, then change the mail.
- `people.refused_at` is the time of a refusal. Thirty days later `auth/tidy.ts` throws away what is kept for the person. A part with tables of its own that name a `person` gets no word of it: tell whoever looks after `auth`.
- `wishes` is what a provider has not been told yet. It outlives a mailbox file.

## Rules worth knowing

- Every request with a body in our schema says `Content-Type: application/json`, or it is answered with 415. Raw bytes (`addFile`) say what they are.
- Every request that is not GET and not `open` needs `X-Email-Server`, also `threadsById`, `addresses` and `guess`, which only read. One rule is easier to keep than a list.
- The page Deft sends the browser back to is `/signed-in?code=…&state=…`.
- Codes a page must know: `sign-in`, `sign-in-again` (Deft's grant ended), `refused` (wipe everything), `server-restored`, `deft-away`, `needs-files`, `needs-events`, `not-found`, `not-allowed`, `not-understood`, `not-built`, `newer-draft` and `may-have-gone` (from `send`), `too-late` (from `takeBack` and `undo`), `person-has-it` (an agent and a draft the person changed), `not-known`, `other-press` and `list-changed` (see `deft`). At the end of a sign-in also `another-workspace` and `workspace-not-set`; and `wrong-setting`, when Deft goes by another address than this server has for it.
- Ids of threads, messages and labels begin with the id of their mailbox and a dot.
- A changed draft is looked at as it will be: mailbox, thread and answered mail belong together. Whether they are there is asked only for what changes, so writing can be saved when the answered mail is gone.
- A press of Send that comes again gets its mail only for the same person, key and draft.
- An agent with `file` or `draft` and without `read` reads nothing but its own drafts: `mailboxes(who)` is empty for it, `mailboxes(who, 'reply')` is not. What a route gives back must keep to that too.
- `teamOf` gives a guest only themselves.
- A draft belongs to the one who writes it, also in a shared mailbox. Outgoing mail is seen by all who may read the mailbox; its sender, or somebody who manages the mailbox, may change it.
- `ThreadRow.draft` differs from person to person in a shared mailbox. The server takes care of it; a page must not share rows between people.
- An agent's key: a person needs `manage` to open a mailbox to an agent.
- `outgoing.closed_at` is set when the person took a mail back or settled it. The row stays, so its key never sends again. For `send-again` set `again_of`: the database takes a new mail for a draft that has reached somebody only with it, only for the same draft, and never after `accepted`. After `unsure` the person settles it first, and then a new one needs no `again_of`.
- No state of a mailbox says "waits because its person must sign in to Deft again". The page learns it from the code `sign-in-again`.

## Tests

`npm test` needs nothing. `npm run e2e` needs Chromium; without `npm run build` before it, `start.e2e.ts` is left out. As root with Dovecot and Postfix installed, both also run against real mail servers; `REAL_SERVERS=1` makes a missing one a failure instead of a skipped test. CI does all of it and keeps pictures and videos of what failed.

| | |
| --- | --- |
| `test/help/server.ts` | `rig()`: a whole server with a small Deft and a clock (`clock.ahead`). `signIn`, `connect` (a made-up mailbox), `live` (begins its sync and waits until all is here), `share`, `agent`, `restart`, and `page.ask('route', { params, in })`. `until(look, why)` waits for something |
| `server/providers/fake` | `box.deliver`, `box.elsewhere`, `box.mails`, and `box.behaviour` to let it misbehave. `box.went` is every mail that truly left. `style: 'labels'` is like Gmail, `'folders'` like IMAP: try both |
| `test/fake-deft` | can remove people, lose answers and be unreachable. `remove` ends their grants and tokens, as Deft does, so sign in a colleague who can be asked; `removeButKeepTokens` is the other case. `behaviour.meanwhile` does something while an answer is on its way |
| `test/fake-deft/try-real.ts` | the link with a real Deft API that is empty, over a line that is cut: what the small Deft does is held to it |
| `test/help/disk.ts` | `withDisk`: a disk that breaks, or that is watched |
| `scripts/try-deft.ts` | the same with a real Deft API that is empty: two people, one is taken out, one only disconnects |
| `test/provider-suite.ts` | what every provider must pass. Give it a `World` |
| `server/providers/imap/test` | real servers (`rig.ts`), made-up ones that misbehave (`fake-smtp.ts`), another mail program (`other.ts`) |
| `sync/keep.ts` | set `PAUSE.ms` low, so that a test does not wait after a fault |
| `test/e2e/journey.ts` | the whole way through page, server, Deft and mailbox. `journey.e2e.ts` walks it with the fake provider, `journey-imap.e2e.ts` with Dovecot and Postfix. **Add your steps here** |
| `test/e2e/site.ts` | `test` with the built page (`site`) and `quiet(page)`, which fails a test for every error in the console |
| `web/e2e` | the page alone, with a made-up server inside it (`src/data/stand-in`). It must answer like the real one: change both |

`PICTURES=1 npx playwright test test/e2e/journey.e2e.ts` keeps a picture of every step at 1440x900 and 390x844, light and dark, in `test-results/journey`.

## Traps

- **What a session began ends with it.** Everything in `web/src/data` that waits for an answer must look, after each `await`, whether it still belongs to the same session (`client.ts`, `mail.ts`). A late answer of the old one has signed the next one out before.
- An answer that was asked for before a save may come after it. What the person wrote meanwhile wins.
- A mail is in its thread before the mailbox has it, then the copy in Sent takes its place. The two have different ids. Compare the Message-ID.
- With labels, one mail has one ref for life. With folders, every move gives it a new one, and between two looks the old one is gone. Tests with only one style miss half of the faults.
- That a mail went and that its copy lies in Sent are two things. `accepted` with `copy: 'failed'` is a mail that went.
- `outgoing.goes_at` may be long ago when the server was off. Look at the clock, not at the state.
- An empty thread row, or a mail without a body, is normal while a mailbox fills. `whole` says whether the text is here.
- nodemailer does not say whether a server knows SMTPUTF8, and gives such an address to one that does not. `providers/imap/send.ts` looks for itself, at something private of the library. A test watches over it.
- What a page asks for right before its server ends shows as an error in the console. Leave the page first (`page.goto('about:blank')`).
- `test/dev.ts` sets `CI`, because Vite otherwise ends the process when nobody is at the keyboard.
- Playwright in `package.json`, the picture of the container in `.github/workflows/mail.yml` and the browser belong together. Raise them in one commit.
- The MCP SDK is only for tests, as a real client.

- **One server, one workspace.** In tests the first sign-in decides which. Somebody of another one can not sign in.
- For an action on mail that lies in the inbox and in Sent there are two mails with one Message-ID. Never take the first of `byMessageId` for the one you mean.

## What was changed when the first four parts were joined

- `Invite.repeats`: how it repeats, in words, or null. The title is only the title.
- `FrozenMail.utf8`: a name before an @ is not in plain letters. A provider whose server does not know SMTPUTF8 answers `nothing-went` before anything leaves.
- `Message.text` leaves the quoted older mail out, as `html` does. `Outgoing.to` is the To line, `people` is everyone. `Message.outgoing` says that an answer stands in its thread before the mailbox has it.
- The event `outgoing-gone`: a mail was taken back or put back to a draft.
- `send` takes `zone`, the person's time zone, for the line over the quoted mail.
- `Change.place` may be `sent`: an undo brings our own mail back there.
- `apply` answers once for every mail. What the provider refuses is `ok: false`; it throws only when it could not ask.
