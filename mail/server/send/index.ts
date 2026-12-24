/** Drafts and everything that goes out. Not built yet: a route without a handler answers 501. */
import type { Deps, Routes } from '../http.ts';

export const routes = (_deps: Deps): Routes<'send'> => ({});
