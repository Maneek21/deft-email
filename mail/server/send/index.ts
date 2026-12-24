/** Drafts and everything that goes out. What is missing here answers 501. */
import type { Deps, Routes } from '../http.ts';
import { dropDraft, drafts, newDraft, saveDraft } from './drafts.ts';
import { outgoing, send, settle, takeBack } from './outgoing.ts';

export { start } from './dispatch.ts';
export { onTheirWay } from './outgoing.ts';

export const routes = (deps: Deps): Routes<'send'> => ({
  drafts: ({ who }) => ({ drafts: drafts(deps, who) }),
  newDraft: ({ who, in: given }) => newDraft(deps, who, given),
  saveDraft: ({ who, params, in: given }) => saveDraft(deps, who, params.id, given),
  dropDraft({ params }) { dropDraft(deps, params.id); return { ok: true }; },
  send: ({ who, params, in: pressed }) => send(deps, who, params.id, pressed),
  outgoing: ({ who }) => ({ outgoing: outgoing(deps, who) }),
  takeBack: ({ params }) => takeBack(deps, params.id),
  settle: ({ params, in: given }) => settle(deps, params.id, given),
});
