# Gmail: signing in with Google

There are two ways to bring a Gmail mailbox into Email. Both show the same mail. When a mailbox has to sign in again, you can choose the other way there, and nothing is lost.

| | App password | Sign in with Google |
| --- | --- | --- |
| Work before the first person can use it | None | About half an hour, once, by the person who runs the server |
| What each person does | Makes a password at Google and pastes it | Presses a button and agrees on Google's page |
| Good for | One person, or a few | A team, and companies that do not allow app passwords |
| A large mailbox | Comes in quickly | Comes in slowly: Google lets an app fetch about 100 whole mails a minute for each person. The newest are there at once, 5,000 take about an hour. You can work meanwhile |

An app password needs 2-Step Verification. A work account, Advanced Protection or a security key as the only second step can make it impossible ([Google](https://support.google.com/mail/answer/185833)). Then sign in with Google.

## Making the app at Google

Google wants to know which program asks for mail. So your server needs an "app" of its own there: a name, an id and a secret. You make it once. Open [console.cloud.google.com](https://console.cloud.google.com) and sign in with the account that should own it.

1. **Project.** Press the name of the project at the top, then "New project". Call it Deft Email.
2. **Gmail API.** Open "APIs & Services", then "Library". Look for "Gmail API" and press "Enable".
3. **Who may use it.** Open "Google Auth Platform". Give the app a name and your mail address. Under "Audience" choose one:
   - **Internal**: only for people of your own Google Workspace. The best choice when all of you are in one.
   - **External**: for everybody else.
   - **Personal**: only for the one Google account that makes the project. It can never be changed to another kind later ([Google](https://support.google.com/cloud/answer/15549945)).
4. **What it may do.** Under "Data access" press "Add or remove scopes" and add these three:
   `openid`, `…/auth/userinfo.email` and `https://www.googleapis.com/auth/gmail.modify`.
   The last one means: read, write, send and sort mail. It does not allow deleting mail for good.
   People who want to set their automatic reply in Email need one more: `https://www.googleapis.com/auth/gmail.settings.basic`. Google asks each of them for it only when they first do. Without it the rest works.
5. **The way back.** Under "Clients" press "Create client" and choose "Web application". Under "Authorized redirect URIs" add the address where people open Email, with `/signed-in` at the end:
   `https://mail.studio.example/signed-in`
   It must be the same to the letter as `DEFT_EMAIL_URL`, and begin with `https://`. Only an address of this computer itself, for trying it, may do without: `http://127.0.0.1:8790/signed-in`, or `localhost`, or another port ([Google](https://developers.google.com/identity/protocols/oauth2/web-server)).
   It needs a real name: Google does not send people back to a bare IP address, other than this computer itself, or to a name whose ending is not a public one, such as `mail.local` or `mail.lan` ([Google](https://support.google.com/cloud/answer/15549257)). A server inside your own network can have a public name too.
6. **Id and secret.** Google shows the secret only this once ([Google](https://support.google.com/cloud/answer/15549257)). Put both into the settings of your server and start it again:
   ```
   DEFT_EMAIL_GOOGLE_ID=…
   DEFT_EMAIL_GOOGLE_SECRET=…
   ```

From now on Email offers "Continue with Google" for Gmail addresses. The app password stays there as the other way.

When you change a mailbox from an app password to Google or back, everything that is here stays: threads, labels, snoozes, notes and drafts. You sign in to the same mailbox. Google's own number of the account says whether it is the same one, also when its address has changed. When Google has said that number once and does not say it with a new sign-in, Email does not take the new one, and the mailbox goes on as it was.

## "Google hasn't verified this app"

People see this page when the app is External and Google has not looked at it. It is your own app, on your own server. Press **Advanced**, then **Go to Deft Email (unsafe)** ([Google](https://support.google.com/cloud/answer/7454865)). On the next page leave every box ticked. Without all of them Email says no and keeps nothing.

Tell your people before that they will see this page, and that they should press this only when they came from your Email.

## How long a sign-in lasts

- **External, "In testing"**: seven days. Then everybody has to sign in again, every week. Only people you put on the list of testers get in, at most 100 ([Google](https://support.google.com/cloud/answer/15549945)).
- **External, "In production"**: until somebody ends it. Press "Publish app" under "Audience" for this. Google does not have to check the app while fewer than 100 people use it and you know all of them. The page above stays, and so does the limit of 100 people. It counts everybody who ever signed in, and it cannot be set back ([Google](https://support.google.com/cloud/answer/13464323)). After "Publish app" everybody may have to sign in once more.
- **Internal** and **Personal**: until somebody ends it. Nobody sees the page above.

A sign-in also ends when the person changes their Google password, takes the access away in their Google account, or when it was not used for six months ([Google](https://developers.google.com/identity/protocols/oauth2)). A company can ask its people to sign in again after some hours or days. Email then says so, and nothing is lost: mail that came meanwhile is fetched after the next sign-in.

When you remove a mailbox from Email, or change it to an app password, Email asks Google to end the permission, once. It does not when another mailbox here is the same account, because that one needs it. When Google can not be reached or says no, the permission stays, and the log of your server says so. You can always end it yourself in your Google account, where it lists the apps that have access.

## What a company's admin has to allow

If your company limits which apps may read mail, the admin has to trust this one. In the Google Admin console: "Security", "Access and data control", "API controls", "Manage app access", "Configure new app". Look for the client id from step 6 and choose "Trusted" ([Google](https://support.google.com/a/answer/7281227)). An Internal app can need this too.

## What Google limits

- **People in one mail**: at most 500 with "Sign in with Google", and 100 with an app password ([Gmail Community](https://support.google.com/mail/community-guide/479162850/gmail-sending-limits-bounce-codes-emails-going-to-spam-the-full-guide-personal-workspace)).
- **Mail in a day**: up to 500 from a personal account and up to 2,000 from a paid company account, counted over 24 hours and over all programs together ([Google](https://developers.google.com/workspace/gmail/imap/imap-smtp)).
- **A yes is not the last word.** Google takes a mail first and can still find afterwards that it does not deliver it, for instance because the limit of the day is reached, or because nobody has this address. Then a mail comes back that says so. Email shows such a mail as sent, because Google took it. Look at what comes in.
- **Speed**: when Google asks for a pause, Email waits as long as it says, and the page tells you until when.

When Google has trouble with single mails, the others go on. A mail that can not be had now is asked for again, with pauses that grow to a day, for as long as Google has it. Opening it says that Google has trouble, and not that the mail is gone. A search that finds such a mail says that there may be more. Look again later.

## What it costs

Nothing for your own server. Google lets every project use the Gmail API without charge and without a payment card. Above its limits it slows an app down ([Google](https://developers.google.com/workspace/guides/quota-pricing)). Email counts what it uses and tries to stay below these limits. When Google asks for a pause all the same, it waits.

Only somebody who offers one app to the public has to be checked by Google. For an app that reads mail this includes a security check every twelve months by an outside company, which wants to be paid ([Google](https://support.google.com/cloud/answer/13463817)). You do not need it for your own server and your own people.

## When something does not work

| What you see | What to do |
| --- | --- |
| `redirect_uri_mismatch` on Google's page | The address in step 5 is not the same as `DEFT_EMAIL_URL` with `/signed-in` |
| "Google does not accept the app of this server" | The id or the secret is wrong. Make a new secret in step 6 |
| "The Gmail API is not switched on" | Do step 2 again, in the same project |
| Google does not take the address in step 5 | It is a bare IP address, or its ending is not a public one. Use a real name |
| "This mailbox has got another way to sign in meanwhile" | It was changed in another tab, or by somebody else. Look whether it works. If not, sign in once more |
| "The copy of this in your Drafts was sent from another mail program" | A mail that waited for its hour was sent from Gmail. Say that it was sent, or take it back as a draft |
| "Its copy in your Drafts could not be looked at for a whole day" | A mail for a later hour was not sent, because nobody could say whether it had gone out from Gmail. It is a draft again. Look in Sent, then send it |
| "At Gmail the user name is the address of the mailbox" | With an app password, leave the user name out |
| Everybody is signed out after a week | The app is still in testing. Press "Publish app" |
| "Your company does not let this app into your mail" | Ask the admin, see above |

*Looked up on 25 December 2026 with a web search that shows parts of Google's pages. The pages themselves could not be opened from the machine this was written on, and nobody has walked through these steps yet. The names of buttons may differ.*
