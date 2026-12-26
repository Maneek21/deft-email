/** Sets of message numbers, kept short as ranges: 1:500,503,510:600. */
export type Uids = Set<number>;

export function pack(uids: Iterable<number>): string {
  const sorted = [...uids].sort((a, b) => a - b), out: string[] = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (sorted[j + 1] === sorted[j]! + 1) j++;
    out.push(i === j ? `${sorted[i]}` : `${sorted[i]}:${sorted[j]}`);
    i = j + 1;
  }
  return out.join(',');
}
export function unpack(ranges: string): Uids {
  const out: Uids = new Set();
  for (const range of ranges ? ranges.split(',') : []) {
    const [from, to = from] = range.split(':').map(Number) as [number, number?];
    for (let uid = from; uid <= to!; uid++) out.add(uid);
  }
  return out;
}
/** Pieces small enough for one command. */
export function pieces<T>(all: readonly T[], size = 200): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < all.length; i += size) out.push(all.slice(i, i + size));
  return out;
}
