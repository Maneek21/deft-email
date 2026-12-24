# How a slice plugs in

The contract is `shared/types.ts`, `shared/api.ts`, `shared/events.ts` and `server/providers/provider.ts`. How things work inside is in [design.md](design.md).

## Changes to the contract files

Made once, when the first four parts were joined:

- `Invite.repeats`: how it repeats, in words, or null. The title is only the title.
- `FrozenMail.utf8`: a name before an @ is not in plain letters. A provider whose server does not know SMTPUTF8 answers `nothing-went` before anything leaves.
- `Message.text` leaves the quoted older mail out, as `html` does. `Outgoing.to` is the To line, `people` is everyone. `Message.outgoing` says that an answer stands in its thread before the mailbox has it.
- The event `outgoing-gone`: a mail was taken back or put back to a draft.
- `send` takes `zone`, the person's time zone, for the line over the quoted mail.

## Your folder

`server/<folder>/index.ts` is there already and answers 501. Replace it. `main.ts`, `http.ts`, `package.json` and the store are not changed by a slice.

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
- `deps.inside` is how parts tell each other something: `check`, `wishes`, `outgoing`, `allowed`, `stopped`, `mailbox`, `mailbox-gone`.
- `deps.events.say(event, { mailbox })` tells the pages. For `threads` give the rows as `mail.row(thread)` has them: each reader gets their own. A draft is for its writer only: `{ mailbox, person }`. `mailbox-gone` goes to `{ person }`, who has no access any more.
- `deps.auth.call(person, tool, args)` is the only way to Deft. Give writing tools an `idempotency_key`: after a lost answer (`DeftAway` with `sent`) call again with the same one. `needs-files` and `needs-events` tell the page to use `signInStart` with `alsoFor`.
- `deps.auth.sign(who, { message, part })` makes a signed address and `deps.auth.signed(what)` reads it. `deps.auth.begin` and `end` are the one-time secrets for a sign-in at Google or Microsoft.
- A provider exports `open: OpenProvider` from `server/providers/<kind>/index.ts`. Get the open one with `deps.providers.of(mailbox)`.
- `agents` exports `mcp(request, deps)` for `/mcp`. `deps.auth.agent(key, need)` says whose key it is.

## The store

- `store.mail(mailbox)` is one mailbox file: `put`, `change`, `moved`, `drop`, `list`, `messages`, `part`, `find`, `state`. `put` takes the `RemoteMessage` and what the reader of mail made of it; everything in `parts` is kept packed under its name.
- `store.db` is the workspace file; its tables are in `store/workspace.ts`. **After every change to a row there that names a thread, call `store.mail(mailbox).refresh([thread])`.** It brings the row, the lists and the counts up to date and gives the thread a new version.
- `listPage` and `rowFor` in `store/lists.ts` make a page of a list and the `ThreadRow` of one person.
- The group of a thread: `mail.guess(thread, …)` for what the server thinks, a row in `groups` for what a person chose.
- When the provider gave a mail a new ref, call `moved` before `change`, so that it stays the same mail.
- A row of `outgoing` that is `sending` when the server starts was cut off in the middle: its answer is lost.
- `wishes` is what a provider has not been told yet. It outlives a mailbox file.

## Rules worth knowing

- Every request that is not GET and not `open` needs `X-Email-Server`, also `threadsById`, `addresses` and `guess`, which only read. One rule is easier to keep than a list.
- The page Deft sends the browser back to is `/signed-in?code=…&state=…`.
- Codes a page must know: `sign-in`, `sign-in-again` (Deft's grant ended), `refused` (wipe everything), `server-restored`, `deft-away`, `needs-files`, `needs-events`, `not-found`, `not-allowed`, `not-understood`, `not-built`, `may-have-gone` (from `send`), `person-has-it` (an agent and a draft the person changed).
- Ids of threads, messages and labels begin with the id of their mailbox and a dot.
- A draft belongs to the one who writes it, also in a shared mailbox. Outgoing mail is seen by all who may read the mailbox; its sender, or somebody who manages the mailbox, may change it.
- An agent's key: a person needs `manage` to open a mailbox to an agent.
- `outgoing.closed_at` is set when the person took a mail back or settled it. The row stays, so its key never sends again. For `send-again` set `again_of`.

## What the contract does not say

- No state of a mailbox says "waits because its person must sign in to Deft again". The page learns it from the code `sign-in-again`.
- `ThreadRow.draft` differs from person to person in a shared mailbox. The server takes care of it; a page must not share rows between people.
- `SendState` has no word for a mail that was taken back. It leaves `outgoing`.
- Deft lists at most 200 people at once. `auth.colleagues` has those; the others are found by name with `member_list`.
- To keep a file in Deft one more tool is needed, `drive_list`, for the drive it goes to. It is on the list of tools. The list is empty until the person has made a first document in Deft: then only `document_create` can make their drive.

## Tests

- `npm run dev` starts a small Deft, the server and the page with made-up mail.
- `test/help/server.ts` (`rig`) gives a whole server, people who sign in, made-up mailboxes, a clock and a page that asks. `test/fake-deft` can remove people, lose answers and be unreachable.
- `test/provider-suite.ts` is what every provider must pass. Give it a `World`.
- `server/providers/fake` is a mailbox that misbehaves as it is told; `box.went` is every mail that truly left.
- The editor base is Squire: small, made for mail, keeps the HTML it is given, and gives plain HTML back. Plain `contenteditable` leaves lists, quotes, pasted text and undo different in every browser. Its cleaner is DOMPurify, which the page has anyway.
- Playwright is 1.63.0 and not the newest, because it fits the browser on the cloud machines. The MCP SDK is only for tests, as a real client.
