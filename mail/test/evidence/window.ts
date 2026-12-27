/** Pages of our own that show what cannot be seen in Email: the window it was started in, what truly lies in a mailbox, in Deft or in the store of the browser, and what the device shows. Nothing on them comes from the page of Email. */
import type { Page } from '@playwright/test';
import PostalMime from 'postal-mime';

const safe = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const LOOKS = `<meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0;padding:48px;background:#eef1f4;color:#1c2430;font:17px/1.55 'Liberation Sans',Arial,sans-serif}main{max-width:920px;margin:0 auto;background:#fff;border:1px solid #c9d1da;border-radius:6px;overflow:hidden}header{padding:16px 28px;background:#dfe5ec}header b{display:block;font-size:20px}section{padding:20px 28px;border-top:1px solid #dfe5ec}dl{display:grid;grid-template-columns:110px 1fr;gap:4px 16px;margin:0}dt{color:#5b6675}dd{margin:0}.body{white-space:pre-wrap}img{max-width:180px;border:1px solid #c9d1da;margin:16px 12px 0 0}.file{display:inline-block;border:1px solid #c9d1da;border-radius:4px;padding:4px 12px;margin-right:12px}@media(max-width:600px){body{padding:16px}header,section{padding:16px 20px}dl{grid-template-columns:70px 1fr;gap:4px 12px}dd{overflow-wrap:anywhere}}</style>`;

/** The window a program runs in, with what it says so far. */
export async function showWindow(page: Page, line: string, said: string): Promise<void> {
  await page.setContent(`<meta charset="utf-8"><body style="margin:0;padding:56px;background:#c9d1da"><main style="max-width:1100px;margin:0 auto;border-radius:10px;overflow:hidden;background:#17181c;color:#e8e6df;font:18px/1.6 'Liberation Mono',monospace;box-shadow:0 12px 40px #0004"><div style="padding:10px 18px;background:#33353c;color:#c9c7c0;font:15px 'Liberation Sans',Arial,sans-serif">Terminal</div><pre style="margin:0;padding:24px;min-height:560px;font:inherit;white-space:pre-wrap"><span style="color:#8fd18f">$ </span>${safe(line)}\n${safe(said)}</pre></main></body>`);
}
/** One mail as it lies on a mail server, opened by another reader of mail than ours. */
export async function showMail(page: Page, where: string, raw: Uint8Array): Promise<void> {
  const mail = await PostalMime.parse(raw), people = (all: { name?: string | undefined; address?: string | undefined }[] = []) => all.map((one) => safe(`${one.name ?? ''} <${one.address ?? ''}>`.trim())).join(', ');
  const files = mail.attachments.map((one) => ({ name: one.filename ?? '', type: one.mimeType, bytes: Buffer.from(one.content as ArrayBuffer), inline: one.disposition === 'inline' || Boolean(one.contentId) }));
  await page.setContent(`${LOOKS}<main><header><b>${safe(where)}</b>Read from the disk of the mail server, without Email</header><section><dl><dt>From</dt><dd>${people(mail.from ? [mail.from] : [])}</dd><dt>To</dt><dd>${people(mail.to)}</dd>${mail.cc?.length ? `<dt>Cc</dt><dd>${people(mail.cc)}</dd>` : ''}<dt>Subject</dt><dd><b>${safe(mail.subject ?? '')}</b></dd></dl></section>
    ${files.length ? `<section><div>${files.map((one) => `<span class="file">${safe(one.name)} · ${one.bytes.length.toLocaleString('en-US')} bytes${one.inline ? ' · in the text' : ''}</span>`).join('')}</div>${files.map((one) => (one.type.startsWith('image/') ? `<img alt="${safe(one.name)}" src="data:${one.type};base64,${one.bytes.toString('base64')}">` : '')).join('')}</section>` : ''}<section class="body">${safe((mail.text ?? '').trim())}</section></main>`);
}
/** Everything that was sent, as it lies on the mail server, line by line. `mark`: the words that this is about. */
export async function showSource(page: Page, where: string, raw: Uint8Array, mark: string): Promise<void> {
  await page.setContent(`${LOOKS}<style>pre{margin:0;font:15px/1.5 'Liberation Mono',monospace;white-space:pre-wrap;overflow-wrap:anywhere}mark{background:#ffd7a8}</style><main><header><b>${safe(where)}</b>Read from the disk of the mail server, without Email. All of it, as the sender made it.</header><section><pre>${marked(Buffer.from(raw).toString('utf8').replace(/\r/g, '').trim(), [mark])}</pre></section></main>`);
}
/** The log of a server, word for word. */
export async function showLog(page: Page, where: string, lines: string[], mark: string): Promise<void> {
  await page.setContent(`${LOOKS}<style>body{background:#c9d1da}main{max-width:1100px;border:0;border-radius:10px;background:#17181c;color:#e8e6df}header{background:#33353c;color:#c9c7c0}section{border-color:#33353c;font:18px/1.6 'Liberation Mono',monospace;overflow-wrap:anywhere}mark{background:#4d4420;color:#ffe9a3}</style><main><header><b>${safe(where)}</b>Its log, word for word</header>${lines.map((one) => `<section>${marked(one, [mark])}</section>`).join('')}</main>`);
}
type Lies = { from: string; subject: string; unread: boolean };
/** What lies in some places of a mailbox, side by side. `mark`: the subjects that this is about. `after`: what else is to be shown of it. */
export async function showBox(page: Page, { title, about, places, mark = [], after = '' }: { title: string; about: string; places: { name: string; mails: Lies[] }[]; mark?: string[]; after?: string }): Promise<void> {
  await page.setContent(`${LOOKS}<style>main{max-width:1240px}.in{display:grid;grid-template-columns:repeat(${places.length},1fr);gap:28px;font-size:15px}.in div div{margin-top:10px}.in span{color:#5b6675}mark{background:#ffd7a8}</style><main><header><b>${safe(title)}</b>${safe(about)}</header>
    <section class="in">${places.map(({ name, mails }) => `<div><b>${safe(name)} · ${mails.length}</b>${mails.map((one) => `<div>${mark.includes(one.subject) ? `<mark>${safe(one.subject)}</mark>` : safe(one.subject)}<br><span>${safe(one.from)}${one.unread ? ' · unread' : ''}</span></div>`).join('') || '<div><span>Nothing</span></div>'}</div>`).join('')}</section>${after}</main>`);
}
/** The inbox and one folder, read from the disk of the mail server, the newest first. */
export async function showLies(page: Page, email: string, lies: { raw: Uint8Array; place: string; labels: string[]; unread: boolean }[], folder: string, mark: string[]): Promise<void> {
  const mails = await Promise.all(lies.map(async (one) => { const mail = await PostalMime.parse(one.raw); return { where: one.labels[0] ?? one.place, at: Date.parse(mail.date ?? ''), from: mail.from?.name ?? '', subject: mail.subject ?? '', unread: one.unread }; })), of = (where: string) => mails.filter((one) => one.where === where).sort((a, b) => b.at - a.at);
  await showBox(page, { title: `The mailbox ${email}`, about: 'Read from the disk of the mail server, without Email', mark, places: [{ name: 'Inbox', mails: of('inbox') }, { name: `Folder ${folder}`, mails: of(folder) }] });
}
/** A mailbox at the made-up Microsoft, as Microsoft has it. */
export const showMicrosoft = (page: Page, email: string, places: { name: string; mails: Lies[] }[], sent: { to: string; text: string } | null): Promise<void> =>
  showBox(page, { title: `The mailbox ${email} at Microsoft`, about: 'A made-up Microsoft on this machine, asked without Email', places, after: sent ? `<section><b>What it has sent, to ${safe(sent.to)}</b><div class="body" style="margin-top:8px">${safe(sent.text)}</div></section>` : '' });
