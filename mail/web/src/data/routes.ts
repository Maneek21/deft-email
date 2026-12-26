/**
 * The addresses of the server as the page needs them. The contract itself is `shared/api.ts`; it is not loaded here, as it
 * would bring its whole schema library into the first load. TypeScript holds this table against it, line by line.
 */
import type { z } from 'zod';
import type { Api } from '../../../shared/api.ts';

export type Name = keyof Api;
type Line<R> = R extends { method: infer M extends string; path: infer P extends string } ? `${M} ${P}` : never;
export type In<K extends Name> = Api[K] extends { in: infer S extends z.ZodType } ? z.input<S> : undefined;
export type Out<K extends Name> = Api[K]['out'] extends z.ZodType ? z.output<Api[K]['out']> : never;
type Names<P extends string> = P extends `${string}:${infer A}/${infer Rest}` ? A | Names<Rest> : P extends `${string}:${infer A}` ? A : never;
export type Places<K extends Name> = Record<Names<Api[K]['path']>, string>;

export const routes = {
  signInStart: 'POST /api/auth/start', signInFinish: 'POST /api/auth/finish', signOut: 'POST /api/auth/out',
  me: 'GET /api/me', settings: 'PATCH /api/me/settings', server: 'GET /api/server',
  devices: 'GET /api/me/devices', deviceKey: 'GET /api/me/devices/key', addDevice: 'POST /api/me/devices', changeDevice: 'PATCH /api/me/devices/:id', dropDevice: 'DELETE /api/me/devices/:id',

  guess: 'POST /api/mailboxes/guess', connect: 'POST /api/mailboxes', connectFinish: 'POST /api/mailboxes/finish', reconnect: 'POST /api/mailboxes/:id/reconnect',
  changeMailbox: 'PATCH /api/mailboxes/:id', removeMailbox: 'DELETE /api/mailboxes/:id', addSendAs: 'POST /api/mailboxes/:id/send-as', dropSendAs: 'DELETE /api/mailboxes/:id/send-as/:email',
  makeLabel: 'POST /api/mailboxes/:id/labels', changeLabel: 'PATCH /api/labels/:id', dropLabel: 'DELETE /api/labels/:id', checkNow: 'POST /api/mailboxes/:id/check',

  threads: 'GET /api/threads', thread: 'GET /api/threads/:id', threadsById: 'POST /api/threads/read', act: 'POST /api/actions', undo: 'POST /api/actions/:id/undo',
  block: 'POST /api/mailboxes/:id/blocked', blocked: 'GET /api/mailboxes/:id/blocked', search: 'GET /api/search', people: 'GET /api/people',

  drafts: 'GET /api/drafts', newDraft: 'POST /api/drafts', saveDraft: 'PUT /api/drafts/:id', dropDraft: 'DELETE /api/drafts/:id', notNow: 'POST /api/drafts/:id/not-now', send: 'POST /api/drafts/:id/send',
  outgoing: 'GET /api/outgoing', takeBack: 'POST /api/outgoing/:id/take-back', hour: 'POST /api/outgoing/:id/hour', settle: 'POST /api/outgoing/:id/settle', addFile: 'POST /api/drafts/:id/files', draftFile: 'GET /api/drafts/:id/files/:file',

  rules: 'GET /api/mailboxes/:id/rules', tryRule: 'POST /api/mailboxes/:id/rules/try', newRule: 'POST /api/mailboxes/:id/rules', changeRule: 'PATCH /api/rules/:id', dropRule: 'DELETE /api/rules/:id', putBack: 'POST /api/threads/:id/put-back',
  away: 'GET /api/mailboxes/:id/away', setAway: 'PUT /api/mailboxes/:id/away',

  replies: 'GET /api/replies', newReply: 'POST /api/replies', changeReply: 'PATCH /api/replies/:id', dropReply: 'DELETE /api/replies/:id',

  file: 'GET /api/messages/:id/files/:file', message: 'GET /api/messages/:id', addresses: 'POST /api/messages/:id/addresses', source: 'GET /api/messages/:id/source', signed: 'GET /api/signed/:what',
  unsubscribe: 'POST /api/messages/:id/unsubscribe', answerInvite: 'POST /api/messages/:id/invite',

  places: 'GET /api/deft/places', makeTask: 'POST /api/threads/:id/task', makePage: 'POST /api/threads/:id/page', keepFile: 'POST /api/threads/:id/file', makeEvent: 'POST /api/threads/:id/event',
  links: 'GET /api/threads/:id/links', panel: 'GET /api/threads/:id/panel', askDefty: 'POST /api/threads/:id/defty',

  notes: 'GET /api/threads/:id/notes', addNote: 'POST /api/threads/:id/notes', access: 'GET /api/mailboxes/:id/access', setAccess: 'PUT /api/mailboxes/:id/access', writing: 'POST /api/threads/:id/writing',

  agents: 'GET /api/agents', newAgent: 'POST /api/agents', dropAgent: 'DELETE /api/agents/:id', agentLog: 'GET /api/agents/log', events: 'GET /api/events',
} as const satisfies { [K in Name]: Line<Api[K]> };
