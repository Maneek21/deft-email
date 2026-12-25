# How the server works

One process, one Deft, one workspace. It serves the page, `/api/*` and `/mcp`. A lock on the data folder stops a second one.

## Start

`npm ci && npm run build`, then `node dist/server/main.js` with:

| | |
| --- | --- |
| `DEFT_URL` | The address of your Deft. The only one you must set. |
| `DEFT_EMAIL_URL` | Where people open this server. Default `http://localhost:8790`. |
| `DEFT_EMAIL_WORKSPACE` | The one workspace this server belongs to, by the id Deft has for it. You must set it when others can open the server. |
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
- **The folder `files`**: the files of drafts, and the finished bytes of mail that is on its way. Each lies there once, sealed with a key of its own, and that key is in the workspace file. A row names it; what no row names is swept away.

What one `put` writes to both files is one step: the part for the workspace file is committed there first, inside the step of the mailbox file. When something fails, both stay as they were. A stop between the two commits heals when the same mail comes again.

Every file is encrypted. The key of a mailbox file is random and lies in the workspace file, wrapped by the master key. The key of the workspace file comes from the master key. Sign-ins and Deft's grants are sealed once more. The master key is made at the very first start and never again: when it is missing or wrong, the server says so and does not start. It is on the disk, with its folder, before anything is written with it.

What people do is tied to the name of a mail: its mailbox, its Message-ID and a mark of its headers. Two mails that look the same there get numbers. The workspace file remembers which name belonged to which thread, what its text was and whether the provider had it in Sent (`pins`), so a mailbox that is fetched again in any order finds its snoozes, notes, links and drafts. Mail with a wish the provider has not heard, or with an action that can still be undone, is remembered too.

- **The mail that fits a pin best has its name, whoever came first.** The text says more than the place. When only the headers are here, and the text comes later, the name is looked at once more, and two mails can change their names. So after a mail got its text, look it up by its ref.
- **When one of two copies goes, the other takes its name**, because mostly the mail was moved in another program. Not when something rests on its own name, and not when it is the copy in Sent of a mail that was elsewhere, as when we write to ourselves.

After a stop that was not clean, the rows of threads people did something with are brought up to date, each mailbox when it is first opened. That is remembered until all of them had it.

The database itself keeps its promises: a draft has at most one mail that can still go out, a draft that has reached anybody makes no new one, a new try belongs to the draft of the first, a mail that was answered is never sent again, and a mail that came out of a backup is never let go.

## Reading mail

A mail can hold anything, and nobody can stop a pattern from the thread it runs in. So mail is read and built in two threads beside the server, with one queue. A job has 10 seconds and 512 MB; then its thread is ended and the next job gets a fresh one. The server goes on answering meanwhile.

A mail that cannot be read has its head, and says why the rest is not there. So does one whose text the provider does not hand over. An answer to it goes without a quote, and it is not passed on. When the reader gets better, its number (`FORM`) goes up, and each mail is read once more when it is opened.

## Sign-in

One server belongs to one workspace. `DEFT_EMAIL_WORKSPACE` names it. Without it, a server that only its own machine can open takes the workspace of the first sign-in and writes that to its log; every other server lets nobody in, and tells whoever tries which id to set. Once known it stays: another setting stops the start. Somebody of another workspace is refused before anything of them is kept, and Deft gets their tokens back.

A person signs in at Deft (OAuth with PKCE). The secret of the sign-in works once and only in the browser that began it. Deft says who the person is; the server keeps them as Deft address, workspace and person. The first grant reads the workspace and writes tasks and pages. Saving files and making events are asked for when they are first needed.

The page gets a session of 32 random bytes. The server keeps only its hash. It lasts 30 days from its last use. There are no cookies.

The server believes a yes of Deft for five minutes, and asks again right before a mail goes out. The person's role comes with every yes. The list of members is asked for once an hour.

| Deft says | What happens |
| --- | --- |
| Not a member any more | Sessions, streams, signed addresses, grants and agent keys end, sync stops. Nothing is deleted for thirty days. |
| The grant has ended, or the answer to a refresh was lost | Reading, sync and scheduled mail wait until the person signs in again. |
| Nothing (it cannot be reached) | Stored mail can be read for 24 hours. Sync, sending and whatever must be fetched from a provider wait. |
| That it goes by another address | A wrong setting, and said as one. Nobody is signed out for it. |

Deft ends the grant of somebody it takes out, and in the same way when they only disconnect Email. So when a grant dies by a clear answer, a colleague who is in and is no guest is asked about them (`member_get`), before anybody is told anything. Not found means refused. Found, no answer or nobody to ask means signed out, and it is asked again when a colleague is next let in. A full list of members without them says the same.

