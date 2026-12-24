# Email in Deft, a clickable prototype

The screens of a mail client inside Deft, with made-up mail from a made-up studio. No server, no account, no real mail.

Open `dist-single/index.html` in a browser. It is one file with everything inside, and it starts at Tuesday, December 8, 2026, 10:24 AM.

## Look at a state

The menu beside the person's name, or Ctrl K and "Show", brings up any state. An address does the same:

| Add to the address | Shows |
| --- | --- |
| `?state=firstrun` | choosing a provider, connecting, mail arriving |
| `?state=syncing` | the first sync |
| `?state=offline` | no connection |
| `?state=expired` | one mailbox signed out |
| `?state=empty` | an empty inbox |
| `?thread=labels` | a reply that was not sent (any thread id works, they are in `src/data/threads.ts`) |
| `?rows=5000` | a long inbox |
| `?theme=dark` | dark |
| `?keyboard` | on a narrow window, a stand-in for the phone's keyboard |

## Work on it

```sh
npm ci
npm run dev        # with reload
npm run build      # checks types, builds, writes dist-single/index.html
npm run flows      # walks through every task a person has, with keys and with clicks
npm run shots      # pictures of every state into shots/
npm run controls   # presses every control and names any that does nothing
npm run axe        # accessibility
npm run measure    # opening a thread, moving through 5,000 rows
```

The last five need Playwright and Chromium.

## What stands in for the real thing

- Defty has no model behind it here. Six threads have a draft written for them; for the others Defty quotes the thread's own sentences.
- Tasks, Knowledge, Calendar, Drive and Contacts are small stand-ins, so that each link from the mail arrives somewhere.
- Drafts are kept in the browser. Everything else starts again when the page is loaded again.
- `src/styles/tokens.css`, the pictures of the colleagues and the logo come from [Deft](https://github.com/Maneek21/Deft), AGPL-3.0-only. Fonts: Instrument Sans, Literata and JetBrains Mono, SIL Open Font License 1.1. Icons: Lucide, ISC.
