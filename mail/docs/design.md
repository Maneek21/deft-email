# How the server works

One process, one Deft, one workspace. It serves the page, `/api/*` and `/mcp`. A lock on the data folder stops a second one.

## Start

`npm ci && npm run build`, then `node dist/server/main.js` with:

| | |
| --- | --- |
| `DEFT_URL` | The address of your Deft. The only one you must set. |
| `DEFT_EMAIL_URL` | Where people open this server. Default `http://127.0.0.1:8790`. |
| `DEFT_EMAIL_WORKSPACE` | The one workspace this server belongs to, by the id Deft has for it. Not needed: without it the log has an address that an owner or admin opens once. |
| `DEFT_EMAIL_PORT`, `DEFT_EMAIL_HOST` | Default `8790` and `127.0.0.1`. |
| `DEFT_EMAIL_DATA` | The data folder. Default `.deft-email/data` in your home folder. |
| `DEFT_EMAIL_KEY_FILE` or `DEFT_EMAIL_KEY` | The master key. Default file `.deft-email/master.key`. |
| `DEFT_EMAIL_BACKUPS` | The folder for backups, on another disk. |
| `DEFT_EMAIL_PRIVATE_HOSTS` | Mail servers inside your own network that may be used, by name, with commas between. Others must have a public address. |
| `DEFT_API_URL` | Only when Deft's API has another address than its pages. On the computer of Deft itself it is found without this. With https, or in the image of Email `http://<service>:<port>` over a network of Docker on this machine. |
| `DEFT_EMAIL_GOOGLE_ID`, `…_SECRET`, `DEFT_EMAIL_MICROSOFT_ID`, `…_SECRET` | Your app at Google or Microsoft. On your own computer the one at Microsoft needs no secret. |

`node --env-file=<file> dist/server/main.js` reads them from a file.

**In Docker** (`Dockerfile`, `compose.yml`) these are set already: it listens on every address of its container, of which only `127.0.0.1` of the machine gets a door, and the data, the key and the backups are three volumes at `/data`, `/key` and `/backups`. The server runs as the user 10001, who may write there and nowhere else. A stop ends it as `SIGTERM` does anywhere. `compose.same-machine.yml` puts it into the network of a Deft on the same machine too, and only there `DEFT_API_URL` begins with `http://`.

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

A reading can also be stopped because the computer slept or had too much to do. So a mail whose reading was stopped is read again when somebody opens it, with a pause that grows from a minute to an hour, and at once when somebody presses "Try again". Until then it stays as it was.

A mail says what a person sees of it, and only that goes into the list, the search, a quote and a mail that is passed on. Words without size or sight are not seen, and neither is what a style or the sheet of the mail takes away. The sheet counts as a browser counts it, for rules made of names, tags, spaces and `>`.

## Waiting for an answer

"Remind me if nobody answers" hangs on the mail that went. The wish is saved with the draft and written down beside the mail when Send is pressed, in the same step. It begins to run when the provider has taken the mail, and goes with a mail that is taken back or refused; the draft that comes back has the wish again. Of a mail nobody is sure about it knows nothing until the person says that it went.

There is one clock, the one that wakes what was snoozed. But only a look at the provider can say that nobody has answered. So when the time has come the provider is asked first, and at the end of that look each reminder is settled: somebody has written since, and it is gone, or nobody has, and the thread stands on top of the inbox of whoever waited. A server that was off, a computer that slept and a mailbox that is filled anew all begin with such a look, so it comes once and never too early. A provider that cannot be asked keeps it waiting, and so does a mail that it names and does not hand over yet.

An answer is any mail in the thread that is not ours, does not lie in spam and was written by somebody. So is one that a colleague sent out of the same shared mailbox since then (`outgoing.person`): they have seen to it. What lay in the thread before the mail had gone is none. Out of office, a bounce and a receipt are none (`isAutomatic`): the reader of mail knows them by their headers, and the few servers that say it only in the subject are known by that.

