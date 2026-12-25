/** Agents: their keys, their log, and the MCP endpoint (`export const mcp`, see Part in http.ts). Not built yet: a route without a handler answers 501. */
import type { Deps, Routes } from '../http.ts';

export const routes = (_deps: Deps): Routes<'agents'> => ({});
