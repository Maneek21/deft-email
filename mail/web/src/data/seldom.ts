/** The addresses of the server that are asked for now and then: by the settings, by a rule, by the automatic reply. From the moment this file is here they stand beside the others. */
import { routes, type Lines, type Seldom } from './routes.ts';

Object.assign(routes, {
  guess: 'POST /api/mailboxes/guess', connect: 'POST /api/mailboxes', connectFinish: 'POST /api/mailboxes/finish', reconnect: 'POST /api/mailboxes/:id/reconnect',
  changeMailbox: 'PATCH /api/mailboxes/:id', removeMailbox: 'DELETE /api/mailboxes/:id', addSendAs: 'POST /api/mailboxes/:id/send-as', dropSendAs: 'DELETE /api/mailboxes/:id/send-as/:email',
  makeLabel: 'POST /api/mailboxes/:id/labels', changeLabel: 'PATCH /api/labels/:id', dropLabel: 'DELETE /api/labels/:id', blocked: 'GET /api/mailboxes/:id/blocked',
  newReply: 'POST /api/replies', changeReply: 'PATCH /api/replies/:id', dropReply: 'DELETE /api/replies/:id',
  access: 'GET /api/mailboxes/:id/access', setAccess: 'PUT /api/mailboxes/:id/access',
  server: 'GET /api/server',
  devices: 'GET /api/me/devices', deviceKey: 'GET /api/me/devices/key', addDevice: 'POST /api/me/devices', changeDevice: 'PATCH /api/me/devices/:id', dropDevice: 'DELETE /api/me/devices/:id',
  agents: 'GET /api/agents', newAgent: 'POST /api/agents', dropAgent: 'DELETE /api/agents/:id', agentLog: 'GET /api/agents/log',
  rules: 'GET /api/mailboxes/:id/rules', tryRule: 'POST /api/mailboxes/:id/rules/try', newRule: 'POST /api/mailboxes/:id/rules', changeRule: 'PATCH /api/rules/:id', dropRule: 'DELETE /api/rules/:id', putBack: 'POST /api/threads/:id/put-back',
  away: 'GET /api/mailboxes/:id/away', setAway: 'PUT /api/mailboxes/:id/away',
} satisfies Lines<Seldom>);
