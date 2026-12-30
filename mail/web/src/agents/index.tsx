/** The agents of a person, in the settings: who has a key, for which mailboxes, what it may do, and what was done with it. */
import '../styles/later.css';
import { Fragment, useEffect, useRef, useState } from 'react';
import { Plus, Undo2 } from 'lucide-react';
import type { Mailbox } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { show } from '../lib/actions.ts';
import { ask } from '../lib/deeds.ts';
import { mail, toast, useMail } from '../lib/store.ts';
import { many } from '../lib/text.ts';
import { whenIn as whenIs } from '../lib/time.ts';
import { openDraft } from '../write/index.tsx';
import { Add } from './Add.tsx';
import { came } from '../setup/forms.ts';
import { linesOf, rightsOf, saysOf, type Agent, type Did, type Line } from './words.ts';
import './agents.css';

const NONE: Mailbox[] = [];
const whenIn = (at: number) => whenIs(at).replace(/^./, (letter) => letter.toUpperCase());
export function Agents() {
  const boxes = useMail((m) => m.me?.mailboxes) ?? NONE, managed = boxes.filter((one) => one.may === 'manage'), up = useMail((m) => m.line.up), [all, setAll] = useState<Agent[] | null>(null), [gmailApiAgents, setGmailApiAgents] = useState(true), [adding, setAdding] = useState(() => came('agent') !== undefined), [wrong, setWrong] = useState(''), [did, setDid] = useState(false), top = useRef<HTMLHeadingElement>(null);
  useEffect(() => { let mine = true; mail.call('agents').then(({ agents, gmailApiAgents: allowed }) => { if (mine) { setAll(agents); setGmailApiAgents(allowed); setWrong(''); } }, (error: unknown) => { if (!(error instanceof Trouble)) throw error; if (mine) setWrong(error.text); }); return () => { mine = false; }; }, [up]);
  const end = async (one: Agent) => { if (!await ask(mail.call('dropAgent', { at: { id: one.id } }))) return; setAll((now) => now?.filter((other) => other.id !== one.id) ?? null); top.current?.focus(); toast(`The key of ${one.name} has ended.`, { ms: 4000 }); };
  // Without a mailbox of their own there is nothing to give away. What was done stands there all the same, with its undo.
  const some = managed.length > 0 || Boolean(all?.length);
  return <section aria-labelledby="set-agents" hidden={!some && !did}><h2 id="set-agents" ref={top} tabIndex={-1}>Agents</h2>{some && <p className="quiet small-text">An assistant such as Claude Code, Codex or Cursor can help with your mail, with a key of its own. It never sends: when a mail is ready it asks you.</p>}
    {wrong && !all && <p className="quiet" role="status">{wrong}</p>}
    {all && all.length > 0 && <ul className="agent-list" aria-label="Agents with a key">{all.map((one) => <One key={one.id} agent={one} boxes={boxes} gmailApiAgents={gmailApiAgents} onEnd={() => end(one)} />)}</ul>}
    {managed.length > 0 && (managed.some((one) => gmailApiAgents || one.kind !== 'gmail') ? <button type="button" className="btn secondary" onClick={() => setAdding(true)}><Plus size={14} aria-hidden="true" />Add an agent</button> : <p className="quiet small-text">Agents are switched off for mailboxes connected through Google. Connect a mailbox with an app password, or ask the server owner.</p>)}
    <Log onSome={setDid} />
    {adding && <Add boxes={managed} gmailApiAgents={gmailApiAgents} onMade={(one) => setAll((now) => [...now ?? [], one])} onClose={() => setAdding(false)} />}</section>;
}

