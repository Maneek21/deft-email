# Photos and films of the client

They show what the client does, to somebody who never opens it. Nothing in them is played: the page is the built one, the server is the real one, mail goes through Dovecot and Postfix on this machine, and only Deft, the mailbox with labels (a small Google), Microsoft and the push service of the browser's maker are stand-ins, on this machine too. All people, firms and addresses are made up.

```sh
npm run build                                                          # the page that is filmed
npx playwright test -c test/evidence/playwright.config.ts films/first  # one part, as root, with dovecot, postfix and ffmpeg installed
npx playwright test -c test/evidence/playwright.config.ts              # all thirty-two, about 55 minutes
npx playwright test -c test/evidence/playwright.config.ts --workers=4  # four beside each other, about 13 minutes on four cores
node test/evidence/join.ts                                             # test-results/email-client-evidence, ends with 1 when a check failed
```

`CHROMIUM=<path>` takes another browser than the one Playwright brings. The workflow `email-client-evidence.yml` makes all parts side by side and keeps the result for 14 days as `email-client-evidence`.

| In the artifact | |
| --- | --- |
| `001-….png` and on | The pictures, in the order of the story. `summary.json` says of each what was checked right before it was taken. |
| `videos/*.webm` | One film for each journey, from its beginning to its end. The bar under it names the step. |
| `sheets/*.png` | A still of each film every three seconds. |
| `summary.json` | The commit, Node and the browser, the films with their length, the numbers of the speed job, and every check. Those that failed stand first. |

| Here | |
| --- | --- |
| `films/`, `pictures/` | The thirty-two parts. Each runs alone. `screens.ts` is the main screens, for the desk and the phone. |
| `film.ts` | A step: something is done, what it says is checked, and only then a picture is taken. What fails has no picture, stays in `summary.json`, and the story goes on. A film is made of what the browser paints; bar and mouse are put in afterwards, so the page never has them. |
| `world.ts`, `letters.ts` | The servers, the mailboxes and the mail. It is always about ten in the morning there. |
| `hand.ts` | What a person does with the mouse or a finger. |
| `window.ts` | Pages of our own beside Email: the window it is started in, what truly lies in a mailbox, at Microsoft, in Deft and in the browser's store of page files, the log of a server, what a program asks and is told, and what a device shows. |
| `device.ts` | A device that is told of new mail: the made-up push service in place of the one of the browser's maker, and the narrow page beside Email that says what the worker has shown. |
| `program.ts` | A small program with the key of an agent, beside the page. It asks a fixed list of things at `/mcp`. No assistant runs here. |
| `google.ts` | What the made-up Google of the tests lacks: a page that asks the person, and a mail server by the name of Gmail's. |
| `microsoft.ts` | A server with the made-up Microsoft of the tests beside it. |
| `join.ts` | Numbers the pictures and writes `summary.json`. |

- A step waits for its last state and holds it for 1.5 seconds. A film has 30 to 120 seconds and less than 10 MB; both are checks.
- A check looks at the page and, where something moves, at the mail server or at Deft as well.
- Where days pass (a reminder), the clock of the server is set ahead, and the bar says so.
- What waits for a full minute (snooze, send later) really waits for it. The film begins at a second that leaves little to wait for.
- The client offers Defty only when Deft says that it has it, and the small Deft says so in one place: at the end of `pictures/day.ts`, on a server of its own, where the list of its permissions is hidden. Nobody asks Defty anything there.
- Pictures are twice as sharp as the window, except the main screens and the parts 22 to 24, 29 and 32: those have exactly 1440x960 and 390x844 points, by day and in the dark. Part 32 has 1920x1080 too.
- A key that is pressed cannot be seen in a film, so the bar names it.
- “The line is gone” is told to the browser (`setOffline`): it lets nothing out, and says to the page that it is offline. “Email does not answer” is a server that was truly stopped.
- What the program beside the page is told stands there word for word, without the envelope of the protocol. Of the list of tools only the names are shown, and the page says so.
- Email finds out whose mail an address is by asking the name service. For `outlook.example` and `studio.example` the tool answers in its place, in `microsoft.ts`, as Microsoft has it for the domains of its customers. The bar says so.
- The made-up Microsoft keeps what it sends. Nobody gets it.
- An automatic reply is set at the made-up Google and the made-up Microsoft, and read there. Neither of them answers a mail with it.
- The mailbox of the shop is opened with an app password, on the Dovecot of the film. It goes by the name of Gmail's mail server, and that name leads to this machine only. The bar says so. The link to the help page of Google is shown and never pressed.
- The mailbox of the studio has folders and no labels, so there a rule puts mail into a folder. Labels are in part 29, at the made-up Google.
- A browser without a screen draws no notice and no icon, and nobody can press its own questions. So the page beside Email shows the notices word for word, as the browser gives them back (`getNotifications`), and the number that the browser holds for the icon. A press on a notice is told to the worker by the tool, which also opens the window that the worker asks for. The browser is told to install Email and to open addresses with it, where a person would say yes. The bar says so where it happens.
- The browser of `films/hand.ts` has a place on the disk. Only there an app can be installed.
- In `pictures/device.ts` an iPhone, an Android phone and a browser that cannot be told are this same Chromium with the name of the other one and without what that one lacks.
