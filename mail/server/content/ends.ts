/** The ends of a text, looked at from the ends. */

/** Two marks turn letters around whatever they are, so that `elpmaxe.knab` reads as an address. No language needs them. */
export const TURNED = /[\u202d\u202e]/g;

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