function One({ agent, boxes, gmailApiAgents, onEnd }: { agent: Agent; boxes: Mailbox[]; gmailApiAgents: boolean; onEnd: () => Promise<void> }) {
  const [asking, setAsking] = useState(false), names = agent.mailboxes.flatMap((id) => boxes.find((one) => one.id === id)?.name ?? []);
  const pausedGmail = !gmailApiAgents && agent.mailboxes.some((id) => boxes.find((one) => one.id === id)?.kind === 'gmail');
  return <li><div className="agent-line"><span className="grow"><strong className="ellipsis">{agent.name}</strong><span className="quiet">{rightsOf(agent.may)} in {names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? 'no mailbox'}.</span><span className="quiet small-text">{agent.usedAt ? `Used ${whenIs(agent.usedAt)}` : 'Not used yet'}</span>{pausedGmail && <span className="quiet small-text"> Access to mailboxes connected through Google is paused by the server owner.</span>}</span>
    {!asking && <button type="button" className="btn ghost small" aria-label={`End the key of ${agent.name}`} onClick={() => setAsking(true)}>End</button>}</div>
    {asking && <div className="notice" data-tone="blocked" role="alert"><p><strong>End the key of {agent.name}?</strong> It can do nothing here any more. Its drafts stay.</p><span className="set-row"><button type="button" className="btn ghost small" autoFocus onClick={() => setAsking(false)}>Keep it</button><button type="button" className="btn danger small" onClick={() => void onEnd()}>End it</button></span></div>}</li>;
}

/** What they did, the newest first. It is asked for when the settings open, and again after an undo. */
function Log({ onSome }: { onSome: (some: boolean) => void }) {
  const [did, setDid] = useState<Did[] | null>(null), [cursor, setCursor] = useState<string | null>(null), [busy, setBusy] = useState(false), [now, setNow] = useState(Date.now), top = useRef<HTMLHeadingElement>(null);
  const read = async (from: string | null) => { setBusy(true); const page = await mail.call('agentLog', { in: from ? { cursor: from } : {} }).catch((error: unknown) => { if (!(error instanceof Trouble)) throw error; return null; }); setBusy(false); if (!page) return; setDid((all) => (from ? [...all ?? [], ...page.did] : page.did)); setCursor(page.cursor); if (!from) onSome(page.did.length > 0); };
  useEffect(() => { void read(null); }, []);
  // The first hour that ends takes its button along, while somebody looks.
  const next = Math.min(...(did ?? []).flatMap(({ action }) => (action && !action.undone && action.until > now ? [action.until] : [])));
  useEffect(() => { if (next === Infinity) return; const clock = setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()) + 20); return () => clearTimeout(clock); }, [next, now]);
  if (!did?.length) return null;
  const undo = async (line: Line) => {
    const done = await ask(mail.call('undo', { at: { id: line.action!.id } }));
    if (!done) return;
    setDid((all) => all?.map((one) => (one.action?.id === line.action!.id ? { ...one, action: { ...one.action, undone: true } } : one)) ?? null);
    const stays = done.threads.filter((one) => !one.ok);
    top.current?.focus();
    toast(stays.length ? stays[0]!.text ?? 'A part of it stays as it is now.' : 'Undone.', { ms: 4000 });
  };
  return <div className="set-part agent-log" role="group" aria-labelledby="agents-did"><h3 className="set-title" id="agents-did" ref={top} tabIndex={-1}>What agents did</h3>
    <ul className="set-addresses">{linesOf(did).map((line) => <li key={line.id}><span className="grow"><strong>{line.agent}</strong> {saysOf(line)}{line.n > 1 && ` ${many(line.n, 'thread')}:`} <Threads line={line} />
      <span className="quiet small-text">{whenIn(line.at)}</span></span>
      {line.action?.undone ? <span className="quiet small-text">Undone</span> : line.action && line.action.until > now && <button type="button" className="btn ghost small" onClick={() => void undo(line)}><Undo2 size={13} aria-hidden="true" />Undo</button>}</li>)}</ul>
    {cursor && <button type="button" className="btn ghost small set-more" disabled={busy} aria-busy={busy} onClick={() => void read(cursor)}>Show more</button>}</div>;
}
/** The names of a few, each opens its thread. One that was put into no thread is opened itself. */
function Threads({ line }: { line: Line }) {
  const some = line.all.filter((one) => one.thread).slice(0, 3), rest = line.n - some.length;
  if (!line.thread && line.draft) return <button type="button" className="text-link" onClick={() => openDraft(line.draft!)}>Open it</button>;
  // The comma stays at the end of the line with the name before it.
  return <>{some.map((one, i) => <Fragment key={one.id}><span className="one"><button type="button" className="text-link" onClick={() => show(one.thread!, true)}>{one.subject || '(no subject)'}</button>{i < some.length - 1 && ','}</span>{i < some.length - 1 && ' '}</Fragment>)}{line.n > 1 && rest > 0 && ` and ${rest} more`}</>;
}
