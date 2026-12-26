/** Lets the disk misbehave, or watches what is asked of it. Only for the time of `work`. */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

type Call = (...args: never[]) => unknown;
type Name = 'readdirSync' | 'rmSync' | 'renameSync' | 'openSync' | 'fsyncSync' | 'copyFileSync';
/** Each `change` gets the real function and gives back the one that stands in for it. */
export async function withDisk<T>(change: { [K in Name]?: (real: (typeof fs)[K]) => Call }, work: () => T | Promise<T>): Promise<T> {
  const all = fs as unknown as Record<string, Call>, before = Object.keys(change).map((name) => [name, all[name]!] as const);
  for (const [name, real] of before) all[name] = (change as unknown as Record<string, (real: Call) => Call>)[name]!(real);
  syncBuiltinESMExports();
  try { return await work(); }
  finally { for (const [name, real] of before) all[name] = real; syncBuiltinESMExports(); }
}
export const failing = (code: string) => Object.assign(new Error(code), { code });
