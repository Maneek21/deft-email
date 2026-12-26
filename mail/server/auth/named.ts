/** The window on one's own computer uses this file before anything is installed, so it needs nothing but Node. */

/** Where the pages of a Deft let the browser ask, by their Content-Security-Policy: that is its API. */
export const namedBy = (policy: string | null): string[] => [...new Set((/(?:^|;)\s*connect-src ([^;]*)/.exec(policy ?? '')?.[1] ?? '').split(/\s+/).flatMap((one) => { const at = URL.parse(one); return at && /^https?:$/.test(at.protocol) ? [at.origin] : []; }))];
