# How the server works

One process, one Deft. It serves the page, `/api/*` and `/mcp`. A lock on the data folder stops a second one.

## Start

`npm ci && npm run build`, then `node dist/server/main.js` with:

| | |
| --- | --- |
| `DEFT_URL` | The address of your Deft. The only one you must set. |
| `DEFT_EMAIL_URL` | Where people open this server. Default `http://localhost:8790`. |
| `DEFT_EMAIL_PORT`, `DEFT_EMAIL_HOST` | Default `8790` and `127.0.0.1`. |
| `DEFT_EMAIL_DATA` | The data folder. Default `.deft-email/data` in your home folder. |
| `DEFT_EMAIL_KEY_FILE` or `DEFT_EMAIL_KEY` | The master key. Default file `.deft-email/master.key`. |
| `DEFT_EMAIL_BACKUPS` | The folder for backups, on another disk. |
| `DEFT_EMAIL_PRIVATE_HOSTS` | Mail servers inside your own network that may be used, by name, with commas between. Others must have a public address. |
| `DEFT_API_URL` | Only when Deft's API has another address than its pages. |
| `DEFT_EMAIL_GOOGLE_ID`, `…_SECRET`, `DEFT_EMAIL_MICROSOFT_ID`, `…_SECRET` | Your app at Google or Microsoft. |

`node --env-file=<file> dist/server/main.js` reads them from a file.

## Storage

- **One file for the workspace**: people, sign-ins, access, drafts, outgoing mail, notes, links. It cannot be fetched again, so it is backed up.
- **One file for each mailbox**: fetched mail, threads, lists, search. It can be deleted at any time and is filled again.

Every file is encrypted. The key of a mailbox file is random and lies in the workspace file, wrapped by the master key. The key of the workspace file comes from the master key. Sign-ins and Deft's grants are sealed once more. The master key is made at the very first start and never again: when it is missing or wrong, the server says so and does not start.

What people do is tied to the name of a mail: its mailbox, its Message-ID and a mark of its headers. Two mails that look the same there get numbers. The workspace file remembers which name belonged to which thread and what its text was (`pins`), so a mailbox that is fetched again in any order finds its snoozes, notes, links and drafts.

The database itself keeps three promises: a draft has at most one mail that can still go out, a mail that was answered is never sent again, and a mail that came out of a backup is never let go.

## Sign-in

A person signs in at Deft (OAuth with PKCE). The secret of the sign-in works once and only in the browser that began it. Deft says who the person is; the server keeps them as Deft address, workspace and person. The first grant reads the workspace and writes tasks and pages. Saving files and making events are asked for when they are first needed.

The page gets a session of 32 random bytes. The server keeps only its hash. It lasts 30 days from its last use. There are no cookies.

The server believes a yes of Deft for five minutes, and asks again right before a mail goes out.

| Deft says | What happens |
| --- | --- |
| Not a member any more | Sessions, streams, signed addresses and agent keys end, sync stops. Nothing is deleted. |
| The grant has ended, or the answer to a refresh was lost | Reading, sync and scheduled mail wait until the person signs in again. |
| Nothing (it cannot be reached) | Stored mail can be read for 24 hours. Sync and sending wait. |

A refresh token works once. That is written down before it is used, and Deft is asked for a sign of life first.

## Access

`auth/access.ts` answers one question: may this person, or this agent, read, reply in or manage this mailbox? The one who connected a mailbox manages it. Others need a line in its list. An owner or admin of the workspace has no right of their own. What is somebody else's looks the same as what does not exist. An agent never may more than its person.

## Sync

Each mailbox has one keeper, and the keeper does everything in rounds, one thing after the other: ask whether Deft still lets the person in, tell the provider what people did, fetch what is older, look what is new. Between two rounds it waits for a word of the provider, of a person, or for a minute. After a fault it waits longer each time, and says so on the screen from the third one on.

What a person does is written down first, together with how each mail stood before. The page shows it at once, the provider hears it in the next round, and until then it lies over everything the provider says. So nothing jumps back. An undo is the same thing the other way round, for an hour.

When a provider no longer knows what has changed, everything it has is compared with everything here, and nothing is dropped before that is done.

## Sending

One press of Send makes one row, frozen: the bytes, the people, the time. A second press with the same key gets the same row.

1. The row waits for the time to undo, or for its hour. Taking it back closes the row, and the draft is there again.
2. When its time has come, Deft is asked once more. Then `sending` is written to the disk, and only then the first byte leaves. Taking back and sending ask the same row, so only one of them can win.
3. There is one try. What the mail server says about each person is written down. If certainly nothing left, it is tried again for a day or goes back to a draft, with the reason.
4. If the answer is lost, or the server stops in between, nobody knows. The mail is `unsure`, is never sent again by itself, and the person says what is true.

The copy in Sent comes after that. A copy that is missing never means that the mail did not go.

An address with other than plain letters before the @ goes only to a server that knows them (SMTPUTF8). Otherwise it is refused before anything leaves.

## Events

Each event has a number and is written down for two days. A page that was away says its last number and gets the rest, or `start-again`. Access is checked when an event is sent. The server keeps no queue for a slow page.

## Backup and restore

Every five minutes a whole, encrypted copy of the workspace file goes to `DEFT_EMAIL_BACKUPS`: all of the last two hours, one an hour for two days, one a day for a month. `GET /api/server` tells owners and admins when it fails or lies on the same disk. The master key is not in it. **Keep a copy of the key in another place: without it a backup cannot be opened.**

To restore, stop the server, run `npm run restore -- <file>` with the same settings, and start it again.

A backup is a picture of an earlier moment, and nobody knows what went out since. So after a restore:

- every mail that was waiting is on hold and can never be let go. The person says that it went, or takes it back as a draft;
- every unsent draft warns that it may have gone;
- all sessions and agent keys have ended, and Deft is asked before anything is done for anyone;
- the server has a new number. What an old page still had waiting is refused;
- the mail is fetched again.