When it comes back, the devices of that person hear it (see [below](#new-mail-while-no-page-is-open)).

It is one row for each person and thread, in the workspace file, so it is in the backup. The row of the thread knows all who wait there, and `rowFor` shows each only their own.

## Muted threads

A muted thread is one row in the workspace file (`mutes`), beside `snoozes`, so it is in the backup and works for every kind of mailbox. It belongs to the thread and not to a person: in a shared mailbox it counts for everybody, as archiving does. The provider knows nothing of it.

New mail in it goes the way of a rule: in the step that stores the mail, after the rules had their say, it is filed in the archive as an action that nobody pressed. So the inbox never shows it, no device is told, the provider hears of it once, and mail that a rule has filed already is not moved again. A thread that sleeps and is muted does not wake up in the inbox.

It ends when a mail of ours has gone in that thread, also from another program, when a note names somebody in it, when it is given to somebody, and when somebody puts it back into the inbox, here or elsewhere, or snoozes it. Ending it moves nothing. Who waits for an answer in it is still told when nobody has written; the answer itself lies in the archive.

## Rules

A rule is one sentence, when and then: from whom, to which of the addresses, words in the subject, with a file, from a mailing list; out of the inbox, a label or a folder, a star, read, and the group it stands in. It never deletes, sends, forwards or answers.

It runs here and not at the provider, so it is the same for all of them, and a page can say what was done and take it back. A mail that has come into the inbox is held against the rules in the step that stores it: the inbox never shows it, no device is told of it, and what the provider must hear waits in `wishes` like after a press. The provider is told after every 100 mails, also while more come in. All rules that fit are applied from top to bottom. Where a mail stands is one thing, and the upper rule that says something about it decides; labels, the star and "read" add up.

Some mail stays in the inbox although a rule fits, because somebody waits for it or works on it: an answer that a person asked to be reminded of, an invitation that nobody has answered, a thread that somebody has taken over, writes in or has a draft in. It still gets its label and its star.

**Each thing is done once.** What rules did with a mail is written down in the same step as the mail, by the name of the mail, and that name comes from its Message-ID. So a mailbox that is told twice, filled anew after a restore or a new way in, or that has the same mail in two folders does nothing twice, and what a person has put back stays. What a killed server had not told the provider it tells after the start. It is kept for 91 days, and a mail that is older than that is never new to a rule. A mailbox that is filled runs no rules; mail that came while the server was off does run them. A rule is for mail that came after it was made, changed or switched on. For what lies in the inbox already the person is asked, and that is one action with one undo.

In a shared mailbox a rule can give a thread to somebody. One that somebody has already is left alone. When the person may not answer there any more the rule gives it to nobody, does the rest, and says so in the settings.

A rule names its label by id and remembers what it was called. It goes along when the label gets another name, and finds it by name when the mailbox changes its way in. When it is gone the rule does nothing at all, and says so in the settings.

After somebody has filed mail of one sender in the same way by hand for the third time in two weeks, the answer to that press offers a rule, once for each sender. Nothing else suggests anything.

## Out of office

The provider answers, not this server, so it goes on while this server is off. Nothing of it is kept here but from when until when, which every page of the mailbox shows over the list.

| | |
| --- | --- |
| Gmail | `users.settings.getVacation` and `updateVacation` ([Google](https://developers.google.com/workspace/gmail/api/reference/rest/v1/VacationSettings)). Reading is part of the permission that the mailbox has, changing needs `gmail.settings.basic`. One text; for everybody or for the contacts of the person. The subject, the looks of words that did not change, and "only my company" stay as Google has them |
| Microsoft | `automaticRepliesSetting` in `me/mailboxSettings` ([Microsoft](https://learn.microsoft.com/en-us/graph/api/resources/automaticrepliessetting)), with `MailboxSettings.ReadWrite` for both. Two texts, one for the company and one for everybody else; a personal account has one |
| A mailbox with a password | IMAP has no way for it. The page says where it is set, for the providers the setup knows |

The permission is asked for when somebody first needs it, on the page of the provider, and what was written stands in the window again after that. Whoever says no there keeps the mailbox as it was. What is set somewhere else shows when the window opens, and over the list with the next sign-in to the mailbox, at the latest after an hour. When the last day is over the line goes by itself.

## Whose is a thread

A thread in a shared mailbox is somebody's or nobody's. That is one row in `owners` (`store/owners.ts`), with the person and the time, and there are no other states. It is asked for in one place who may have a thread: somebody who is in the workspace and may answer in this mailbox now (`mayHave`). Giving asks for the right to sort, taking back too, and the later press counts. An undo gives nothing back to somebody who may not have it any more.

- **Whoever answers has it.** The row is written in the step that writes down that the provider has taken the mail (`answeredBy`), so nothing lies between the two, whenever the server stops. It is written only when there is none, for the person who pressed Send, and for an answer: a new mail, one that is passed on, an answer to an invitation and an automatic reply are none.
- **It stays** whatever becomes of the mail. Of two threads that become one the later row stays.
- **Whoever may not answer there any more has nothing there** (`letGo`): when somebody is taken out or may only read or sort, when Deft refuses them or its list of members lacks them, and once at the start, also with a backup.
- **The lists** lie in the file of the mailbox: `with:<person>` for what they have in the inbox, `kept:<person>` for what they have elsewhere, but not in spam or in the bin, and `had` for what anybody has. What nobody has is the inbox without `had`.
- **Who hears of it.** Whoever is given something gets the event `given` after the rows, and a quiet notice on their devices; what comes together is one. New mail in a thread that somebody has is told to that person alone, when it is of the kind that they chose.
- **Who may know.** The list of those who use a mailbox (`Mailbox.people`) goes only to those who read it. A guest sees nobody in it but themselves, and `somebody` in place of a colleague whom Deft does not show them.

## Whose name others see

The address on a mail belongs to the mailbox. The name beside it is chosen for a shared one: one name for the mailbox, or that of whoever presses Send (`shared/outside.ts`). It is written into the mail when Send is pressed, so a mail that waits for its hour keeps it. An answer to an invitation has the name and address that were invited. Who pressed Send is known from the row of the mail (`outgoing.person`) and is shown to the team only (`Message.sentBy`). It is in no header and no text.

## Sign-in

One server belongs to one workspace, and once known it stays. Somebody of another one is refused before anything of them is kept, and Deft gets their tokens back. It is known in one of three ways:

- `DEFT_EMAIL_WORKSPACE` names it. This counts more than the others: another workspace than the one that is kept stops the start.
- A server that only its own machine can open, by its address and by where it listens (`DEFT_EMAIL_HOST`), takes the workspace of the first sign-in.
- Every other server lets nobody in until somebody has opened **the address in its log**. Its code is 32 random bytes, made anew at each start, good for one hour and until it was used. The server knows only its hash, which each start forgets. It stands behind `#`, so neither a proxy nor Deft sees it; the page takes it out of the address and gives it to this server in a header (`X-Email-Door`). Whoever comes by it signs in as always, and when Deft says that they are an owner or admin of their workspace, the server is that workspace's, in the step that keeps the person. A member who tries it changes nothing. A code that is wrong, old, used or from before the last start gets one and the same answer.

The mark that the server was opened this way (`opened`) lies beside the workspace, in the backup too. A workspace that only the setting named has none: without the setting that server is closed again, and its log has an address for the owners of that workspace alone.

A person signs in at Deft (OAuth with PKCE). The secret of the sign-in works once and only in the browser that began it. Deft says who the person is; the server keeps them as Deft address, workspace and person. The first grant reads the workspace and writes tasks and pages. Saving files, making events and asking Defty are asked for when they are first needed.

Deft gives an app only what it named when it registered. So when Email needs a permission that it did not name, because Deft has learned it since, it registers once more. What people have allowed under the name before goes on with that one.

What Deft calls its tools stands in every sign-in, and Deft takes no other name. So the server asks Deft once what it goes by (`auth/where.ts`), and at its start the log says how that went. On one's own computer the pages and the API of a Deft have two addresses, and only the API says anything about itself. The pages name it to the browser, and it counts when it names the pages in turn.

Plain http does not leave this machine. In the image of Email, and nowhere else, `DEFT_API_URL` may have the name of a service in a network of Docker, one word without a dot. Before each question that name is looked up, and only an address that is not public and lies in a network this machine is in itself is asked, and exactly that one. No router passes it on, so nobody between the two hears a token. This holds for the networks that Docker makes inside of one machine, as with our compose files. Whoever puts the container into the network of the machine itself (`host`, `macvlan`) or into one over several machines (`overlay`) takes `https://` there. Deft still has to say that it goes by `DEFT_URL`.

The page gets a session of 32 random bytes. The server keeps only its hash. It lasts 30 days from its last use. There are no cookies.

When a session runs out the page shows nothing any more, and what a person has begun stays in this browser until the same person of the same workspace signs in: their drafts, their notes, and what stood in a form. That last one can hold words of a mail, so it lies in the locked copy beside the drafts and nowhere else, never with a password or a key. It stands in its form again, not saved, and goes when it is saved, thrown away or closed, and with the copy. A press for Deft that found the session gone goes back into its card with the same key. When what the form was about is gone, one line says so and lets the person copy the words.

The server believes a yes of Deft for five minutes, and asks again right before a mail goes out. The person's role comes with every yes. The list of members is asked for once an hour.

| Deft says | What happens |
| --- | --- |
| Not a member any more | Sessions, streams, signed addresses, grants and agent keys end, sync stops. Nothing is deleted for thirty days. |
| The grant has ended, or the answer to a refresh was lost | Reading, sync and scheduled mail wait until the person signs in again. |
| Nothing (it cannot be reached) | Stored mail can be read for 24 hours. Sending waits at once. Sync and whatever must be fetched from a provider go on for five minutes after the last yes, and wait then. |
| That it goes by another address | A wrong setting, and said as one. Nobody is signed out for it. |

Deft ends the grant of somebody it takes out, and in the same way when they only disconnect Email. So when a grant dies by a clear answer, a colleague who is in and is no guest is asked about them (`member_get`), before anybody is told anything. Not found means refused. Found, no answer or nobody to ask means signed out, and it is asked again when a colleague is next let in. A full list of members without them is a reason to ask too.

Thirty days after a refusal what is kept for the person is thrown away: their mailboxes, drafts with their files, mail that never went, keys, settings, and what only they could see of Deft. A mailbox that others use too stays, with the mail that went and the notes that were not for the writer alone, until the thirty days of all of them are over. Whoever Deft has let in again by then loses nothing, and whoever is only signed out never does. A colleague is asked once more before anything goes, and right before it goes the server looks whether it is still the same refusal.

A refresh token works once. That is written down before it is used, and Deft is asked for a sign of life first. Tokens nobody waits for any more, because the grant was replaced or taken away meanwhile, go back to Deft.

Everything that takes time can outlive a session. So it is looked at once more after a body has come in, and after each wait for Deft.

## Access

`auth/access.ts` answers one question: may this person, or this agent, read, sort, reply in or manage this mailbox? The one who connected a mailbox manages it. Others need a line in its list. An owner or admin of the workspace has no right of their own. What is somebody else's looks the same as what does not exist. An agent never may more than its person. It reads only with the right to read; one that only drafts sees its own drafts and nothing else. A guest is told of nobody else in the team.

Who shares a mailbox says who sees it (`team`). The whole list is saved at once, and only by somebody who began from the list as it is, so nobody who was taken out comes back by accident. A note that was written while the mailbox was one person's alone stays theirs. Whoever is taken out gets `mailbox-gone` over the open stream.

## Agents

A person can give a program a key of its own, for mailboxes that they manage, with the right to read, to sort and file, or to write drafts. The key is 32 random bytes, and the server keeps its hash. With each call it asks the same as for a page: whether Deft still lets the person in, and whether person and agent may do this here. Wrong keys are slowed down as sign-ins are, and no key, a wrong one and an ended one get the same answer.

`/mcp` speaks the Model Context Protocol over HTTP without sessions: one message, one answer. A tool is a few requests to the routes of the page, made with the key. So an agent never gets further than a route lets it, and there is no route on which one can send, delete, put something into Deft or write a note. Sent to a route itself a key opens nothing, so whatever an agent does is counted, marked and written down. A page of another place on the web is refused by its `Origin`.

What a mail says comes from strangers, and some of it is written for assistants. It stands in one field with a name that says so. Out come the words that a person would see in the page: not what a style, a size, a colour like its paper or a place outside of the mail takes away, no comments, and none of the letters that have no shape. It is measured in a narrow, a middle and a wide window: what one of them shows comes out. The answer names what was left out, what only some windows show, and that a mail has looks which can not be worked out without a browser.

An agent asks the person to send. The question hangs on the draft. The thread then stands on top of the inbox with a line of the agent, a new mail on top of the drafts, and the devices of the person hear it as they hear of mail. It is over when the person sends, says "Not now", throws the draft away or puts the thread away. From the first change by the person the draft is theirs.

What an agent did, and what it was refused, is written down for its person, for ninety days, without a word of a mail. A key ends when its person ends it, signs out everywhere, is not let in any more or has no mailbox left in it, and with a restore.

## Deft

**One press, one thing.** A press has a key. It is written down with everything the person wants before Deft is asked, and right before each call that changes something the server asks again whether the person is still signed in and may still read the mail. Deft answers a key that it knows with what it made then. So the same wish always goes with the same key, and another wish under the same press goes with another one, made from both.

**When an answer is lost, the server looks first.** The last line of every task and event is the way back to the mail, with a mark of this one press (`?press=`, the first twelve signs of its key). The look goes by the mark and by nothing else:

| | how | when it can not say "not there" |
| --- | --- | --- |
| task | the newest tasks of its project, back to the time of the press | there are too many newer ones |
| page | its own address, which is made from the press | never |
| event | the search of Deft, which reads titles and texts of events | never |
| file | the end of its upload once more, for ten minutes | after that, or after Deft was started anew |

What is there is the answer. What is not there is asked for again. When the look can not say, the server stops: `not-known` where the same can be tried again, `cannot-find` where it never helps. Then the person looks in Deft, and the page opens the card again with all that was typed and a new key. A file has no key in Deft, so it is only sent again after a new press. Only an answer of the tool itself is a clear no; what is said at the door (401, 403, 5xx) leaves it open.

**Who is told of a link.** The maker always is. Others who read the mailbox are told of a task or of a page for all only after Deft has shown it to them: the server asks with their own sign-in when they open the thread and keeps the answer in `link_seen`. Until then they get `look-again` without a word about what it is, and it does not count in their lists. The row in `link_seen` also keeps the words Deft gave to that person (title, status, who, day), and nobody is shown the words of another one: `links` has those of the maker. When one person's look brings something else than they saw before, everybody else who knows of the thing is asked at once, each with their own sign-in. Until they have their own answer they see what they were shown last, and after a no nothing. Files, events and pages for oneself are for the maker alone.

**How things stand** is asked when somebody opens the thread, ten at most in one look and thirty calls a minute for one person, so that sending always gets through. One that can not be asked does not hold up the others. A file is never asked for, because that would begin an upload.

What a mail says goes to Deft as plain words: in a task as rich text in which only our own link is a link, in a page as Markdown in which every sign that means something is written as the sign itself.

## Asking Defty

Defty is the assistant of the workspace in Deft. In an open thread a person can ask it for a draft of a reply, for what was agreed, or anything else about these mails. It is there only when an owner or admin has turned it on in Deft, and for members, not for guests. Nobody asks but the person, with a press: nothing is read ahead, and never for new mail.

**The way.** The page names the messages. The server looks whether each is in this thread and open to the person, makes one text of what they see of them, and gives it to Deft with the wish. Deft puts it to the AI provider that the workspace has chosen itself. The panel names that provider before the press, and Deft gives a mark for its exact address. The mark of the name that was on the screen goes along, so a text never goes to another place than the one the person read.

**What is read.** The mail that is answered first, then the others from the newest on, until 20,000 signs or 30,000 bytes are full, the wish with them. One that does not fit goes in from its beginning, and nothing after it. Words that a person would not see are left out, as for an assistant with a key, and it is said how many. What is quoted under an answer goes along only where it stands in no other mail of the thread. The person hears what was not read, and which mail holds words that may be hidden from them.

**Once.** A question has a key, and Deft puts none to a provider twice. When the answer is lost nobody knows what it has cost, so only a person asks again. Closing the panel, Stop, and leaving the page end the question here and at Deft, and an answer that comes after that is thrown away.

**The draft.** To whom it goes, from where and with which subject is decided as for any reply, never by the AI. Its words are taken as plain text. Right before it is written down the server looks once more: whether the person is signed in and may still read these mails and answer here, whether somebody else has written since, and whether they have a reply in this thread already. In the last two cases no draft is made, and the text stands in the panel alone. It never goes by itself. Whatever a mail tells an AI to do, what comes of it is words in a draft that a person reads before they send it.

The answer is in no table, no event and no log. What is typed and not asked yet lies in this browser only, as a private note that was begun does: until it is answered or emptied, or the person signs out by hand. In a shared mailbox only the one who asked sees the question, the answer and the draft, and the mail that went says to the others that Defty wrote it.

## Sync

Each mailbox has one keeper, and the keeper does everything in rounds, one thing after the other: ask whether Deft still lets the person in, tell the provider what people did, fetch what is older, look what is new. Between two rounds it waits for a word of the provider, of a person, or for a minute; a provider that sends no word by itself is asked every 25 seconds. After a fault it waits longer each time, and says so on the screen from the third one on.

After a refused password it is silent: some providers lock a mailbox after a few wrong tries. Only a new sign-in, or somebody who presses "Check now", ends that. When only the server that sends refuses, reading goes on, and the page says that sending does not work.

A mail that cannot be stored, though nothing is wrong with the files or the disk, is left out after the second try, with a line in the log. It is tried again once a day. So one mail never stops a mailbox.

What a person does is written down first, together with how each mail stood before. The page shows it at once, the provider hears it in the next round, and until then it lies over everything the provider says. So nothing jumps back. What the provider refuses goes back to how it is there, and the person who did it is told in its words. An undo is the same thing the other way round, for an hour. Once it is done, a mail stands here where the provider says that it lies: our own mail that is archived at Google lies in Sent, because that label never goes.

Two threads can turn out to be one. The name that goes leads to the one that stays, so an open page, a draft and an action go on.

When a provider no longer knows what has changed, everything it has is compared with everything here, and nothing is dropped before that is done and it was asked once more what has changed meanwhile.

Two mails can have the same head. What was done to one of them is told to the provider only when its text says which of the two it is. The texts are fetched for that; when they are not to be had, nothing is done and the person hears it.

**Marks over IMAP.** A server goes on with a command of a line that was cut, and can come to it after the next line has done something newer. So a mark is set only where nothing has changed since we looked (`UNCHANGEDSINCE`), at every server that counts changes; what somebody else has changed is looked at again.

**Moving over IMAP.** Before a move it is written down where the mail goes and how to know it: its Message-ID, its time, its size. When the line breaks, the next try looks first at both places. A server can finish a move that nobody waits for any more, so a second copy can come late. It is taken away for ten minutes after the last try, and only while the first one is surely there, beside it or where it was moved on to, and says the very same. Whatever is taken away is looked at right before, in the folder that is open for it, because another program can have put another folder in its place. When it is not certain, the mail stays.

A mail that the provider says nothing about is not gone. It is asked for some more times, then written down in the step in which the rest goes on, and asked for again after a minute, two, four, and once a day at the most. When the provider says nothing about any mail, nothing moves.

A mailbox at Gmail can change its way in, between an app password and Google. Every mail has a name in both, so nothing is fetched again. The work by the old way ends first, and what it still brings is not written: each change has a number, and every step compares it. Labels, places and the point from which changes count move in one step with the sign-in. The mailbox file says which way it belongs to, so a stop between the two files is noticed, and then everything is compared once.

## Mailboxes at Microsoft

Outlook.com, Hotmail, Live and Microsoft 365 are read and sent with Microsoft Graph, and with nothing else. The reasons, from Microsoft's own pages on 26 December 2026 (read in [their](https://github.com/microsoftgraph/microsoft-graph-docs-contrib) [public](https://github.com/MicrosoftDocs/entra-docs) sources and in what a web search shows of them):

1. **Both kinds of mailbox.** Graph with `Mail.ReadWrite` and `Mail.Send` works for personal and for company accounts, and [one agreement](https://learn.microsoft.com/en-us/graph/permissions-reference) covers reading and sending.
2. **What is switched off.** Sending over SMTP is [off for every company that came after January 2020](https://learn.microsoft.com/en-us/exchange/mail-flow-best-practices/how-to-set-up-a-multifunction-device-or-application-to-send-email-using-microsoft-365-or-office-365) until an admin switches it on. People [write the same](https://learn.microsoft.com/en-us/answers/questions/6058847/new-personal-outlook-com-account-smtp-auth-disable) of new personal mailboxes, where nobody can switch it on. The person could agree to everything and still not send.
3. **Two ways would mean two agreements**, because IMAP and SMTP want tokens of their own, and two names for each mail.
4. **Size.** A question to Graph holds [4 MB](https://learn.microsoft.com/en-us/graph/use-the-api). So a mail is put into Drafts, and [files up to 150 MB](https://learn.microsoft.com/en-us/graph/outlook-large-attachments) go after it in pieces. The mailbox says itself how large a mail may be.
5. **Doubts about a send.** Everything that is large and slow happens while the mail is a draft. Only the last, small question sends it, and the draft and its copy in Sent have [the same name](https://learn.microsoft.com/en-us/graph/outlook-immutable-id). So after a lost answer we know where to look. Over SMTP nobody could say.
6. **One copy in Sent**, made by Microsoft.
7. **What we make stays ours, for the most part.** Microsoft writes the mail anew from its parts. Our marks (`X-Deft-Mail-…`), In-Reply-To and References stay. The Message-ID can become another one, so nothing rests on it.
8. **Changes** come for each folder, with a point in its history, and a mail [keeps its name](https://learn.microsoft.com/en-us/graph/outlook-immutable-id) when it moves. IMAP gives it a new one with each move.
9. **How quick.** [Four questions at a time and 10,000 in ten minutes](https://learn.microsoft.com/en-us/graph/throttling-limits) for one mailbox. A mail comes whole with one question, so 5,000 take about ten minutes, the newest first.
10. **What it costs us.** A folder that nobody has touched is asked about all the same, and a word from Microsoft about new mail would need an address on the internet. So each mailbox is asked every 25 seconds.

**Changes.** All folders are listed first, each with its point (`providers/graph/walk.ts`). Then, in every look, the inbox, Sent and the folders whose numbers have changed are asked what is new, and the others in turn, twenty in one look. "Removed from this folder" can mean moved, deleted or hidden. So it is never believed: the mail is asked for by its name, and the answer says where it lies now. When a point has run out, or a folder has gone with all its mail, everything is compared once. What a look has found counts as told only when the next look begins at the point after it.

**Sending.** The mail is put into Drafts with our mark, its files follow, then it gets a second mark that says "told to go from here on", and then it is sent. After a stop in the middle a draft without the second mark was never told to go, and is taken away. One with it stays until somebody knows. Before any is taken away it is looked at once more, and its version goes along with the question: what somebody has sent from there by hand is theirs, and does not go once more. It is taken out of Drafts first and looked for in Sent after that, so nobody can send it in between. One that somebody has changed there goes into the bin with their words, and not for good. Whatever comes back with 5xx, or not at all, after the last question is `unsure`.

**The sign-in.** One app of the person who runs the server, for personal and company accounts (`common`), with PKCE. On one's own computer it needs no secret ([public client](https://learn.microsoft.com/en-us/entra/identity-platform/msal-client-applications)). Each renewal brings a new refresh token, which is written down before the new access is used. When the secret of the app has run out, the mailbox is in trouble and not signed out: nobody has to sign in again after the new secret is there.

## Sending

Before that the person hears what is worth a question: a mail that is larger than the server takes, with both sizes, and a mail to more than 50 people, with their number.

One press of Send makes one row, frozen: the bytes, the people, the time. A second press with the same key gets the same row.

1. The row waits for the time to undo, or for its hour. Taking it back closes the row, and the draft is there again.
2. When its time has come, Deft is asked once more. Then `sending` is written to the disk, and only then the first byte leaves. Taking back and sending ask the same row, so only one of them can win.
3. There is one try. What the mail server says about each person is written down. If certainly nothing left, it is tried again for a day or goes back to a draft, with the reason. When the server asks to wait, the whole mailbox waits that long.
4. If the answer is lost, or the server stops in between, nobody knows. The mail is `unsure`, is never sent again by itself, and the person says what is true.

A mail that waits has no copy in the Drafts of the provider, because somebody could send it there too. The copy stays only for the seconds in which a send can be taken back. When it has gone by itself, it is looked for in Sent before the mail goes. When it lies there, or nobody can tell, the mail is held and the person says what is true.

The copy in Sent comes after that. A copy that is missing never means that the mail did not go. So the thread leaves “Needs you” in the moment in which the mail has gone, and what we asked in it says whether it stands under those we wait for. When the mail did not go, or nobody knows, it stays where it is. When a copy of the provider names no Bcc people, the one who sent the mail still sees them, from the row.

**Send and archive.** The wish stands in the row of the mail (`outgoing.archive`), as the version of the thread that the person saw when they pressed Send. While the mail is on its way the pages see the thread as archived, and at the provider nothing has changed. Only the step that writes down that the mail has gone archives, and only mail up to that version: an answer that came in meanwhile stays in the inbox. A mail that is taken back, stopped or refused, or of which nobody knows, archives nothing, and the thread stands in the inbox again without anybody doing something. When the server stops between the mail and the archiving, it is done at the next start. A mail for a later hour takes the thread along when it goes. Whoever moves the thread by hand meanwhile has the last word. A backup brings no such wish back.

An address with other than plain letters before the @ goes only to a server that knows them (SMTPUTF8). Otherwise it is refused before anything leaves.

## Events

Each event has a number and is written down for two days. A page that was away says its last number and gets the rest, or `start-again`. Access is checked when an event is sent. The server keeps no queue for a slow page.

## New mail while no page is open

Somebody switches it on for one device, in the settings there. The browser then gives an address of its maker's push service and a key, and the server keeps both, sealed. It has a pair of keys of its own, made when the first device needs it and sealed in the workspace file, with which it signs what it sends. What it sends is closed for that one browser, so the push service sees who gets something and when, and nothing of what it says.

Mail that comes is written down for each device in the step that stores it, by a name that is the same for every copy of that mail. So one mail makes one notice, whatever comes in twice. Two seconds after the last one, and at the latest after fifteen, everything that waits goes out as one notice, if it still lies unread in the inbox and is of the kind the person chose. In quiet hours it waits for their end.

A thread that comes back by itself is told in the same way, when its snooze is over or when nobody has answered. It is written down in the step that brings it back, under the hour for which that was chosen: so each time makes one notice, also when the server was off or the mailbox is filled anew. It goes out if the thread is still back by then, also if it was read long ago, and to a device that hears only of what needs the person, because they asked for it. A snooze says from whom and what about, a reminder “Nobody has answered yet” and what about. A thread that wakes because somebody answered is told by that answer alone.

Before anything leaves Deft is asked whether the person is still let in, as for any work. Then the address is looked up again: only https, only a name, and every address behind it a public one. When the line is there, and before the first byte leaves, the server looks once more whether the sign-in is good and the person may read these mailboxes. That a notice goes is on the disk before it leaves. After a lost answer it is not sent again, and after a clear "later" it is, together with what came since.

| | What becomes of the address |
| --- | --- |
| Sign-out, a session that ended, somebody who was taken out, the last mailbox gone | Thrown away at once. |
| The push service says that it is gone, or it leads into a private network | Thrown away. |
| Three clear noes in a row | Thrown away. |

A notice goes when its mail was read or moved, anywhere, or when the person may not read its mailbox any more, and that of a thread that came back when somebody has it open or is done with it. An open page takes its own away. Where none is open the server sends a word for it, to browsers that let a push do that, and only a few a day, because they show a line of their own when it happens too often. Safari and Firefox do not let it: there a notice stays until the page is opened.

The push service holds a notice for four hours for a device that is off.

## The page without a line

A worker beside the page (`web/worker.ts`) keeps the files of the page, and nothing else: no answer of the server, no mail, no file of a mail. What can be read without a line is the copy that the page itself keeps.

The page is always asked of the server first, so after an update the next load has the new one. Only when nobody answers for three seconds, or a proxy says that the server is away, it comes from the store. Its files have the mark of their content in their names and come from the store right away. Each version of the page has a store and a worker of its own, which counts only when all of its files are there. The version before stays beside it, for a page that is still open.

An open page looks for a newer version when it is put away, and once an hour. It loads itself anew while nobody looks, nothing is open that somebody would miss and everything written is with the server, and never twice for the same version.

In a frame of Deft no worker is made, and the page comes from the server as ever.

## Inside of Deft

Deft can show the page in a frame ([FRAME.md](../web/FRAME.md)). Only the one Deft of this server may (`frame-ancestors`), and its address stands in the page from the start of the server on, so the two pages can speak before anybody has signed in. A browser says how it came to load the page (`Sec-Fetch-Dest`, `Sec-Fetch-Site`). When it is a frame on another site, the page says so to Deft, because a sign-in would not hold there. So the page is not the same for everybody: it names both headers in `Vary`, and no browser keeps it.

Nobody signs in through the frame. The page of Deft, where one agrees, opens in a tab of its own, and the frame waits until the sign-in lies in the store of the browser that both share. Deft says who is looking, and that opens nothing: it only decides whether the sign-in that is there may be used. Two people can use one browser, so a window that Deft opens has in its address whom it is for (`/for#…`, behind the `#`, where no server sees it), and it shows, asks and ends nothing of anybody else.

## Backup and restore

Every five minutes a whole, encrypted copy of the workspace file goes to `DEFT_EMAIL_BACKUPS`: all of the last two hours, one an hour for two days, one a day for a month. The files it names go into the folder `files` there, each once, and stay as long as a copy names them. A restore brings them back and names those that are missing. `GET /api/server` tells owners and admins when it fails or lies on the same disk. The master key is not in it. **Keep a copy of the key in another place: without it a backup cannot be opened.**

To restore, stop the server, run `npm run restore -- <file>` with the same settings, and start it again. Without a file it takes the newest one in `DEFT_EMAIL_BACKUPS`. A copy says inside that it is one, and no server starts on a copy that was only put in the place of the file. When a restore is stopped in the middle, the server does not start either: run it again. The folder for backups may hold other files. Only our own unfinished copies are cleared away there.

A backup is a picture of an earlier moment, and nobody knows what went out since. So after a restore:

- every mail that was waiting is on hold and can never be let go. The person says that it went, or takes it back as a draft;
- every unsent draft warns that it may have gone;
- all sessions and agent keys have ended, and Deft is asked before anything is done for anyone. The devices that were told of new mail belong to a sign-in, so their addresses are thrown away at the start, and each is switched on again when its person is back;
- snoozes and reminders go on. What was over before the restore comes back into the list, and no device is told of it once more;
- saved replies are as they were then;
- the thirty days of somebody who was refused begin again;
- the server has a new number. What an old page still had waiting is refused;
- the mail is fetched again.
