// HTML mail as companies send it: tables, their own fonts and colours, pictures that load from outside.
const svg = (body: string, w = 600, h = 260) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`)}`;
/** Pictures of the mail, by thread and number, as the server would fetch them. */
export const PICTURES: Record<string, string> = {
  'gutter/1': svg('<rect width="600" height="260" fill="#d9e2dc"/><rect y="190" width="600" height="70" fill="#b9a889"/><rect x="60" y="50" width="150" height="110" fill="#fff"/><rect x="250" y="50" width="90" height="110" fill="#24443a"/><rect x="380" y="50" width="160" height="110" fill="#e8b84a"/><rect x="230" y="196" width="140" height="14" rx="4" fill="#6d5a3d"/><rect x="246" y="210" width="8" height="28" fill="#6d5a3d"/><rect x="346" y="210" width="8" height="28" fill="#6d5a3d"/>'),
  'gutter/2': svg('<rect width="600" height="200" fill="#f1ede4"/><rect x="40" y="40" width="160" height="120" rx="6" fill="#1f2a37"/><rect x="220" y="40" width="160" height="120" rx="6" fill="#a8483a"/><rect x="400" y="40" width="160" height="120" rx="6" fill="#3e6b57"/>', 600, 200),
  'northlight/1': svg('<rect width="600" height="280" fill="#17233f"/><circle cx="470" cy="80" r="42" fill="#f3d27a"/><path d="M0 210 Q150 150 300 205 T600 190 V280 H0Z" fill="#274b7a"/><path d="M0 240 Q160 200 320 236 T600 228 V280 H0Z" fill="#3b78a8"/>', 600, 280),
  'fonts/1': svg('<rect width="600" height="240" fill="#f4e9dc"/><text x="300" y="165" font-family="Georgia,serif" font-size="150" text-anchor="middle" fill="#7a2e1f">Rg&amp;a</text>', 600, 240),
};
const page = (bg: string, body: string) => `<div><style>img{max-width:100%;height:auto;display:block;border:0}</style><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${bg}"><tr><td align="center" style="padding:20px 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">${body}</table></td></tr></table></div>`;
const row = (html: string, style = '') => `<tr><td style="${style}">${html}</td></tr>`;
const img = (number: number, alt: string, height: number) => `<img src="mail-picture:${number}" alt="${alt}" width="560" height="${height}" style="background:#e7e4dd;color:#555;font:13px/40px Arial;text-align:center">`;