/** What a provider has set for the automatic reply of a mailbox. */
export async function showReply(page: Page, { title, about, rows, words }: { title: string; about: string; rows: [name: string, value: string][]; words: [name: string, text: string][] }): Promise<void> {
  await page.setContent(`${LOOKS}<style>dl{grid-template-columns:200px 1fr}</style><main><header><b>${safe(title)}</b>${safe(about)}</header><section><dl>${rows.map(([name, value]) => `<dt>${safe(name)}</dt><dd><b>${safe(value)}</b></dd>`).join('')}</dl></section>${words.map(([name, text]) => `<section><div style="color:#5b6675">${safe(name)}</div><div class="body" style="margin-top:8px">${safe(text) || '(empty)'}</div></section>`).join('')}</main>`);
}
/** Several mails of a mailbox, as they lie on the mail server. */
export async function showMails(page: Page, where: string, raws: Uint8Array[]): Promise<void> {
  const mails = await Promise.all(raws.map((raw) => PostalMime.parse(raw)));
  await page.setContent(`${LOOKS}<main><header><b>${safe(where)}</b>Read from the disk of the mail server, without Email</header>${mails.map((mail) => `<section><dl><dt>From</dt><dd>${safe(`${mail.from?.name ?? ''} <${mail.from?.address ?? ''}>`)}</dd><dt>Subject</dt><dd><b>${safe(mail.subject ?? '')}</b></dd></dl><div class="body" style="margin-top:8px">${safe((mail.text ?? '').trim())}</div></section>`).join('') || '<section>No mail lies here.</section>'}</main>`);
}
/** What this Deft holds. */
export async function showDeft(page: Page, name: string, tasks: { key: string; title: string; about: string; text: string }[], pages: { title: string; text: string }[]): Promise<void> {
  const block = (title: string, about: string, text: string) => `<section><b>${safe(title)}</b><div style="color:#5b6675">${safe(about)}</div><div class="body" style="margin-top:8px">${safe(text)}</div></section>`;
  await page.setContent(`${LOOKS}<main><header><b>${safe(name)}</b>Read from the small Deft of this film, without Email</header>${tasks.map((one) => block(`Task ${one.key}: ${one.title}`, one.about, one.text)).join('')}${pages.map((one) => block(`Page: ${one.title}`, 'Knowledge', one.text)).join('')}</main>`);
}
export type Shown = { title: string; body: string };
/** What stands on the screen of a device. A browser without a screen draws no notice, so its words stand here. */
export async function showDevice(page: Page, { notices, windows, devices }: { notices: Shown[]; windows: number; devices: string[] }): Promise<void> {
  const part = (title: string, about: string, inside: string) => `<section><b>${title}</b><div class="about">${about}</div>${inside}</section>`;
  await page.setContent(`${LOOKS}<style>body{padding:24px;font-size:16px}.about{color:#5b6675;font-size:14px;margin-bottom:12px}.card{border:1px solid #c9d1da;border-radius:10px;box-shadow:0 2px 8px #0002;padding:14px 18px;margin-top:12px;cursor:pointer}.card b{display:block;font-size:18px}.none{color:#5b6675;border:1px dashed #c9d1da;border-radius:10px;padding:14px 18px;margin-top:12px}</style><main><header><b>The device of Maya</b>Beside Email, and not a part of it</header>
    ${part('Notices on its screen', 'What the worker of Email has shown, word for word (getNotifications). This browser has no screen, so it draws none itself.', notices.map((one) => `<div class="card" role="button" aria-label="${safe(one.title)}"><b>${safe(one.title)}</b>${safe(one.body)}</div>`).join('') || '<div class="none">None</div>')}
    ${part('Windows of Email in this browser', 'As its worker counts them', windows ? String(windows) : 'None. Email is closed.')}
    ${part('Devices in the table of the server', 'Read from its file', devices.map((one) => `<div>${safe(one)}</div>`).join('') || 'None')}
    <section class="about" style="margin:0">Between the server and this browser stands a made-up push service, on this machine.</section></main>`);
}
/** What a push service has taken for the browsers of some people, after each mail. It opens what was sent as their browsers do. */
export async function showPushed(page: Page, all: { mail: string; got: { name: string; said: Shown[] }[] }[]): Promise<void> {
  await page.setContent(`${LOOKS}<main><header><b>What the push service has taken</b>A made-up one on this machine, asked without Email. It opens each notice as the browser of that person does.</header>${all.map(({ mail, got }) => `<section><b>${safe(mail)}</b><dl style="margin-top:8px">${got.map(({ name, said }) => `<dt>${safe(name)}</dt><dd>${said.map((one) => `<b>${safe(one.title)}</b><br>${safe(one.body)}`).join('<br>') || 'Nothing'}</dd>`).join('')}</dl></section>`).join('')}</main>`);
}
/** What the browser holds for the icon of an app. Without a screen there is no icon to look at. `number`: null when the app is not installed. */
export async function showIcon(page: Page, { number, windows }: { number: number | null; windows: string[] }): Promise<void> {
  await page.setContent(`${LOOKS}<style>body{padding:24px;font-size:16px}.about{color:#5b6675;font-size:14px;margin-bottom:12px}.big{font-size:56px;line-height:1.1}</style><main><header><b>The browser of Maya</b>Beside Email, and not a part of it</header>
    <section><b>Is Email installed?</b><div class="about">Asked of the browser</div>${number === null ? 'No' : 'Yes, as an app with an icon'}</section>
    <section><b>The number on its icon</b><div class="about">This browser has no screen, so no icon is seen. This is the number that Email has given it for the icon, as the browser says it.</div><span class="big">${number ?? '–'}</span></section>
    <section><b>Windows of Email</b><div class="about">All that are open</div>${windows.map((one) => `<div>${safe(one)}</div>`).join('') || 'None. Email is closed.'}</section></main>`);
}
/** The site of somebody else, with an address to write to. */
export async function showSite(page: Page, name: string, lines: string[], write?: { words: string; address: string }): Promise<void> {
  await page.setContent(`<meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${safe(name)}</title><style>body{margin:0;background:#f4efe4;color:#2b2a27;font:19px/1.6 'Liberation Serif',Georgia,serif}header{background:#2f4a46;color:#f4efe4;padding:56px 0}header b{font-size:44px;font-weight:400}header>*,main{display:block;max-width:820px;margin:0 auto;padding:0 32px}main{padding-top:40px}a{color:#8a3b1f}</style><header><b>${safe(name)}</b></header><main>${lines.map((one) => `<p>${safe(one)}</p>`).join('')}${write ? `<p><a href="${safe(write.address)}">${safe(write.words)}</a></p>` : ''}</main>`);
}
/** Whether somebody answers at the address of Email, asked from outside of the browser. */
export async function showServer(page: Page, url: string, answers: boolean): Promise<void> {
  await page.setContent(`${LOOKS}<main><header><b>Email is closed</b>Asked from outside of the browser</header><section>${safe(url)}<br><b>${answers ? 'The server answers.' : 'Nobody answers here.'}</b></section></main>`);
}
/** What lies in the store that a worker keeps for the files of a page, and whether these words are in one of them. */
export async function showStore(page: Page, files: { path: string; bytes: number }[], built: number, words: { words: string; found: boolean }[]): Promise<void> {
  const row = (name: string, about: string) => `<div style="display:flex;justify-content:space-between;gap:16px"><span style="overflow-wrap:anywhere">${safe(name)}</span><span style="color:#5b6675;white-space:nowrap">${safe(about)}</span></div>`;
  await page.setContent(`${LOOKS}<style>body{font-size:15px}</style><main><header><b>The store for the files of the page</b>${files.length} files, read from the browser. ${built} of them are files of the page as it was built, to the last byte. Into index.html the server has written the address of its Deft, and nothing else.</header>
    <section><b>Words of her mail in these files</b>${words.map((one) => row(one.words, one.found ? 'found' : 'not there')).join('')}</section><section><b>All of them</b>${files.map((one) => row(one.path, `${one.bytes.toLocaleString('en-US')} bytes`)).join('')}</section></main>`);
}
/** Words in which some stand out. Nothing is left out or put in between. */
const marked = (text: string, marks: string[]) => { const all = marks.filter(Boolean).map((one) => one.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); return all.length ? text.split(new RegExp(`(${all.join('|')})`)).map((one, i) => (i % 2 ? `<mark>${safe(one)}</mark>` : safe(one))).join('') : safe(text); };
/** What a program asks and what it is told, word for word. `note`: what our tool says about how it is shown. The answer is set as small as it must be to stand there as a whole, and never smaller than can be read. */
export async function showProgram(page: Page, { name, about, before, title, asks, told }: { name: string; about: string; before: string[]; title: string; asks: string; told: { words: string; ok: boolean; marks: string[]; note?: string } | null }): Promise<void> {
  await page.setContent(`<meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0;height:100vh;padding:20px 24px;display:flex;flex-direction:column;gap:14px;background:#17181c;color:#e8e6df;font:16px/1.45 'Liberation Sans',Arial,sans-serif}header b{display:block;font-size:20px}header,.before,.note{color:#a9a69c;font-size:14px}h2{margin:0;font-size:22px;color:#fff}h3{margin:0 0 6px;font-size:14px;font-weight:600;color:#a9a69c}pre{margin:0;padding:12px 14px;border-radius:8px;background:#23252b;font:14px/1.5 'Liberation Mono',monospace;white-space:pre-wrap;overflow-wrap:anywhere}.asks pre{color:#8fd18f}.told pre{color:#b9b6ab}.told.no pre{color:#ffd2c9;background:#3a2320}mark{background:#4d4420;color:#ffe9a3;border-radius:3px}</style>
    <header><b style="color:#e8e6df">${safe(name)}</b>${safe(about)}</header>${before.length ? `<div class="before">${before.map((one) => safe(one)).join('<br>')}</div>` : ''}<h2>${safe(title)}</h2>
    ${asks ? `<section class="asks"><h3>It asks</h3><pre>${safe(asks)}</pre></section>` : ''}${told ? `<section class="told${told.ok ? '' : ' no'}"><h3>${told.ok ? 'It is told' : 'It is refused'}</h3><pre>${marked(told.words, told.marks)}</pre>${told.note ? `<p class="note" style="margin:6px 0 0">${safe(told.note)}</p>` : ''}</section>` : ''}`);
  // A hyphen in an id ends a line early, each time the id is named. Where that takes too much room, every line goes on to its end.
  const fits = await page.evaluate(`(() => { const pre = document.querySelector('.told pre'); for (const breaks of ['normal', 'break-all']) for (let size = 14; size >= 11; size -= 0.5) { if (pre) Object.assign(pre.style, { fontSize: size + 'px', wordBreak: breaks }); if (document.documentElement.scrollHeight <= innerHeight && document.body.scrollHeight <= innerHeight) return true; } return false; })()`);
  if (!fits) throw new Error(`the answer to “${title}” is too long to be shown`);
}
