/** Tasks, pages, files and events in Deft that come out of mail, what stands beside a thread, and Defty, who can not read mail yet. */
import { Refusal, type Deps, type Routes } from '../http.ts';
import { keepFile, makeEvent, makePage, makeTask } from './make.ts';
import { panel } from './panel.ts';
import { places } from './places.ts';
import { isFor, linkOf, linksFor } from './rows.ts';
import { refresh } from './state.ts';

export { migrations } from './rows.ts';

export const routes = (deps: Deps): Routes<'deft'> => ({
  places: ({ who, in: given }) => places(deps, who, given),
  makeTask: ({ who, params, in: given }) => makeTask(deps, who, params.id, given),
  makePage: ({ who, params, in: given }) => makePage(deps, who, params.id, given),
  keepFile: ({ who, params, in: given }) => keepFile(deps, who, params.id, given),
  makeEvent: ({ who, params, in: given }) => makeEvent(deps, who, params.id, given),
  /** What is stored and for this person, at once. How each thing stands, and what Deft shows them of the rest, comes over the stream when it is new. */
  links({ who, params }) {
    const me = who.person.id, all = linksFor(deps, me, 'l.thread = ? ORDER BY l.at DESC LIMIT 200', params.id);
    refresh(deps, who, all);
    return { links: all.filter((row) => isFor(row, me)).map((row) => linkOf(row, me)) };
  },
  panel: ({ who, params }) => panel(deps, who, params.id),
  askDefty() { throw new Refusal(409, 'no-defty', 'Defty can not read mail yet.', 'Open Defty in Deft and tell it what you need.'); },
});
