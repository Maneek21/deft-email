# Email

Read and answer your own mail next to your work in Deft. Email runs on your own computer: your mail, drafts and passwords stay there, and only you can open them. It opens in your browser like any page.

## What you need

- A computer with Windows 10 or 11, a Mac, or Linux, with about 1 GB of free room.
- A Deft that you can open in your browser, and its address.
- A mailbox at Gmail, iCloud, Fastmail, Yahoo, Zoho, or any other provider that lets mail programs in. One at Outlook.com, Hotmail or Microsoft 365 works too, after [some work once at Microsoft](docs/microsoft.md).
- Node.js. Email runs on it. You install it once, in step 1.

## Start it for the first time

1. **Get Node.js.** Open [nodejs.org/en/download](https://nodejs.org/en/download), choose the version marked LTS and the installer for your computer, and press Next until it is done. *Nothing new opens. That is right.* If you have Node.js 22, 24 or 26 already, the newest of its kind is good.
2. **Get Email.** [Download Email, version 0.2.0](https://github.com/Maneek21/deft-email/archive/refs/tags/mail-v0.2.0.zip). It is a first version, to try Email out. The green button **Code** on the page of Email gives you what is being worked on, so leave that one. Unpack the file: on Windows right-click it and choose **Extract All**, on a Mac double-click it. *You see a folder whose name begins with `deft-email`.* Put it where it can stay, for example into Documents.
3. **Start it.** Open the folder, then the folder `mail` in it. On Windows there is often a second folder with the same name inside the first: open that one too, and `mail` is there.
   - Windows: double-click **Start Email**. If Windows warns about a file from the internet, press **More info**, then **Run anyway**.
   - Mac: open the program **Terminal**, type `sh` and a space, pull the file `start.sh` into that window, and press Enter.
   - Linux: the same as on a Mac, or `sh start.sh` in that folder.

   *A window with some words opens. The first time Email fetches its parts, which takes a few minutes.*
4. **Say where your Deft is.** *Your browser asks for the address.* Type the one you see at the top when Deft is open, for example `team.example`, and press Continue.
5. **Sign in.** *Your browser goes on to Email by itself.* Press **Sign in with Deft**. *Deft shows what Email may do.* Go to the end of that page and press **Allow access**.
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
| `u` | Email looks for a newer version, fetches it and starts it. Your data is copied before. If the new version does not start, the one before goes on. If it ends again and again, the window asks what to do. [More](#a-newer-version-and-the-way-back) |
| `d` | You go to another Deft. Email first says what happens to what you have here, and asks. |

New mail comes only while Email runs, and a mail you planned for later goes out only then. After your computer has slept, new mail is there within a minute.

In Email itself you may not find these at once:

- **A reminder.** The bell beside **Send** reminds you if nobody answers: the mail then comes back to the top of your inbox, and until then it stands under **Waiting**.
- **Saved replies.** A text you often write can be kept. Type `/` at the beginning of an empty line to call it, and change yours in the settings.
- **A mailbox you share.** In its settings you choose whose name others see on its mail.
- **Mail that files itself.** After you have archived or labelled mail of the same sender three times, Email asks whether it should always do so. You can also begin yourself: **Always do this with such mail** in the menu of a thread, or **Rules** in the settings. You see what a rule does before you keep it, and a line in the thread says when one has moved a mail.
- **Out of office.** Under **Settings** you write once what people are told while you are away. Your provider sends it, also when Email is not running. With an app password the settings lead you to the page of your provider instead.
- **An assistant.** Claude Code, Codex or another program can read, sort and write drafts for you, with a key that you make under **Agents** in the settings. Only you send. [How it works](docs/agents.md).
- **Defty.** When your workspace has turned it on, **Ask Defty** stands above an open mail (key `D`). Defty, the assistant of your Deft, drafts a reply or tells you what was agreed. The panel says first what it reads and which AI provider gets the text. A draft never goes by itself: read it, then press **Send**. What you have typed for Defty and not asked yet stays with that mail, like a private note.
- **This device.** There, also in the settings, you see how Email becomes an app with a window of its own. It can tell you about new mail, and about a mail that comes back, while its page is closed. It can also open the email addresses you press on other pages.

## When you are signed out

You stay signed in for 30 days from the last use. When that runs out while you write, sign in again: your drafts and notes are there, and so is what you were typing in a form, not saved yet. Only a password is typed once more. Whoever signs out by hand leaves none of it in the browser, and is asked first.

## Your key

What Email keeps on your computer is locked, and one small file opens it: your key. Without it nobody can open your data or a backup, and nobody can make a new one for you. Whoever has it and your data can read everything. So keep a copy, but not beside the backup. Type `k` to see where the key lies, and to get a copy of it.

## Backup

Email makes a backup every five minutes. Fetched mail is not in it, because it is still at your provider. Everything else is: drafts with their files, saved replies, rules, notes, snoozes, reminders, links to Deft, mail that waits, and your mailboxes.

- **Put it on another disk.** Connect the disk, type `b`, then the place of the disk, for example `E:\`. *Email says where the backup lies now and when the newest was made.* Two computers can use the same disk.
- **Bring it back on a new computer.** Do steps 1 to 3 from above. When the browser asks for your Deft, go to the window instead and type `r`. Connect the disk, pull its folder into the window, press Enter, and say yes. Do the same with the copy of your key. *Email says that your mail is back, and its page opens.* Sign in again. Mail that was waiting is not sent by itself, because it may have gone out already: you decide.

What you had on a computer before you bring a backup back is kept there. The window says in which folder.

## A newer version, and the way back

Email never changes by itself. The window says which version you have when it opens the page.

1. **Write down which version you have.** The window has said it. You need the number only if you want to go back.
2. **Make a backup.** Type `b`. *Email says where it lies and when it was made.* Press Enter to leave it there.
3. **Get the newer version.** Type `u`. *At the end the window says "The new version is in use", and which one it is.* You stay signed in, and your drafts are where they were.

When there is no newer version, when GitHub does not answer, or when only a part came in, the window says so and Email stays as it is. An older version than yours is never taken.

**If the new one does not start,** Email goes back to the one before by itself. If it ends again and again, the window asks whether to go back.

**If it runs and you want the one before all the same:**

1. **Fetch the version you had, before anything else goes.** Take the address of the download in step 2 at the top, and write the number that you wrote down into it. Unpack it. The folder you began with can hold an older one still. *When that version is not there any more, stop here: nothing has changed, and Email goes on as it is.*
2. Type `x`, then `2`, then `yes`. *The program goes, and your data, key and backups stay. The window says where your data lies as it was right before the last update, and then where everything of yours is.* Copy these lines out of the window: you may need them in step 4. It names a folder for the bin too. Leave that one until Email runs again.
3. Start the version from step 1, as in step 3 at the top. *Mostly everything is there as you left it.*
4. A newer version may have changed the form of your data. An older one cannot read that. Then the window says *"Your mail was last opened by a newer version of Email"*, and nothing is lost. Type `r`. Put in the line from step 2 that has the name of your Deft in it (with `_` where a dot or a colon stands) and ends with `workspace.db`, press Enter, and say yes. Then sign in again. *Your mail is as it was right before that update.* What you wrote since then is not in Email any more, but kept aside. Mail that was waiting is on hold, and you decide. When the window named no such line in step 2, type `u` instead of `r`: the newer version reads your data, and everything is as you left it.

`u` would bring the newer version again. So wait with it until there is one after that. If Email was to start with your computer, type `s` once more: step 2 has ended that.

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
- **A task cannot be made:** it needs a project, and a new Deft has none. The card says where to make one.
- **Anything else:** close the window and start again. If that does not help, [tell us](https://github.com/Maneek21/deft-email/issues) what the window said. It also names a file with more. Nothing you wrote stands in it, but look before you send it.

## What it does not do yet

- On your own computer Gmail works with an app password only, not with "Sign in with Google".
- It does not run on a phone, and no other device can open it.

---

# For whoever runs it for a team

Email stands beside your Deft on a server, and everybody of your workspace opens it in the browser, also on a phone. One Email belongs to one workspace of one Deft.

You need the server of your Deft or another one, with Docker, 1 GB of free memory, 2 GB of free room and about 400 MB more for each 50,000 mails, and a name for Email, for example `email.team.example`. In all that follows, write your own names in place of `team.example` and `email.team.example`. When Docker says `permission denied`, put `sudo` before the command.

## Start it for the first time

1. **Give Email its name.** Where you manage your names, add one for Email that leads to this server, just as the one of your Deft does. *After some minutes `ping email.team.example` shows the number of your server.*
2. **Get Email.** On the server type:

   ```sh
   git clone -c advice.detachedHead=false --branch mail-v0.2.0 https://github.com/Maneek21/deft-email
   cd deft-email/mail
   ```

   *There is a folder `deft-email` now with exactly this version, and you are in `mail` in it. All commands below are for this folder.*
3. **Say where your Deft is, and where Email will be.** This writes both into a file `.env`:

   ```sh
   echo DEFT_URL=https://team.example >> .env
   echo DEFT_EMAIL_URL=https://email.team.example >> .env
   ```

   *`cat .env` shows your two addresses.*
4. **Let people come in.** Something on your server already brings people to your Deft: a proxy such as Caddy or nginx. Look which of these it is.
   - *Caddy, or another proxy on the server itself:* give it the second name too. With Caddy, add this to its file and type `sudo systemctl reload caddy`. Any other proxy must get a certificate for the name, not hold back what the server sends (`/api/events` stays open), and let files of 25 MB and more through.

     ```
     email.team.example {
       reverse_proxy 127.0.0.1:8790
     }
     ```

   - *nginx:* keep buffering off for `/api/events` and allow attachments up to 35 MB:

     ```nginx
     server {
       listen 443 ssl http2;
       server_name email.team.example;
       client_max_body_size 35m;

       location /api/events {
         proxy_pass http://127.0.0.1:8790;
         proxy_http_version 1.1;
         proxy_set_header Connection "";
         proxy_set_header Host $host;
         proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
         proxy_set_header X-Forwarded-Proto $scheme;
         proxy_buffering off;
         proxy_read_timeout 3600s;
       }

       location / {
         proxy_pass http://127.0.0.1:8790;
         proxy_http_version 1.1;
         proxy_set_header Host $host;
         proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
         proxy_set_header X-Forwarded-Proto $scheme;
       }
     }
     ```

   - *Traefik (Docker labels):* add `compose.same-machine.yml` or attach your proxy network and route `Host(\`email.team.example\`)` to container port `8790` (Traefik streams SSE without buffering by default; ensure TLS is enabled on the entrypoint).

   - *Caddy in a container beside Deft:* add the same to its file, but with `reverse_proxy email:8790`, and start that container again: `docker restart` and its name, as `docker ps` shows it. Then type here `echo COMPOSE_FILE=compose.yml:compose.same-machine.yml >> .env`
   - *No proxy on this server:* type `echo COMPOSE_PROFILES=caddy >> .env`. Email brings its own. The ports 80 and 443 must be open and free.
5. **Start it.** The first time this takes a few minutes. To pull a published prebuilt image instead of building from source (requires Docker Compose v2.24.0 or newer), add `COMPOSE_FILE=compose.yml:compose.release.yml` to `.env` first (combine with `:compose.same-machine.yml` when needed).

   ```sh
   docker compose up -d --wait
   ```

   *At the end it says `Healthy`.*
6. **Open it for your workspace.** Type:

   ```sh
   docker compose logs email
   ```

   *One line says that this Email does not belong to a workspace yet, and ends with a long address.* When there are several, the last one counts. Copy that address into your browser within an hour, press **Sign in with Deft**, go to the end of the page that Deft shows, and press **Allow access**. You must be an owner or admin of your workspace. *Email asks for your email address.*
7. **Tell the others.** From now on everybody of your workspace can open `https://email.team.example` and sign in. How each connects a mailbox stands [above](#your-password-for-mail-programs).
8. **Keep the key.** What Email keeps is locked, and one key opens it. Without it nobody can open your data or a backup. This shows it:

   ```sh
   docker compose exec email cat /key/master.key
   ```

   *You see one line of letters and signs.* Copy it into your password manager.

You can also show Email inside of your Deft, beside its own menu: see [below](#email-inside-deft).

**Ask Defty** is off until an owner or admin of your Deft turns it on there: open **Settings**, **AI configuration**, **Web search**, and below it switch on **Defty can write for connected apps**. It uses the AI provider of your workspace, and its key. When you come back to Email, the button stands above every open mail.

**When something is not right:** the log says what to do (`docker compose logs email`). When you have changed `.env`, type `docker compose up -d --wait` again.

- **The address with the code has run out:** `docker compose restart email`, and look into the log again.
- **It says that Deft does not answer, but you can open it in your browser:** some servers cannot reach themselves by their own name. When Deft runs in Docker on the same server, add `COMPOSE_FILE=compose.yml:compose.same-machine.yml` to `.env`. Email then asks it inside of Docker.
- **It says that it cannot find the network `deft_default`:** `docker network ls` shows how the network of your Deft is called. Add `DEFT_NETWORK=` and that name to `.env`.
- **Mail servers in your own network:** Email only goes to public ones. Name yours in `.env`: `DEFT_EMAIL_PRIVATE_HOSTS=mail.team.example`.
- **"Sign in with Google" in place of app passwords:** [make an app at Google](docs/google.md) and add `DEFT_EMAIL_GOOGLE_ID=` and `DEFT_EMAIL_GOOGLE_SECRET=`.
- **Block MCP agents from Gmail OAuth mailboxes:** add `DEFT_EMAIL_GMAIL_API_AGENTS=off` to `.env` (keeps app-password IMAP and Microsoft mailboxes open to agents; see [agents](docs/agents.md)).
- **Mailboxes at Outlook.com, Hotmail or Microsoft 365:** [make an app at Microsoft](docs/microsoft.md) and add `DEFT_EMAIL_MICROSOFT_ID=` and `DEFT_EMAIL_MICROSOFT_SECRET=`.

## Email inside Deft

Email can stand inside of Deft, with Deft's menu beside it. Your Deft has a part for this: **Settings**, then **Apps**, then **Runs on your own server**. It came with Deft 0.3.0-preview.174. When you do not see it there, your Deft is older. Then everything goes on as above, and Email has its own window.

1. **Press "Set up" beside Email.** An owner or admin can do it. *Deft asks where Email will be, and proposes a name beside its own, like `email.team.example`.*
2. **Give Email that name,** as in step 1 above. It leads to your server.
3. **Type on your server what the window shows,** but take the first line from here. With it you get exactly this version, and not what is being worked on. They are the steps from above, with your addresses filled in:

   ```sh
   git clone -c advice.detachedHead=false --branch mail-v0.2.0 https://github.com/Maneek21/deft-email
   cd deft-email/mail
   echo DEFT_URL=https://team.example >> .env
   echo DEFT_EMAIL_URL=https://email.team.example >> .env
   echo DEFT_EMAIL_WORKSPACE=the-id-of-your-workspace >> .env
   docker compose up -d --wait
   ```

   Before the last line let people come in, as in step 4 above: your proxy passes the new name on to Email, and has a certificate for it. Inside of Deft Email works with `https://` only. The lines only add to `.env`: what stands there already stays, and of two lines for one setting the last one counts.

   With the third setting Email belongs to your workspace from its first start, so you need no address out of the log. When the API of your Deft has an address of its own, there is a line with `DEFT_API_URL` too.
4. **Press "Check",** then **"Add it for everybody".** *Everybody of your workspace but guests has Email in the menu of Deft.*
5. **Keep the key,** as in step 8 above.

The first time each person presses **Sign in**. A new tab opens, Deft shows what Email may do, and after **Allow access** that tab can be closed: the mail stands inside of Deft. This holds for thirty days from the last use. Email is told which member is looking. It gets nothing else from Deft unless that member allows it.

**The name must lie beside that of your Deft.** `team.example` and `email.team.example` are one site to a browser. `team.example` and `mails.example` are two, and then a browser keeps a sign-in out of the frame. So are two names at a free name service: `my-team.duckdns.org` and `my-email.duckdns.org` belong to two people as far as a browser knows. The same goes for a Deft and an Email on your own computer. Then Email opens in its own window out of the menu of Deft, and everything else is the same.

- **"Nothing answers":** look whether `https://email.team.example` opens in a tab of its own. When it does not, the name, the proxy or Email itself is not there yet. When it does, compare `DEFT_URL` in `.env` with the address of your Deft: only that one may show Email.
- **"This browser keeps Email apart inside of Deft":** the browser, or the app in which you opened Deft, does not let the frame see the sign-in. Use Email in its own window there.
- **Email gets another name:** press **Change address** on its card in Deft, and type on your server what the window shows. Everybody signs in to Email once more at the new name.
- **Notices about new mail, and Email as an app,** are set in Email's own window. The way there stands above the frame.
- **Signing out of Deft** signs you out of Email in this browser too, while Email is open in Deft. You can also sign out of Email alone, in its settings.

## Update

Each version has a name, and this guide names the newest one. So read it [here](https://github.com/Maneek21/deft-email/blob/main/mail/README.md#update), and not in the folder on your server. Stay away from `git pull`: it brings what is being worked on.

1. **See which version you have,** and write it down for the way back:

   ```sh
   git describe --tags
   ```

   *It says `mail-v` and a number.* When it says anything else, you have a copy from before there were versions. Then write down what `git rev-parse HEAD` says, and go on with step 2: every version is newer than such a copy. After an update that did not get to its end it names the new version already: the one that runs stands in the settings, under **Backup and server**. A copy from before there were versions shows the number of the first version there. So when it was the update from such a copy that did not get to its end, go on with step 2.

   **When it says `mail-v`, go on only when the number in step 3 is higher than yours.** Now and then a version is taken back, and then this guide names the one before for a while. Stay on yours until there is a higher one: an older one may not be able to read your data.
2. **Keep a backup from before.** This makes a new one, and puts it with its files into a folder of its own, where it is not tidied away. It can take some minutes. If you need `sudo` for Docker, put it before each `docker` here, also before the one in the brackets:

   ```sh
   NOW=email-$(date -u +%Y-%m-%dT%H-%M-%S) OLD=$(docker compose exec -T email ls /backups) &&
   docker compose restart email &&
   docker compose exec -e NOW="$NOW" -e OLD="$OLD" email sh -c 'cd /backups && for i in $(seq 150); do new=$(ls | grep -E "^email-[0-9]{4}(-[0-9]{2}){2}T([0-9]{2}-){3}[0-9]{3}Z[.]backup$" | grep -vxF "$OLD" | tail -1); [ "$new" \> "$NOW" ] && break; sleep 2; done; [ "$new" \> "$NOW" ] && to=before-$(date -u +%Y-%m-%d-%H%M%S) && mkdir $to && cp $new $to && (test ! -d files || cp -r files $to) && ls -d $PWD/$to/*.backup || echo "No new backup was put aside. Do not update yet."'
   ```

   *It says where the backup lies: `/backups/before-` and so on.* Write that down too. When it says that none was put aside, look at `docker compose logs email` and at whether the disk is full, and do this step again. What somebody writes from now on is not in it, so go on with step 3 at once.
3. **Take the new version:**

   ```sh
   git fetch origin tag mail-v0.2.0 &&
   git checkout mail-v0.2.0 &&
   docker compose up -d --build --force-recreate --wait
   ```

   *It says `Healthy` again, and everybody goes on where they were.* Leave out no word: without `--force-recreate` Docker Compose 2.37 and 2.38 can build the new version, say `Healthy`, and let the old one run on. Email brings its data to the new form by itself. When it stops with words of `git`, nothing was changed yet: put that right first. When it stops while it builds, the version from before goes on running: put right what it says, and go on from step 2. Files of Email that you have changed yourself stay as they are, and `git` names them with an `M`: then this version runs with your changes. In the settings, under **Backup and server**, an owner or admin sees which version runs.

**Go back.** Write the version you had in place of `mail-v0.0.0`:

```sh
git checkout mail-v0.0.0 &&
docker compose up -d --build --force-recreate --wait
```

*When it says `Healthy`, you are done, and nothing is lost.* A newer version may have changed the form of the data, and an older one cannot read that. Then it does not start, changes nothing, and `docker compose logs email` says `was written by a newer version of this server`. In that case bring the backup from step 2 back, with the name that you wrote down:

```sh
docker compose stop &&
docker compose run --rm email node dist/server/store/restore.js /backups/before-2026-01-31-100000/email-2026-01-31T10-00-00-000Z.backup &&
docker compose up -d --wait
```

What was written after that backup is not in Email any more then. The file with it is kept beside the data, and the second command says under which name. Everything else is as after [any other backup](#backup-1).

## Backup

Email makes a backup every five minutes. Fetched mail is not in it, because it is still at the provider. At first the backups lie on the same disk as the data. Put them on another one: make a folder there that Email may write to, name it in `.env`, and start Email again.

```sh
sudo install -d -m 700 -o 10001 -g 10001 /mnt/disk/email
echo DEFT_EMAIL_BACKUPS=/mnt/disk/email >> .env
docker compose up -d --wait
```

*`sudo ls /mnt/disk/email` shows a file whose name begins with `email-`.*

**Bring it back.** The second command takes the newest backup, and Email starts only when that has worked.

```sh
docker compose stop &&
docker compose run --rm email node dist/server/store/restore.js &&
docker compose up -d --wait
```

*It says `Restored from` and the name of the backup.* When it says anything else, put that right and run the second command once more before you start Email: on a new server it would begin without your data. Only when it says that nothing was changed you can also start Email as it was. After a restore everybody signs in again, and their mail is fetched anew. Mail that was waiting is not sent by itself, because it may have gone out already: each person decides. For another backup than the newest, write its name behind `restore.js`, for example `/backups/email-2026-01-31T10-00-00-000Z.backup`.

**On a new server** do steps 1 to 4 from above first, connect the disk, and name its folder in `.env`. Then give Email the key that you copied, before you bring the backup back as above. The first command takes a few minutes. After the second one paste the key, press Enter, and then Ctrl and D together:

```sh
docker compose build &&
docker compose run --rm -T email sh -c 'umask 077; cat > /key/new && test -s /key/new && mv /key/new /key/master.key'
```

## Take it away again

`docker compose down` stops Email and keeps everything. This removes Email with its data, its key and the backups that are not on another disk, and nobody can bring them back:

```sh
docker compose down -v --rmi all
docker volume rm -f deft-email_backups
```

Then take the name out of your proxy and delete the folder `deft-email`. In the settings of Deft each person can also end what Email may do there, under Personal AI connections. Your mail is still at its provider.

## Without Docker

You need Node.js 22.22.2 or newer. In `mail`:

```sh
npm ci && npm run build
node --env-file=/etc/deft-email.env dist/server/main.js
```

That file has `DEFT_URL` and `DEFT_EMAIL_URL` as above, and:

| Setting | |
| --- | --- |
| `DEFT_EMAIL_DATA` | The folder for the data, on a disk of this machine. |
| `DEFT_EMAIL_KEY_FILE` | The file with the main key, outside that folder. It is made at the first start. Keep a copy elsewhere. |
| `DEFT_EMAIL_BACKUPS` | A folder on another disk, which is there already. |
| `DEFT_EMAIL_PORT`, `DEFT_EMAIL_HOST` | Where it listens: `8790` and `127.0.0.1`. |
| `DEFT_EMAIL_WORKSPACE` | The id of your workspace, in place of the address in the log. The window in [Deft](#email-inside-deft) shows it. |

The proxy, the address in the log and the other settings are the same. Let your system start it and keep it running. To update, start it anew, wait until a new file whose name ends in `.backup` lies in the folder with the backups, and write that name down. Make a copy of that folder, stop Email, take the new version with `git fetch` and `git checkout` as [above](#update), run the first line again, and start it. The way back is the same. To bring back a backup, stop it, put the key into its place, run `node --env-file=/etc/deft-email.env dist/server/store/restore.js`, and start it. It takes the newest one. After an update name the one from before behind it: the whole path of the file in the copy that you made.

**On people's devices.** Everybody can install Email from their browser, also on a phone, and choose in the settings whether a device tells them about new mail, and about mail that comes back, while Email is closed. For that the server must be able to open https addresses on the internet: it sends each notice, closed for that one browser, to the push service of the browser's maker. Nobody needs an account for it.

More: [how a new version is made](docs/new-version.md), [how the server works](docs/design.md), [how its parts fit together](docs/contract.md), [the page](web/README.md).