export const NEWSLETTERS = {
  gutter: page('#ffffff', [
    row('<h1 style="margin:0;font:700 30px/1 Georgia,serif;color:#111">The Gutter</h1><p style="margin:6px 0 18px;font:13px/1.4 Arial;color:#595959">Issue 118. Small lessons from printed things.</p>', 'border-bottom:3px solid #111'),
    row(img(1, 'The entrance of a museum with three large signs', 243), 'padding-top:22px'),
    row('<h2 style="margin:20px 0 8px;font:700 23px/1.25 Georgia,serif;color:#111">The page that got shorter</h2><p style="margin:0 0 12px;font:16px/1.6 Georgia,serif;color:#222">A small museum had 900 words on its opening page. They kept 40: where it is, when it is open, what is on. Visits went up by a fifth.</p><p style="margin:0 0 18px;font:16px/1.6 Georgia,serif;color:#222">"We did not cut the text," says the curator. "We moved it to where people were already standing."</p><p style="margin:0 0 26px"><a target="_blank" rel="noopener noreferrer nofollow" href="https://thegutter.example/118" style="display:inline-block;background:#111;color:#fff;font:700 14px/1 Arial;padding:13px 20px;text-decoration:none">Read the story</a></p>'),
    row('<h2 style="margin:22px 0 10px;font:700 19px/1.3 Georgia,serif;color:#111">Three good footers</h2>', 'border-top:1px solid #ccc'),
    row(img(2, 'Three page footers side by side', 187)),
    row('<p style="margin:12px 0 20px;font:15px/1.6 Georgia,serif;color:#222">One has only a phone number. One has a map drawn by hand. One says "You have reached the end. Go outside."</p>'),
    row('<p style="margin:16px 0;font:12px/1.5 Arial;color:#595959">You get this because you signed up in 2024. <a target="_blank" rel="noopener noreferrer nofollow" href="https://thegutter.example/stop">Stop these letters</a></p>', 'border-top:1px solid #ccc'),
  ].join('')),
  receipt: page('#eef2f6', [
    row('<p style="margin:0;font:700 18px/1 Arial;color:#0d3b66">Cloudbarn</p>', 'background:#fff;padding:22px 24px 6px;border-radius:8px 8px 0 0'),
    row('<p style="margin:8px 0;font:15px/1.6 Arial;color:#243447">Your invoice for December is ready. We will take the amount from the card ending in 0019 on December 12.</p>', 'background:#fff;padding:0 24px'),
    row('<table width="100%" cellpadding="0" cellspacing="0" style="font:14px/1.5 Arial;color:#243447"><tr><td style="padding:9px 0;border-top:1px solid #dbe3ea">Hosting, 6 sites</td><td align="right" style="border-top:1px solid #dbe3ea">€54.00</td></tr><tr><td style="padding:9px 0;border-top:1px solid #dbe3ea">Backups</td><td align="right" style="border-top:1px solid #dbe3ea">€18.00</td></tr><tr><td style="padding:9px 0;border-top:1px solid #dbe3ea">Tax, 20%</td><td align="right" style="border-top:1px solid #dbe3ea">€14.40</td></tr><tr><td style="padding:11px 0;border-top:2px solid #0d3b66;font-weight:700">Total</td><td align="right" style="border-top:2px solid #0d3b66;font-weight:700">€86.40</td></tr></table>', 'background:#fff;padding:10px 24px 24px;border-radius:0 0 8px 8px'),
    row('<p style="margin:14px 0 0;font:12px/1.5 Arial;color:#51606e">Cloudbarn Hosting, invoice CB-2026-12-0448</p>', 'padding:0 24px'),
  ].join('')),
  numbers: page('#fffdf5', [
    row('<p style="margin:0 0 16px;font:700 14px/1 Arial;color:#8a4a00">Plain Numbers</p><h1 style="margin:0 0 14px;font:700 26px/1.25 Arial;color:#1d1d1d">Raise your prices in January, not in June</h1><p style="margin:0 0 14px;font:16px/1.65 Arial;color:#2b2b2b">Clients expect a new price with a new year. In June it feels like a surprise, and surprises get discussed.</p><p style="margin:0 0 14px;font:16px/1.65 Arial;color:#2b2b2b">Say the new price, say the date, say thank you. Leave out these three sentences: "as you know, costs have gone up", "we hope you understand", and "please let us know if this is a problem".</p><p style="margin:0 0 20px;font:16px/1.65 Arial;color:#2b2b2b"><a target="_blank" rel="noopener noreferrer nofollow" href="https://plainnumbers.example/letter" style="color:#8a4a00;font-weight:700">Copy the letter</a></p>'),
    row('<p style="margin:14px 0;font:12px/1.5 Arial;color:#5e5e5e">Plain Numbers, every other Monday. <a target="_blank" rel="noopener noreferrer nofollow" href="https://plainnumbers.example/stop">Stop these letters</a></p>', 'border-top:1px solid #e6dcc3'),
  ].join('')),
  festival: page('#17233f', [
    row(img(1, 'A harbour at night under a yellow moon', 261)),
    row('<h1 style="margin:22px 0 10px;font:700 32px/1.15 Verdana,Arial;color:#f3d27a">Northlight Festival</h1><p style="margin:0 0 16px;font:16px/1.6 Verdana,Arial;color:#e9eefb">Sixty talks, four stages and one very long table. April 16 to 18, by the harbour.</p><p style="margin:0 0 24px"><a target="_blank" rel="noopener noreferrer nofollow" href="https://northlightfestival.example/programme" style="display:inline-block;background:#f3d27a;color:#17233f;font:700 15px/1 Verdana,Arial;padding:14px 22px;border-radius:24px;text-decoration:none">See the programme</a></p><p style="margin:0;font:12px/1.6 Verdana,Arial;color:#b9c5e2">Early tickets until December 31. <a target="_blank" rel="noopener noreferrer nofollow" href="https://northlightfestival.example/stop">Stop these letters</a></p>'),
  ].join('')),
  type: page('#f4e9dc', [
    row(img(1, 'The letters R, g, and and a in Orrin Text', 224)),
    row('<h1 style="margin:20px 0 10px;font:400 28px/1.2 Georgia,serif;color:#7a2e1f">Orrin Text</h1><p style="margin:0 0 14px;font:16px/1.65 Georgia,serif;color:#3a2a22">Orrin was drawn for posters. Orrin Text is for the small print under them: wider letters, more room, the same warm bones.</p><p style="margin:0;font:16px/1.65 Georgia,serif;color:#3a2a22">If you own the desktop licence, <a target="_blank" rel="noopener noreferrer nofollow" href="https://typehaus.example/orrin">the first weight is free</a>.</p>'),
  ].join('')),
};
