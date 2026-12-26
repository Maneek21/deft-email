# Outlook.com, Hotmail and Microsoft 365: signing in with Microsoft

Microsoft takes no passwords from mail programs any more. A person presses "Continue with Microsoft", signs in on Microsoft's page and agrees. Before the first person can do that, somebody makes an "app" at Microsoft for your Email, once. It takes about a quarter of an hour.

| Your mailbox | Works? |
| --- | --- |
| Outlook.com, Hotmail, Live, MSN | Yes. You agree yourself |
| Microsoft 365 of a company or school | Yes. In most companies an admin has to agree first, once for everybody, see below |
| A shared mailbox, or one of somebody else that you may open | No. Only the mailbox of the account that signs in |
| On a mail server in your company's own rooms | No |

## What you need

A place at Microsoft where apps are kept, which Microsoft calls a directory.

- **A company with Microsoft 365 has one** ([Microsoft](https://learn.microsoft.com/en-us/entra/fundamentals/licensing)). Sign in with your work account. Everybody there may make an app, unless an admin has switched that off ([Microsoft](https://learn.microsoft.com/en-us/entra/fundamentals/users-default-permissions)).
- **With only a personal mailbox you have none**, and since 2024 no app can be made without one ([Microsoft Q&A](https://learn.microsoft.com/en-us/answers/questions/1663127/question-regarding-notification-about-being-requir)). You get one with a free Azure account. **For that Microsoft asks for a phone number and a credit or debit card**, to see that you are a real person. It says that it takes nothing at the start, and that a hold of one dollar can show for a while ([Microsoft](https://azure.microsoft.com/en-us/pricing/purchase-options/azure-account)). If you do not want that, ask somebody with a directory to make the app for you: its id works for every mailbox.

## Making the app

1. **New app.** Open [entra.microsoft.com](https://entra.microsoft.com), then "Entra ID", "App registrations", "New registration". Call it Deft Email. Under "Supported account types" choose **Any Entra ID Tenant + Personal Microsoft accounts**, also when all of you are in one company. Press "Register" ([Microsoft](https://learn.microsoft.com/en-us/entra/identity-platform/quickstart-register-app)).
2. **The way back**, where Microsoft sends people after they have agreed. It must be the same to the letter.
   - **A server for a team:** "Authentication", "Add Redirect URI", "Web". Type the address where people open Email with `/signed-in` at the end: `https://mail.studio.example/signed-in`. It must begin with `https://`.
   - **Your own computer:** open "Manifest". Look for `"publicClient"` and write into it: `"redirectUris": ["http://127.0.0.1:8790/signed-in"]`. Press "Save". The number is the one that you see in your browser when Email is open. The usual form does not take this address ([Microsoft](https://learn.microsoft.com/en-us/entra/identity-platform/reply-url#prefer-127001-over-localhost)).
3. **What it may do.** "API permissions", "Add a permission", "Microsoft Graph", "Delegated permissions". Tick `Mail.ReadWrite`, `Mail.Send`, `User.Read`, `offline_access`, `openid` and `profile`. Together they mean: read, write, sort and send your own mail, and stay signed in. For the automatic reply tick `MailboxSettings.ReadWrite` too. Microsoft asks each person for it only when they first open "Out of office". Without it the rest works.
4. **The secret, only for a server.** "Certificates & secrets", "New client secret". Copy what stands under **Value**. Microsoft shows it only now ([Microsoft](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials)). On your own computer you need no secret.
5. **Give it to Email.** Copy the "Application (client) ID" from "Overview".
   - **A server:** put `DEFT_EMAIL_MICROSOFT_ID=…` and `DEFT_EMAIL_MICROSOFT_SECRET=…` into its settings and start it again.
   - **Your own computer:** stop Email. On Windows open the program Command Prompt, type `setx DEFT_EMAIL_MICROSOFT_ID …` with your id, press Enter, and start Email as always. On a Mac or on Linux open the program Terminal in the folder `mail` and start it once with `DEFT_EMAIL_MICROSOFT_ID=… sh start.sh`. Email remembers it. It is no secret.

## "Unverified"

Microsoft's page shows the name of the app and under it "Unverified". That means that nobody has proved to Microsoft who made it ([Microsoft](https://learn.microsoft.com/en-us/entra/identity-platform/application-consent-experience)). It is your own app. Press **Accept** when you came there from your Email and the name is the one you gave it. Else press Cancel.

## What a company's admin has to allow

In a new company Microsoft lets nobody agree alone to an app that reads mail. Other companies have their own rules ([Microsoft](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies)). Then Microsoft's page says that an admin must approve, and Email shows an address to send to them:

`https://login.microsoftonline.com/organizations/adminconsent?client_id=` with your id behind it

The admin opens it, reads what the app may do and presses Accept. The roles for that are Cloud Application Administrator, Application Administrator and the ones above them ([Microsoft](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/grant-admin-consent)). The app can still only open the mailbox of the person who signs in.

## When the secret runs out

A secret lasts for two years at the most, and Microsoft advises less than one ([Microsoft](https://learn.microsoft.com/en-us/entra/identity-platform/how-to-add-credentials)). Put the day into your calendar. When it has run out, Email says so. Nobody is signed out and nothing is lost: make a new secret (step 4), put it into the settings and start the server again.

A person's sign-in goes on for as long as Email runs. It ends when Email was off for 90 days, when you take the access away ([personal](https://account.microsoft.com/privacy/app-access), [work](https://myapps.microsoft.com)), when your company wants a new sign-in, and on your own computer when you change your password ([Microsoft](https://learn.microsoft.com/en-us/entra/identity-platform/refresh-tokens)). Then sign in again. Mail that came meanwhile is fetched.

## What Microsoft limits

- **Size of a mail:** a company's mailbox takes 35 MB when nobody has changed it, and an admin can allow up to 150 ([Microsoft](https://learn.microsoft.com/en-us/office365/servicedescriptions/exchange-online-service-description/exchange-online-limits)). A personal one takes files of 25 MB ([Microsoft](https://support.microsoft.com/en-us/outlook/sending-limits-in-outlook-com)). Email asks the mailbox and tells you before you send.
- **People:** 500 in one mail. In a day 10,000 from a company's mailbox, 5,000 from a personal one with Microsoft 365, and fewer from others and from new ones (same pages).
- **Your other addresses:** mail from them leaves with your main address, unless your company has switched on [sending from aliases](https://learn.microsoft.com/en-us/microsoft-365/admin/email/add-another-email-alias-for-a-user). Email can not see whether it has.
- **A yes is not the last word.** Microsoft takes a mail first and can still send it back to you, with the reason. **Since the end of November 2026 a number of people with personal mailboxes write that the mail they send with other programs than Outlook comes back**, with "550 5.7.501" in it ([one](https://learn.microsoft.com/en-us/answers/questions/6088651/microsoft-graph-sendmail-returns-http-202-but-fail), [another](https://learn.microsoft.com/en-ca/answers/questions/6098477/email-treated-as-spam-when-sent-from-em-client-but)). We found no word of Microsoft about it. So send yourself a mail first, and look at what comes in.

New mail is there within half a minute. Categories, rules and the focused inbox stay as they are at Microsoft.

## What it costs

Nothing for the app, and nothing for reading and sending mail ([what Microsoft charges for](https://learn.microsoft.com/en-us/graph/metered-api-list)). For a directory of your own see above.

## When something does not work

| What you see | What to do |
| --- | --- |
| `AADSTS50011` on Microsoft's page | The way back in step 2 is another one than the address of your Email |
| `AADSTS50194`, or only people of one company get in | Choose the account types of step 1, under "Authentication" |
| "Microsoft wants a secret" on your own computer | The way back stands under "Web". Take it away there and do step 2 again |
| "Microsoft wants no secret" | The way back of your server stands under "Mobile and desktop". Put it under "Web" |
| "Microsoft does not accept the app of this server" | The id is wrong, or you copied the "Secret ID" and not the "Value" |
| "This Microsoft account has no mailbox that we can open" | You signed in with another account, or the mailbox is on your company's own server |

*Looked up on 26 December 2026 in [Microsoft's](https://github.com/MicrosoftDocs/entra-docs) [public](https://github.com/microsoftgraph/microsoft-graph-docs-contrib) sources of these pages, and with a web search that shows parts of the others. The pages themselves could not be opened from the machine this was written on, and nobody has walked through these steps with a real account yet. The names of buttons may differ.*
