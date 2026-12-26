# Email inside a frame in Deft

Email has its own address. Deft can also show it inside one of its pages, in a frame. This file says what the two pages tell each other, and how somebody signs in.
The code on Email's side is `src/data/frame.ts` (the words), `src/data/framed.ts` (the start in a frame), `src/data/names.ts` and `src/data/for.ts` (the window that Deft opens). A stand-in for Deft's side is `../test/e2e/inside`, and `../test/beside/inside.ts` walks through both pages as they are.

## The rules

- Email shows nothing of the mail until Deft has said who is there, and the sign-in that Email keeps in this browser is that person's in that workspace.
- Two people can use one browser. The sign-in of the other one is not read and not named, and ends only when this person has signed in in its place.
- What Deft says opens nothing. It only decides whether the sign-in that is there may be used.

## Between the two

Deft shows a page of its own in a frame, the holder, and in it stands the frame of Email. The holder has no script and says nothing. So Email speaks to `window.top` and not to the page right around it.

Both sides use `window.postMessage` with plain objects of exactly these shapes. One key more or less, another version or another kind of value, and it is dropped.

From Email to Deft:

| Message | When |
| --- | --- |
| `{ is: 'deft-app', v: 1, say: 'ready' }` | At the start, and again every 0.4 seconds until Deft answers, for 10 seconds at most. |
| `{ …, say: 'own' }` | In place of `ready`, and as often: Deft and Email are two sites to this browser, and no sign-in holds in the frame. |
| `{ …, say: 'open', what, id }` | The person has pressed something that is in Deft. `what` is `task`, `page`, `file`, `event` or `drive`. Without an `id` Deft opens the place itself. Deft makes the address, Email never sends one. |
| `{ …, say: 'gone' }` | The answer to `out`: Email has forgotten its sign-in, and the person's notices on this device are over. Deft may take the frame away now. |

From Deft to Email:

| Message | When |
| --- | --- |
| `{ is: 'deft', v: 1, say: 'now', person, workspace, look, shown }` | As the answer to `ready`, and again when one of them changes. `person` and `workspace` are Deft's ids, 1 to 200 letters, digits, `-` and `_`. `look` is `light` or `dark`. `shown` is false while Deft shows something else and keeps the frame out of sight. |
| `{ …, say: 'out' }` | The person has pressed "Sign out" in Deft. |

- Email sends only to the address of its Deft, and listens only to messages from that address and from `window.top`.
- Deft sends only to the address of Email, and listens only to messages from that address and from the window of the frame.
- Email's server writes the address of its Deft into the page: `<meta name="deft-address" content="…">`. So the page knows it before anybody has signed in. When a browser says that it loads the page into a frame on another site (`Sec-Fetch-Dest: iframe`, `Sec-Fetch-Site: cross-site`), that line has `data-apart`, and the page says `own`.

## Signing in

A page of Deft where somebody signs in is never in a frame, and nothing of a sign-in goes through a message.

1. The frame has no sign-in for the person that `now` names. It shows "Sign in to Email with your Deft account" and a link to `/for#<person>.<workspace>.back` in a new tab.
2. That page takes the two names out of the address, which stays `/for` until the mail is open, and keeps them for its tab. In a browser that does not keep them they stay in the address. As long as they are there, every start in this tab is for that person alone. It compares them with the sign-in of this browser before anything is read, asked or shown:
   - The same person: the ordinary inbox, and from then on an ordinary window.
   - Nobody, or somebody else: straight on to Deft's page, "Allow access", and back.
3. The new sign-in is kept in memory until Email's server has said whose it is. When it is the person of the address, it is written down with the name, and the two names are forgotten. A browser keeps one sign-in: that of somebody else ends now, at the server too, and with it their notices on this device. What they wrote is kept for them. With `.back` the page says that the tab can be closed, as soon as that is over or after three seconds. Without it, it is the inbox.
4. A no at Deft, an answer that came too late or that nobody asked for, somebody else at Deft, a browser that does not keep the two names, and a reload after any of these: "Sign in to Email", with the reason and "Try again". Whoever was signed in before still is.
5. The frame looks for the sign-in when the browser says that something was written down, when the person is back or Deft shows it again, and every 2 seconds for ten minutes.
6. The person was away to sign in, is back for 5 seconds, and there is still nothing: this browser keeps the frame's store apart from that of the tab. "This browser keeps Email apart inside of Deft", with the way into Email's own window and "Look again".

Every other way out of Deft into a window of Email goes to `/for#<person>.<workspace>`, without `.back`.

## What happens when

| | Email shows |
| --- | --- |
| Deft does not answer for 10 seconds | "Deft does not answer." An answer after that still counts. |
| Deft names somebody else | Nothing of the one before, at once. What they wrote is kept for them. |
| `out` | The session is forgotten, the person's notices are taken off this device, then Deft gets `gone`, and the server is told by a request that outlives the page. Where the server's number is not known yet, `gone` waits for that too. It ends like a session that ran out: what is not with the server yet stays here, locked, until the same person signs in again. When the sign-in here is somebody else's, nothing of it ends. |
| The session ran out, or the person signs out of Email in the frame | The way to sign in, as above. |

## What differs from Email at its own address

- No menu at the side, as Deft has one: the name of the list opens places, mailboxes and labels.
- The colours are those of Deft. What was chosen in the settings counts in Email's own window.
- No notices, no installing and no address of another program: these belong to Email's own window.
- Links to things in Deft say `open`. With the key that means a new tab the browser opens one.
