/** Pages of our own that show what cannot be seen in Email: the window it was started in, and what truly lies in a mailbox or in Deft. Nothing on them comes from Email. */
import type { Page } from '@playwright/test';
import PostalMime from 'postal-mime';

const safe = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const LOOKS = `<meta charset="utf-8"><meta name="viewport" content="width=device-width"><style>body{margin:0;padding:48px;background:#eef1f4;color:#1c2430;font:17px/1.55 'Liberation Sans',Arial,sans-serif}main{max-width:920px;margin:0 auto;background:#fff;border:1px solid #c9d1da;border-radius:6px;overflow:hidden}header{padding:16px 28px;background:#dfe5ec}header b{display:block;font-size:20px}section{padding:20px 28px;border-top:1px solid #dfe5ec}dl{display:grid;grid-template-columns:110px 1fr;gap:4px 16px;margin:0}dt{color:#5b6675}dd{margin:0}.body{white-space:pre-wrap}img{max-width:340px;border:1px solid #c9d1da;margin:4px 12px 4px 0}.file{display:inline-block;border:1px solid #c9d1da;border-radius:4px;padding:4px 12px;margin-right:12px}</style>`;

/** The window a program runs in, with what it says so far. */
export async function showWindow(page: Page, line: string, said: string): Promise<void> {
  await page.setContent(`<meta charset="utf-8"><body style="margin:0;padding:56px;background:#c9d1da"><main style="max-width:1100px;margin:0 auto;border-radius:10px;overflow:hidden;background:#17181c;color:#e8e6df;font:18px/1.6 'Liberation Mono',monospace;box-shadow:0 12px 40px #0004"><div style="padding:10px 18px;background:#33353c;color:#c9c7c0;font:15px 'Liberation Sans',Arial,sans-serif">Terminal</div><pre style="margin:0;padding:24px;min-height:560px;font:inherit;white-space:pre-wrap"><span style="color:#8fd18f">$ </span>${safe(line)}\n${safe(said)}</pre></main></body>`);
}
/** One mail as it lies on a mail server, opened by another reader of mail than ours. */
export async function showMail(page: Page, where: string, raw: Uint8Array): Promise<void> {
  const mail = await PostalMime.parse(raw), people = (all: { name?: string | undefined; address?: string | undefined }[] = []) => all.map((one) => safe(`${one.name ?? ''} <${one.address ?? ''}>`.trim())).join(', ');
  const files = mail.attachments.map((one) => ({ name: one.filename ?? '', type: one.mimeType, bytes: Buffer.from(one.content as ArrayBuffer), inline: one.disposition === 'inline' || Boolean(one.contentId) }));
  await page.setContent(`${LOOKS}<main><header><b>${safe(where)}</b>Read from the disk of the mail server, without Email</header><section><dl><dt>From</dt><dd>${people(mail.from ? [mail.from] : [])}</dd><dt>To</dt><dd>${people(mail.to)}</dd>${mail.cc?.length ? `<dt>Cc</dt><dd>${people(mail.cc)}</dd>` : ''}<dt>Subject</dt><dd><b>${safe(mail.subject ?? '')}</b></dd></dl></section>
    <section class="body">${safe((mail.text ?? '').trim())}</section>${files.length ? `<section>${files.map((one) => (one.type.startsWith('image/') ? `<img alt="${safe(one.name)}" src="data:${one.type};base64,${one.bytes.toString('base64')}">` : '')).join('')}<div>${files.map((one) => `<span class="file">${safe(one.name)} · ${one.bytes.length.toLocaleString('en-US')} bytes${one.inline ? ' · in the text' : ''}</span>`).join('')}</div></section>` : ''}</main>`);
}
/** What this Deft holds. */
export async function showDeft(page: Page, name: string, tasks: { key: string; title: string; about: string; text: string }[], pages: { title: string; text: string }[]): Promise<void> {
  const block = (title: string, about: string, text: string) => `<section><b>${safe(title)}</b><div style="color:#5b6675">${safe(about)}</div><div class="body" style="margin-top:8px">${safe(text)}</div></section>`;
  await page.setContent(`${LOOKS}<main><header><b>${safe(name)}</b>Read from the small Deft of this film, without Email</header>${tasks.map((one) => block(`Task ${one.key}: ${one.title}`, one.about, one.text)).join('')}${pages.map((one) => block(`Page: ${one.title}`, 'Knowledge', one.text)).join('')}</main>`);
}
