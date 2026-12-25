/** Tasks, pages, files and events in Deft that come out of mail, what stands beside a thread, and Defty, who can not read mail yet. */
import { Refusal, type Deps, type Routes } from '../http.ts';
import { keepFile, makeEvent, makePage, makeTask } from './make.ts';
import { panel } from './panel.ts';
import { places } from './places.ts';
import { linkOf, linksWhere, SHOWN } from './rows.ts';
import { refresh } from './state.ts';

export { migrations } from './rows.ts';

export const routes = (deps: Deps): Routes<'deft'> => ({
  places: ({ who }) => places(deps, who),
  makeTask: ({ who, params, in: given }) => makeTask(deps, who, params.id, given),
  makePage: ({ who, params, in: given }) => makePage(deps, who, params.id, given),
  keepFile: ({ who, params, in: given }) => keepFile(deps, who, params.id, given),
  makeEvent: ({ who, params, in: given }) => makeEvent(deps, who, params.id, given),
  /** What is stored, at once. How each thing stands comes over the stream when it has changed. */
  links({ who, params }) {
    const made = linksWhere(deps, `l.thread = ? AND ${SHOWN} ORDER BY l.at DESC LIMIT 200`, params.id, who.person.id);
    refresh(deps, who, [...linksWhere(deps, "l.thread = ? AND l.state = 'asked' AND l.person = ?", params.id, who.person.id), ...made]);
    return { links: made.map(linkOf) };
  },
  panel: ({ who, params }) => panel(deps, who, params.id),
  askDefty() { throw new Refusal(409, 'no-defty', 'Defty can not read mail yet.', 'Open Defty in Deft and tell it what you need.'); },
});
