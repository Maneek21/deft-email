/** What the open tabs of this browser know of each other. Each holds a few words for as long as it is open, and the browser itself takes them away when it is closed or has died. */
export type Tabs = { hold: (words: string) => () => void; held: () => Promise<string[]> };

const OURS = 'deft-email ';
/** Built on the locks of the browser. Null where it has none: then a tab counts as closed when nothing was heard of it for a while. */
export function tabsOf(locks: LockManager | undefined): Tabs | null {
  if (!locks?.query) return null;
  return {
    hold(words) {
      let free = () => {};
      const kept = new Promise<void>((go) => { free = go; });
      locks.request(OURS + words, () => kept).catch(() => {});
      return free;
    },
    held: async () => ((await locks.query()).held ?? []).flatMap(({ name = '' }) => (name.startsWith(OURS) ? [name.slice(OURS.length)] : [])),
  };
}
