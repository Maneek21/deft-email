# Email

Read and answer your own mail next to your work in Deft. Email runs on your own computer: your mail, drafts and passwords stay there, and only you can open them. It opens in your browser like any page.

## What you need

- A computer with Windows 10 or 11, a Mac, or Linux, with about 1 GB of free room.
- A Deft that you can open in your browser, and its address.
- A mailbox at Gmail, iCloud, Fastmail, Yahoo, Zoho, or any other provider that lets mail programs in. One at Outlook.com, Hotmail or Microsoft 365 works too, after [some work once at Microsoft](docs/microsoft.md).
- Node.js. Email runs on it. You install it once, in step 1.

## Start it for the first time

1. **Get Node.js.** Open [nodejs.org/en/download](https://nodejs.org/en/download), choose the version marked LTS and the installer for your computer, and press Next until it is done. *Nothing new opens. That is right.* If you have Node.js 22, 24 or 26 already, the newest of its kind is good.
2. **Get Email.** On the [page of Email](https://github.com/Maneek21/deft-email) press the green button **Code**, then **Download ZIP**. Unpack the file: on Windows right-click it and choose **Extract All**, on a Mac double-click it. *You see a folder whose name begins with `deft-email`.* Put it where it can stay, for example into Documents.
3. **Start it.** Open the folder, then the folder `mail` in it. On Windows there is often a second folder with the same name inside the first: open that one too, and `mail` is there.
   - Windows: double-click **Start Email**. If Windows warns about a file from the internet, press **More info**, then **Run anyway**.
   - Mac: open the program **Terminal**, type `sh` and a space, pull the file `start.sh` into that window, and press Enter.
   - Linux: the same as on a Mac, or `sh start.sh` in that folder.

   *A window with some words opens. The first time Email fetches its parts, which takes a few minutes.*
4. **Say where your Deft is.** *Your browser asks for the address.* Type the one you see at the top when Deft is open, for example `team.example`, and press Continue.
5. **Sign in.** *Your browser goes on to Email by itself.* Press **Sign in with Deft**, and allow it in Deft.
6. **Connect your mailbox.** *Email asks for your email address.* Type it, press Continue, and follow the steps it shows. They are also here, below. *Your newest mail is there in seconds, the older mail follows.*
7. **Keep your key.** *A page about your key opens.* Press **Save a copy of the key**. *The page says where the copy lies.* Move it to a USB stick or into your password manager, then press **Go to my mail**.

Next time only step 3 is left, and it takes seconds. If you start Email twice, the second time only opens its page.

## Your password for mail programs

Most providers do not want your normal password here, but one made just for Email, an app password.

**Gmail**

1. Open [your Google account](https://myaccount.google.com), then **Security & sign-in**. Under "How you sign in to Google" switch on **2-Step Verification** and follow it to the end. *It says that it is on.*
2. Open [App passwords](https://myaccount.google.com/apppasswords). Type a name, for example Deft Email, and press **Create**. *Google shows 16 letters, once.*
3. Paste them into Email and press **Connect**.

If you change your Google password later, make a new app password: the old one ends.

If Google says that app passwords are not there for your account, then 2-Step Verification is not on yet, or it uses only security keys, or your account has Advanced Protection, or it belongs to a company or school. For a company, ask the person who looks after its Google accounts for two things: that you may turn on 2-Step Verification and make app passwords, and that IMAP is on for Gmail. If they do not want that, Email cannot read this mailbox yet.

**The others**

- **iCloud:** at [account.apple.com](https://account.apple.com) open Sign-In and Security, then App-Specific Passwords, and make one.
- **Fastmail:** in Settings, Privacy & Security, choose Manage app passwords and access, then New app password.
- **Yahoo:** on the page Account Security, under External connections, press Create app password.
- **Zoho:** in Settings, Mail Accounts, tick IMAP Access. Then in your Zoho account, under Security, make an app password.
- **Outlook.com, Hotmail, Live and Microsoft 365:** no password works there. You sign in with Microsoft, and somebody makes an app for that at Microsoft first: [how to](docs/microsoft.md).
- **Another provider:** use the password of your mailbox. If Email does not know the provider, ask it for the names of its IMAP and SMTP servers and type them in.

## Every day

The window you started stays open while you use Email. It takes one letter at a time, followed by Enter:

| Type | What happens |
| --- | --- |
| `o` | The page opens again. When Email did not start, it is tried again. |
| `q` | Email stops. Closing the window does the same. A mail that is just leaving is finished first, everything else waits for the next start. |
| `s` | You choose whether Email starts with your computer. On a Mac and on Linux it has no window then. Start it as in step 3 when you want one. |
| `u` | Email fetches the new version and starts it. Your data is copied before. If the new version does not start, the one before goes on. If it ends again and again, the window asks what to do. |
| `d` | You go to another Deft. Email first says what happens to what you have here, and asks. |

New mail comes only while Email runs, and a mail you planned for later goes out only then. After your computer has slept, new mail is there within a minute.

In Email itself you may not find these at once:

- **A reminder.** The bell beside **Send** reminds you if nobody answers: the mail then comes back to the top of your inbox, and until then it stands under **Waiting**.
- **Saved replies.** A text you often write can be kept. Type `/` at the beginning of an empty line to call it, and change yours in the settings.
- **A mailbox you share.** In its settings you choose whose name others see on its mail.
- **This device.** There, also in the settings, you see how Email becomes an app with a window of its own. It can tell you about new mail, and about a mail that comes back, while its page is closed. It can also open the email addresses you press on other pages.

## Your key

What Email keeps on your computer is locked, and one small file opens it: your key. Without it nobody can open your data or a backup, and nobody can make a new one for you. Whoever has it and your data can read everything. So keep a copy, but not beside the backup. Type `k` to see where the key lies, and to get a copy of it.

## Backup

Email makes a backup every five minutes. Fetched mail is not in it, because it is still at your provider. Everything else is: drafts with their files, saved replies, notes, snoozes, reminders, links to Deft, mail that waits, and your mailboxes.

- **Put it on another disk.** Connect the disk, type `b`, then the place of the disk, for example `E:\`. *Email says where the backup lies now and when the newest was made.* Two computers can use the same disk.
- **Bring it back on a new computer.** Do steps 1 to 3 from above. When the browser asks for your Deft, go to the window instead and type `r`. Connect the disk, pull its folder into the window, press Enter, and say yes. Do the same with the copy of your key. *Email says that your mail is back, and its page opens.* Sign in again. Mail that was waiting is not sent by itself, because it may have gone out already: you decide.

What you had on a computer before you bring a backup back is kept there. The window says in which folder.

## Take it away again

Type `x` in the window. You choose: everything goes, or only the program, and your data, key and backups stay. *Email lists what goes and what stays, and removes nothing before you type yes.* At the end, put the folder you downloaded into the bin. In the settings of your Deft you can also end what Email may do there.

## When something does not work

The window stays open and says what is wrong and which letter helps. If your computer went off in the middle of something, start Email again: it finishes that, or puts everything back, and says which.

- **Nothing opens in the browser:** type `o`. The address stands in the window too. Copy it into your browser.
- **A page says that it was opened already:** its address works only once, so that nobody else on your computer can use it. Type `o`.
- **It says that a part could not be fetched:** connect to the internet and type `o`. Some company networks and virus scanners stand in between. Then ask whoever looks after your computer.
- **Windows does not let the file run and shows no "Run anyway":** right-click the ZIP file, choose Properties, tick **Unblock**, press OK, and unpack it again.
- **The path is too long:** put the folder into Documents.
- **Your mail provider does not take the password:** make a new app password, and copy it once more.
- **The window says that your key is missing, or that it does not open your mail:** pull your copy of it into the window and press Enter.
- **You have to sign in again, and the address is another one:** another program uses the one Email had. Email takes it again as soon as it can.
- **Anything else:** close the window and start again. If that does not help, [tell us](https://github.com/Maneek21/deft-email/issues) what the window said. It also names a file with more. Nothing you wrote stands in it, but look before you send it.

## What it does not do yet

- On your own computer Gmail works with an app password only, not with "Sign in with Google".
- It does not run on a phone, and no other device can open it.

---

# For whoever runs it on a server for a team

One server belongs to one workspace of one Deft. It needs Node.js 22.22.2 or newer.

```sh
npm ci && npm run build
node --env-file=/etc/deft-email.env dist/server/main.js
```

| Setting | |
| --- | --- |
| `DEFT_URL` | The address of your Deft. |
| `DEFT_EMAIL_URL` | The address people open, with https. |
| `DEFT_EMAIL_WORKSPACE` | The id of your workspace. Without it nobody gets in, and whoever tries is told the id. |
| `DEFT_EMAIL_DATA` | The folder for the data, on a disk of this machine. |
| `DEFT_EMAIL_KEY_FILE` | The file with the main key, outside that folder. It is made at the first start. Keep a copy elsewhere. |
| `DEFT_EMAIL_BACKUPS` | A folder on another disk. A copy goes there every five minutes. |
| `DEFT_EMAIL_PORT`, `DEFT_EMAIL_HOST` | Where it listens: `8790` and `127.0.0.1`. |
| `DEFT_EMAIL_GOOGLE_ID`, `DEFT_EMAIL_GOOGLE_SECRET` | Your app at Google, for "Sign in with Google". [How to make it](docs/google.md). |
| `DEFT_EMAIL_MICROSOFT_ID`, `DEFT_EMAIL_MICROSOFT_SECRET` | Your app at Microsoft, for Outlook.com and Microsoft 365. [How to make it](docs/microsoft.md). |
| `DEFT_EMAIL_PRIVATE_HOSTS` | Names of mail servers in your own network that may be used. |

**A proxy with TLS in front.** With Caddy this is all of it. Any other proxy must not hold back what the server sends (`/api/events` stays open), and must let files of 25 MB and more through.

```
email.team.example {
  reverse_proxy 127.0.0.1:8790
}
```

**On people's devices.** Everybody can install Email from their browser, also on a phone, and choose in the settings whether a device tells them about new mail, and about mail that comes back, while Email is closed. For that the server must be able to open https addresses on the internet: it sends each notice, closed for that one browser, to the push service of the browser's maker. Nobody needs an account for it.

**Backup.** Copy the main key once to a place away from the backups. To restore, stop the server, run `npm run restore -- <file>` with the same settings (`node --env-file=… dist/server/store/restore.js <file>`), and start it. Everybody signs in again, and mail that was waiting is on hold.

**Updating.** Stop the server, take the new version, run `npm ci && npm run build`, and start it. It brings the data to its new form by itself. An older version cannot read that form, so keep the last backup from before.

More: [how the server works](docs/design.md), [how its parts fit together](docs/contract.md), [the page](web/README.md).
