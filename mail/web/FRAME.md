# Email inside a frame in Deft

Email has its own address. Deft can also show it inside one of its pages, in a frame. This file says what the two pages tell each other.
The code on Email's side is `src/data/frame.ts` and `src/data/start.ts`. A made-up Deft that does its part is `e2e/deft.ts`.

## The rule

Email shows nothing of the mail until Deft has said who is there, and the session of Email names the same person in the same workspace.
When Deft names somebody else, the mail leaves the screen at once.

## The messages

Both sides use `window.postMessage`. Every message is an object with `app: 'deft-email'` and `v: 1`.

From Email to Deft (`window.parent`):

| Message | When |
| --- | --- |
| `{ is: 'who' }` | At the start, again every 0.4 seconds until Deft answers, for 10 seconds at most. |
| `{ is: 'sign-in', url }` | Email has no session for this person. `url` is the sign-in at Deft that Email's server began, with its `state`. |

From Deft to Email (the window of the frame):

| Message | When |
| --- | --- |
| `{ is: 'now', person, workspace }` | As the answer to `who`, and by itself whenever one of them changes. Both are Deft's ids, the ones Deft gives Email's server. `person: null` when nobody is signed in. |
| `{ is: 'code', code, state }` | The answer to `sign-in`: a code that works once, for this person, with the `state` from `url`. |
| `{ is: 'no-code' }` | Deft cannot or will not give a code. Email then shows its sign-in page. |

## Who may speak

- Email sends only to the address of its Deft and listens only to messages that come from that address and from the page around it.
- Deft sends only to the address of Email and listens only to messages from that address and from the window of the frame.
- `person` and `workspace` never sign anybody in. They only decide whether the session that is there may be shown. The code is worth nothing without the secret that the frame made and keeps, and only Email's server can trade it for a session.

## Where Email learns the address of its Deft

In this order: `<meta name="deft-address" content="…">` in the page, if the server wrote it there; the address of the workspace from the last time this browser was signed in; the address a new sign-in goes to.

## What happens when

| | Email shows |
| --- | --- |
| Deft does not answer for 10 seconds | "Deft does not answer." |
| Deft says that nobody is signed in | "You are signed out of Deft." |
| The session belongs to another person or workspace | Nothing of it. It asks for a code for the person in Deft. What the other one kept on this device stays locked. |
| The session ran out | It asks for a code once, without a word. If that fails, the sign-in page. |
| The code gives a session for somebody else | "Deft and Email do not name the same person." |

## What differs from Email at its own address

No menu at the side, as Deft has one: the name of the list opens places, mailboxes and labels. No "Sign out": the session goes with the one of Deft.
Links to things in Deft open in the whole window (`target="_top"`).

Until Deft can hand over codes, the server answers `signInStart` with `way: 'frame'` with a refusal. The frame then shows its words and a link that opens Email in its own tab.
