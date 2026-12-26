/**
 * The pictures that stand in the text of a draft, by the ids of their files. The page leaves these out of the list of its files, because the person sees them in the text, and whoever builds the mail leaves them out of what is attached.
 * Both ask this one function, so nothing goes along that stands in neither place. The name of a file among the words is only words, and one that only a style names is not seen while one writes: both stand in the list.
 */
export function picturesIn(html: string): Set<string> {
  const out = new Set<string>();
  // A tag with everything in it: what looks like one inside the value of another is none.
  if (html.includes('mail-file:')) for (const [tag] of html.matchAll(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g)) { const id = /^<img\s/i.test(tag) ? /\ssrc="mail-file:([\w.-]+)"/.exec(tag)?.[1] : undefined; if (id) out.add(id); }
  return out;
}
