# Drafts, and everything that goes out

One promise: nobody ever gets the same mail twice because of us, and we never say that a mail went, or did not go, when we do not know.

| File | What it does |
| --- | --- |
| `drafts.ts` | New, save, list, drop, files, and what an agent may do |
| `people.ts` | Who an answer goes to, and from which of our addresses |
| `outgoing.ts` | One press of Send is one operation: `send`, `hour`, `takeBack`, `settle`, `send-again` |
| `dispatch.ts` | The only way out, the copy in Sent, and what is thrown away when |
| `look.ts` | Looks in Sent for mail nobody is sure about |
| `answers.ts` | Answers to invitations, and leaving a list |
| `copies.ts` | The copy of a draft in the provider's own Drafts |
| `ours.ts` | Which mail in Sent is the one that this press sent |
| `../store/files.ts` | The bytes of files and of finished mail |

## Rules

- **A row before the first byte.** `sending` is on the disk before anything leaves. Whatever is found in `sending` at the start is `unsure`.
- **One row, one winner.** Taking back, letting go, sending and settling all ask the same row with `UPDATE … WHERE state IN …`. Whoever changes it has won. Do it like that for whatever you add.
- **Any doubt stays a doubt.** An `unsure` mail is never tried again. It becomes `accepted` only when it lies in Sent, and then only for people of whom we know that they were not refused (`unheard`). A copy that we put there on the word of the person carries `X-Deft-Mail-Said` and proves nothing. Nothing turns a doubt into "not sent".
- **`send-again` has a draft of its own** that names only the people with a clear no. So it can be taken back and corrected, and still never goes to the others. The database allows it once for each mail.
- **A draft that comes back has a new number** (`bringBack`). Send may have been pressed in two tabs: the second press was for the draft before, so it is told that the draft changed, and sends nothing by itself after a refusal or after the person took it back.
- **Files are part of a draft.** A save names the files that stay. A file that was added since the revision it names is no other version, and it stays too. The bytes are written whole before a row names them, and go when no row does.
- **A mail that waits has no copy at the provider.** Somebody could send it there too. It goes away as soon as the mail is `scheduled`, `queued` or `on-hold`, and is made anew when the draft comes back. `dispatch.ts` looks once more before a mail leaves (`clearToSend`). A copy that has gone by itself is looked for in Sent: when it lies there or nobody can tell, the mail is `on-hold` as `restored`, so nothing can let it go. When the copy can not be looked at for a day, the mail is a draft again that warns. Only a mail that was pressed less than a minute ago goes without that look. Not when the copy lies in another mailbox that is closed: then its draft comes back and warns, and goes when the person says that they are sure.
- **Only a copy whose words are here is taken away or written over.** When somebody was quicker, `saveDraft` fails as `gone` and makes nothing, so theirs is read, or looked for in Sent, before ours lies there. A place of a draft names one version of it (`readDraft` in `provider.ts`), and `draft_copies.ref` holds only one that we wrote or took in. That something was read says nothing. What somebody wrote in it comes in as a revision, or as a draft of its own when ours is over. That one keeps the copy, and its old name (`draft_copies.name`) until ours is written there. A mail that is taken back has its own copy again, by the same name, so whoever looks by name leaves out the places of the others (`except`).
- **What is known of a copy that is gone, and what that means for the mail, change in one step** (`isAway`). A draft that is open warns, and a mail that waits is held. That holds for every draft whose copy this was: when ours was over and somebody went on (`name`), while theirs stands beside ours and ours is not written over it yet (`theirs`), and when that happened several times for all of them (`owners`). When a mailbox is disconnected nobody can look at its copies any more, so what goes on in another one waits for the person (`leaveCopies`). Our own mail in Sent has the name of the draft too, so only one without a mark of an operation counts as sent from another program.
- **A copy is written down before it is made** (`wrote`). After a lost answer it is looked for by its Message-IDs and its mark, and one that is nowhere is looked for in Sent before a new one is made. When the provider surely took nothing (`nothingPut`), the note is taken back. That nobody can tell counts wherever a copy may have lain.
- **A draft that may have gone out has no copy at the provider.** It would lie there without its warning. Neither has a draft in a mailbox that a colleague connected: they would read it.

## What a page must know

- `many-people`: the mail goes to more than 50 people, and the answer says how many. The yes is a press with that number in `people`. When it is another number by then, it is asked again.
- `taken-back`: this press was taken back. `sent-again`: these people were offered already. `mail-too-big`: refused before anybody waits. `Mailbox.largest` says the limit before that, when it is known.
- `X-File-Name` holds the name as `encodeURIComponent` writes it.
- `takeBack` on an answer to an invitation or on a mail to a list gives `draft: null`: there is nothing to write on.
- `Outgoing.closed`: the person has settled it, and nothing is asked any more. `Outgoing.words` is the text of a mail that has no thread yet.
- `newDraft` with a key that is known gives that draft as it is now. When it has gone out since, the answer is `gone-out`. `versionOf` names the draft of which this one is another version; the first of them all is kept, so versions lie side by side.
- What an answer needs can be left out of `newDraft`: with `mode`, `mailbox` and `answers`, the server fills in the people, the address, the subject, and the files of a forwarded mail.
- A `queued` mail has no words in its events for the first two minutes. When words come, the person should see them.

An agent asks for a mail to be sent with `askToSend`. It sends nothing.

## The crash test

`test/crash.ts` starts the real server as a process of its own and kills it, at any moment and at the worst ones. People write, press twice, press in two tabs, take back and answer its questions. Lines break, people are refused, backups come back, a second server is started on the same data. The mail server outside (`test/world.ts`) writes down what it takes for each person, and every word of ours is held against that.

- `npm test` runs it for 25 seconds (`crash.test.ts`).
- `node server/send/test/crash.ts 10000` writes 10,000 mails, in worlds of 625, as many at once as there are CPUs. The second number is the seed. For a fault it prints everything that happened to that mail.
- To see that it still finds something, let `dispatch.ts` try an `unsure` mail again: it must complain within half a minute.