Thirty days after a refusal what is kept for the person is thrown away: their mailboxes, drafts with their files, mail that never went, keys, settings, and what only they could see of Deft. A mailbox others use stays for them, with the mail that went and the notes in it. Whoever Deft has let in again by then loses nothing, and whoever is only signed out never does. A colleague is asked once more before anything goes.

A refresh token works once. That is written down before it is used, and Deft is asked for a sign of life first. Tokens nobody waits for any more, because the grant was replaced or taken away meanwhile, go back to Deft.

Everything that takes time can outlive a session. So it is looked at once more after a body has come in, and after each wait for Deft.

## Access

`auth/access.ts` answers one question: may this person, or this agent, read, reply in or manage this mailbox? The one who connected a mailbox manages it. Others need a line in its list. An owner or admin of the workspace has no right of their own. What is somebody else's looks the same as what does not exist. An agent never may more than its person. It reads only with the right to read; one that only drafts sees its own drafts and nothing else. A guest is told of nobody else in the team.

## Sync

Each mailbox has one keeper, and the keeper does everything in rounds, one thing after the other: ask whether Deft still lets the person in, tell the provider what people did, fetch what is older, look what is new. Between two rounds it waits for a word of the provider, of a person, or for a minute. After a fault it waits longer each time, and says so on the screen from the third one on.

After a refused password it is silent: some providers lock a mailbox after a few wrong tries. Only a new sign-in, or somebody who presses "Check now", ends that. When only the server that sends refuses, reading goes on, and the page says that sending does not work.

A mail that cannot be stored, though nothing is wrong with the files or the disk, is left out after the second try, with a line in the log. It is tried again once a day. So one mail never stops a mailbox.

What a person does is written down first, together with how each mail stood before. The page shows it at once, the provider hears it in the next round, and until then it lies over everything the provider says. So nothing jumps back. What the provider refuses goes back to how it is there, and the person who did it is told in its words. An undo is the same thing the other way round, for an hour.

Two threads can turn out to be one. The name that goes leads to the one that stays, so an open page, a draft and an action go on.

When a provider no longer knows what has changed, everything it has is compared with everything here, and nothing is dropped before that is done.

## Sending

Before that the person hears what is worth a question: a mail that is larger than the server takes, with both sizes, and a mail to more than 50 people, with their number.

One press of Send makes one row, frozen: the bytes, the people, the time. A second press with the same key gets the same row.

1. The row waits for the time to undo, or for its hour. Taking it back closes the row, and the draft is there again.
2. When its time has come, Deft is asked once more. Then `sending` is written to the disk, and only then the first byte leaves. Taking back and sending ask the same row, so only one of them can win.
3. There is one try. What the mail server says about each person is written down. If certainly nothing left, it is tried again for a day or goes back to a draft, with the reason. When the server asks to wait, the whole mailbox waits that long.
4. If the answer is lost, or the server stops in between, nobody knows. The mail is `unsure`, is never sent again by itself, and the person says what is true.

The copy in Sent comes after that. A copy that is missing never means that the mail did not go. When a copy of the provider names no Bcc people, the one who sent the mail still sees them, from the row.

An address with other than plain letters before the @ goes only to a server that knows them (SMTPUTF8). Otherwise it is refused before anything leaves.

## Events

Each event has a number and is written down for two days. A page that was away says its last number and gets the rest, or `start-again`. Access is checked when an event is sent. The server keeps no queue for a slow page.

## Backup and restore

Every five minutes a whole, encrypted copy of the workspace file goes to `DEFT_EMAIL_BACKUPS`: all of the last two hours, one an hour for two days, one a day for a month. The files it names go into the folder `files` there, each once, and stay as long as a copy names them. A restore brings them back and names those that are missing. `GET /api/server` tells owners and admins when it fails or lies on the same disk. The master key is not in it. **Keep a copy of the key in another place: without it a backup cannot be opened.**

To restore, stop the server, run `npm run restore -- <file>` with the same settings, and start it again. A copy says inside that it is one, and no server starts on a copy that was only put in the place of the file. When a restore is stopped in the middle, the server does not start either: run it again. The folder for backups may hold other files. Only our own unfinished copies are cleared away there.

A backup is a picture of an earlier moment, and nobody knows what went out since. So after a restore:

- every mail that was waiting is on hold and can never be let go. The person says that it went, or takes it back as a draft;
- every unsent draft warns that it may have gone;
- all sessions and agent keys have ended, and Deft is asked before anything is done for anyone;
- the thirty days of somebody who was refused begin again;
- the server has a new number. What an old page still had waiting is refused;
- the mail is fetched again.
