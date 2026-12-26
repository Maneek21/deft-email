/** The ends of a text, looked at from the ends. */

/** Two marks turn letters around whatever they are, so that `elpmaxe.knab` reads as an address. No language needs them. */
export const TURNED = /[\u202d\u202e]/g;
export const withoutTurns = (text: string): string => text.replace(TURNED, '');

/** Takes these signs, and spaces, off both ends. A pattern like `x+$` begins again at every sign and takes the square of the time; this looks at each sign once. */
export function strip(text: string, front: string, back = front): string {
  let from = 0, to = text.length;
  while (from < to && (front.includes(text[from]!) || /\s/.test(text[from]!))) from++;
  while (to > from && (back.includes(text[to - 1]!) || /\s/.test(text[to - 1]!))) to--;
  return text.slice(from, to);
}
/** Text out of a packet of fixed size: what is left of it is filled up with NUL. */
export function withoutNuls(text: string): string {
  let to = text.length;
  while (to > 0 && text.charCodeAt(to - 1) === 0) to--;
  return text.slice(0, to);
}

/** Letters that take no room. Some of them belong into words of some languages, so they are only taken out where words are looked at, never where they are shown. */
export const NO_ROOM = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]/g;
/** The front of a text that comes in pieces: each row of spaces is one space, letters without room are out, and only then it is cut. It reads no further than it must. */
export class Front {
  text = ''; readonly limit: number;
  constructor(limit: number) { this.limit = limit; }
  get full(): boolean { return this.text.length >= this.limit; }
  add(text: string): void {
    for (let at = 0; at < text.length && !this.full; at += 4096) {
      const piece = text.slice(at, at + 4096).replace(NO_ROOM, '').replace(/\s+/g, ' ');
      this.text += piece.startsWith(' ') && /\s$/.test(this.text.slice(-1)) ? piece.slice(1) : piece;
    }
  }
  /** What comes next stands on a line of its own. */
  line(): void { if (this.text && !this.text.endsWith('\n')) this.text += '\n'; }
}
