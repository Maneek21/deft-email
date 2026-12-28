/** The editor and what can stand in its place: two versions to choose from, or a mail that is on its way. In a thread it stands at its foot, for a new message in place of the thread. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { AlertCircle, Archive, Bell, ChevronDown, Clock, ImagePlus, MessageSquareText, Paperclip, Send, Trash2, X } from 'lucide-react';
import { nameOutside } from '../../../shared/outside.ts';
import { bareSubject } from '../../../shared/subject.ts';
import type { Address, Attachment, Remind, Reply, Thread } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import { addFiles, cancelFile } from '../data/upload.ts';
import type { Body, Writing as Draft } from '../data/versions.ts';
import type { Upload } from '../data/uploads.ts';
import { goTo } from '../lib/actions.ts';
import { editor } from '../lib/back.ts';
import { MOD, openCommands, type Command } from '../lib/commands.ts';
import { get, mail, maySort, sends, set, toast, useApp, useMail } from '../lib/store.ts';
import { firstName, many, nameOf } from '../lib/text.ts';
import { clock, dayDiff, when, whenIn } from '../lib/time.ts';
import { Slash, type Typed } from '../replies/Slash.tsx';
import { forBox, kept, ready } from '../replies/words.ts';
import '../replies/replies.css';
import { IconButton, MenuButton, usePhone, type MenuItem } from '../ui/bits.tsx';
import { DeftyMark } from '../ui/Dialog.tsx';
import { NotNow } from '../agents/asks.tsx';
import { isAddress, newOnes, readList, withAddress } from './address.ts';
import { Attached } from './Attached.tsx';
import { countPeople, MANY_PEOPLE, stops, tooBig, type Stop } from './check.ts';
import { goes, sendDraft } from './going.ts';
import { forEditor } from './clean.ts';
import { closeWriting, discard, isBlank } from './away.ts';
import { answer, turnInto } from './answer.ts';
import { begins } from './index.tsx';
import { Named, People } from './People.tsx';
import { Quoted } from './Quoted.tsx';
import { LinkForm, RichText, Tools, type Rich, type Tool } from './RichText.tsx';
import { Choose, OnItsWay, Waits } from './Underway.tsx';
import './write.css';

begins.answer = answer;
const TITLES = { reply: 'Reply', all: 'Reply all', forward: 'Forward', new: 'New message' };
/** After the last key, and at the latest a second after the first one: whoever writes without a pause is saved each second. */
const PAUSE = 400, LONGEST = 1000;
/** For so long after an assistant has changed the words before somebody’s eyes, a press of Send was meant for the ones before. */
const MOMENT = 2000;

/** It is shown while `writing` in the store is set. */
export function Writing({ draft: id, thread: drawn }: { draft: string; thread: Thread | null }) {
  // On a slow machine the thread before this one is still drawn for a moment. An answer goes by its own.
  const thread = useMail((m) => { const its = m.drafts.all.get(id)?.body.thread; return its && drawn && drawn.id !== its ? m.threads.get(its) ?? drawn : drawn; });
  const one = useMail((m) => m.drafts.all.get(id)), was = useRef(false), waits = useMail((m) => m.sending(id)), out = useMail((m) => m.outgoing.get(id) ?? (m.drafts.all.has(id) ? undefined : [...m.outgoing.values()].find((x) => !x.closed && m.drafts.all.every(id).includes(x.draft)))), gone = !one, [both, setBoth] = useState(() => mail.drafts.twins(id).length > 0);
  // It has left while somebody looked at it: a mail without a thread is shown where it is now, and one in a thread stands there. When nothing is left of it, nothing stays open.
  useEffect(() => {
    if (!gone || out?.id === id) return;
    if (out) set({ writing: out.thread ? null : out.id }); else closeWriting();
    if (!was.current) return;
    was.current = false;
    // It was open here, and nobody pressed anything here. That it was sent can be told a moment after it went from the drafts.
    const sent = () => [...mail.outgoing.values()].some((x) => mail.drafts.all.every(id).includes(x.draft)), say = () => { toast(sent() ? 'This draft was sent from another place.' : 'This draft was deleted in another place.'); };
    if (sent()) say(); else setTimeout(() => { if (mail.phase === 'in' && !mail.drafts.all.has(id)) say(); }, 700);
  }, [gone, out, id]);
  useEffect(() => { if (one) was.current = !waits; }, [one, waits]);
  // Whatever stands here now, the editor or what is in its place: the next key is for that, and what was typed before is in the draft.
  useLayoutEffect(() => { begins.ahead = null; }, [id]);
  if (!one) return out ? <OnItsWay out={out} /> : null;
  if (waits) return <Waits key={id} one={one} waits={waits} />;
  if (both && mail.drafts.twins(id).length) return <Choose id={id} />;
  // The place in the page stays when the draft gets another name: the server gives it one, or another tab has written in it too.
  return <Editor key={mail.drafts.seat(id)} id={id} one={one} thread={thread} onBoth={() => setBoth(true)} />;
}

type Line = 'to' | 'cc' | 'bcc';
const LINES: Line[] = ['to', 'cc', 'bcc'];
const NO_STOP = { id: 'two', text: 'This draft was also changed somewhere else.', anyway: false } as const;
type Changed = { id: 'changed' | 'lacks'; text: string; anyway: false };
function Editor({ id, one, thread, onBoth }: { id: string; one: Draft; thread: Thread | null; onBoth: () => void }) {
  const phone = usePhone(), state = useMail((m) => m.drafts.state(id)), two = useMail((m) => m.drafts.twins(id).length > 0), box = useMail((m) => m.mailbox(one.body.mailbox)), boxes = useMail((m) => m.me?.mailboxes);
  const { to = [], cc = [], bcc = [], files = [], subject = '', signature = true, quote = true, mode, html = '', from = '', answers = null, remind = null } = one.body, fresh = useApp((s) => s.alone) || !one.body.thread;
  /** An answer that was begun before the text of its mail was here lacks what it answers, and whom it goes to. */
  const lacks = mode !== 'new' && !answers && !one.draft?.writtenBy && !one.author && one.body.thread, comes = Boolean(lacks && thread?.id === lacks && thread.messages.length);
  /** What was typed before this editor was here stands in it already, and the next letter goes on with it: in the text, or in the line To. */
  const [early] = useState(() => (begins.ahead?.key === one.key ? begins.ahead : null)), ahead = early !== null && !early.to, /** An address that is not finished goes on in the field, and is no chip before it is. */ [half] = useState(() => (early?.to ? early.text : '')), /** The keyboard goes to the text, and not to the line To. */ inText = Boolean((to.length && !early?.to) || lacks || ahead), [late, setLate] = useState(false);
  /** The server has no such thread any more, and takes no answer to a mail that is not there. The words can still go. */
  const orphan = useMail((m) => { const its = one.body.thread; return Boolean(its && !m.book.row(its) && m.missing.get(its)?.status === 404); });
  /** The answered thread leaves the inbox with this mail: whether it can, and whether Send does it by itself. The other of the two is there for one time. */
  const canArchive = useMail((m) => { const its = one.body.thread, row = its && (mode === 'reply' || mode === 'all') ? m.book.row(its) : undefined; return Boolean(row && maySort(row.id, m) && row.places.some((place) => place === 'inbox' || place === 'snoozed')); }), archives = useMail((m) => Boolean(m.me?.settings.archive)) && canArchive;
  const [says, once] = archives ? ['Send and archive', 'Send, keep in the inbox'] : ['Send', 'Send and archive'];
  const section = useRef<HTMLElement>(null), rich = useRef<Rich>(null!), pick = useRef<HTMLInputElement>(null), pickPicture = useRef<HTMLInputElement>(null), later = useRef<HTMLButtonElement>(null), bell = useRef<HTMLSpanElement>(null);
  const [typing, setTyping] = useState(false), [marks, setMarks] = useState(''), [link, setLink] = useState<string | null>(null), [drop, setDrop] = useState(false), [stop, setStop] = useState<Stop | typeof NO_STOP | Changed | null>(null);
  const [full, setFull] = useState(fresh || mode === 'forward' || !to.length), [copies, setCopies] = useState(cc.length + bcc.length > 0), [blind, setBlind] = useState(bcc.length > 0), [focus, setFocus] = useState<{ line: Line; n: number }>({ line: 'to', n: inText ? 0 : 1 }), focusOn = (line: Line) => setFocus(({ n }) => ({ line, n: n + 1 })), [bad, setBad] = useState<{ line: Line; text: string } | null>(null);
  /** The assistant that wrote it, also when the person has gone on with it since. It chose the names, the subject and the files, so all of them stand there whole. */
  const by = one.draft?.writtenBy ?? one.author ?? null, whole = by !== null;
  // A line that somebody stands in is always there, whoever put them in. It stays when the last one is taken out.
  const showCc = copies || cc.length > 0, showBcc = blind || bcc.length > 0;
  useEffect(() => { if (showCc) setCopies(true); if (showBcc) setBlind(true); }, [showCc, showBcc]);
  // An answer has the subject of its thread, and that stands above. One that has another says so: another mail program can have given it that.
  const about = useMail((m) => (one.body.thread ? m.threads.get(one.body.thread)?.subject ?? m.book.row(one.body.thread)?.subject : undefined)), other = about !== undefined && bareSubject(subject) !== bareSubject(about), [titled, setTitled] = useState(false);
  useEffect(() => { if (other) setTitled(true); }, [other]);

  // ── What is written ──
  const mine = useRef(html), dirty = useRef(0), timer = useRef<ReturnType<typeof setTimeout>>(undefined), typed = useRef(new Set<() => void>());
  /** The name the draft has now, for what began under another one. */
  const here = useRef(id);
  here.current = id;
  /** What was passed with "Send anyway". Anything that changes is asked about again. */
  const accepted = useRef(new Set<string>()), turned = useRef(false), /** The hour that was chosen for it, once something stood in the way: it still goes then, also when this closes and opens again. */ [hour, turnHour] = useState(() => mail.hours.get(one.key) ?? null), setHour = (at: number | null) => { if (at === null) mail.hours.delete(one.key); else mail.hours.set(one.key, at); turnHour(at); };
  const write = (change: Partial<Body>) => { setStop(null); setBad(null); accepted.current.clear(); if (change.to || change.cc || change.bcc) mail.counted.delete(id); mail.drafts.write(id, change); };
  const keep = useCallback(() => {
    clearTimeout(timer.current);
    if (!dirty.current || !rich.current) return;
    dirty.current = 0; setTyping(false);
    const now = mail.uploads.named(rich.current.html());
    if (now === mail.uploads.named(mine.current) || !mail.drafts.all.has(here.current)) return;
    mine.current = now;
    mail.drafts.write(here.current, { html: now });
  }, []);
  /** Letters that stand in a line of people and are no chip yet count too: taken in before anything is sent or closed. */
  const takeIn = useCallback(() => typed.current.forEach((take) => take()), []);
  /** Runs with every key, so it does next to nothing. */
  const onType = useCallback(() => {
    if (!dirty.current) {
      dirty.current = performance.now(); setTyping(true); setStop(null); accepted.current.clear();
      // From the first letter on it is not saved, so that a version from somewhere else cannot take its place.
      if (mail.drafts.all.has(here.current)) mail.drafts.write(here.current, {});
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(keep, Math.max(0, Math.min(PAUSE, dirty.current + LONGEST - performance.now())));
  }, [keep]);
  // An answer was asked for, and no new message (that one says where its letters go, `to`). What it would have been needs the mail, and there is another one already.
  useEffect(() => { if (early && early.to === undefined && mode === 'new') toast('The mail is not here yet, so this is a message of its own.'); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // What was typed before there was an editor went in as it was. Nobody stands there twice, also when the page was loaded anew since.
  useLayoutEffect(() => { if (!to.length || (!early && one.draft?.writtenBy)) return; const at = half ? to.findLastIndex((x) => x.email === half.trim()) : -1, now = newOnes(early?.to ? to.filter((_, i) => i !== at).flatMap((x) => (x.name || isAddress(x.email) ? [x] : readList(x.email))) : to, []); if (JSON.stringify(now) !== JSON.stringify(to)) mail.drafts.write(id, { to: now }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Mostly it comes at once, and then nothing has to be said.
  useEffect(() => { const clock = setTimeout(() => setLate(true), 700); return () => clearTimeout(clock); }, []);
  // With the text comes the rest. Whoever was added by hand stays.
  useLayoutEffect(() => { if (!comes || mode === 'new') return; keep(); turnInto(id, mode, thread!); setStop(null); if (mode !== 'forward' && !section.current?.querySelector('.composer-fields')?.contains(document.activeElement)) setFull(fresh); }, [comes]); // eslint-disable-line react-hooks/exhaustive-deps
  // Only an assistant changes a draft and leaves it its own (`edited`). When it does so before the eyes of the person, they hear it, and what they press in that moment was meant for the words before.
  const seen = useRef(one.draft), came = useRef(-Infinity), unsaid = useRef(false), [changed, setChanged] = useState<number | null>(null), isNews = (now: Draft['draft']) => Boolean(now?.writtenBy && !now.edited && seen.current && now.revision > seen.current.revision);
  useLayoutEffect(() => { if (isNews(one.draft)) { came.current = performance.now(); unsaid.current = true; setChanged(Date.now()); setStop(null); accepted.current.clear(); } seen.current = one.draft; }, [one.draft]); // eslint-disable-line react-hooks/exhaustive-deps
  // In a long draft of an assistant all of it moves (`data-whole`), and what stops the mail can stand far below what is read.
  useLayoutEffect(() => { if (stop) section.current?.querySelector('.stop')?.scrollIntoView({ block: 'nearest' }); }, [stop]);
  // The same draft was changed in another place, and nothing here waits to be saved.
  useEffect(() => { if (!dirty.current && html !== mail.uploads.named(mine.current)) { mine.current = html; rich.current.set(html); } }, [html]);
  // Together with the page: who types right after the press writes here, and not on the keys of the list.
  useLayoutEffect(() => { if (inText) rich.current.focus(mode === 'forward' && !lacks && !ahead ? undefined : 'end'); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Nothing is lost when the page is put away.
    const away = () => { if (document.visibilityState === 'hidden') { takeIn(); keep(); mail.leaveWords(); } }, gone = () => { takeIn(); keep(); mail.leaveWords(); };
    // Asked before anybody counts what is only in this page.
    document.addEventListener('visibilitychange', away); addEventListener('pagehide', gone); addEventListener('beforeunload', gone, true);
    const done = mail.field(() => { takeIn(); keep(); });
    return () => {
      done();
      document.removeEventListener('visibilitychange', away); removeEventListener('pagehide', gone); removeEventListener('beforeunload', gone, true);
      // An answer that was begun and left without a word is not a draft.
      const id = here.current, last = mail.drafts.all.get(id);
      if (last && isBlank(last) && get().writing !== id && !goes.has(id) && !mail.sending(id)) mail.drafts.drop(id);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // What is still in the field is taken out of it before the field goes.
  const leaving = useCallback((el: HTMLElement | null) => { section.current = el; return () => { takeIn(); keep(); }; }, [keep, takeIn]);

  // Colleagues see that somebody writes here. It ends by itself. When one of these is lost the next one says it again, and only a clear no ends them.
  const shared = box?.shared && one.body.thread;
  useEffect(() => {
    if (!shared) return;
    const say = (on: boolean) => mail.call('writing', { at: { id: shared }, in: { on } }).catch((error: unknown) => { if (error instanceof Trouble && !error.passing) clearInterval(clock_); });
    const clock_ = setInterval(() => void say(true), 5000);
    void say(true);
    return () => { clearInterval(clock_); void say(false); };
  }, [shared]);

  // ── Files ──
  const attach = (list: FileList | File[] | null) => { const all = [...list ?? []]; if (all.length) { addFiles(mail.uploads, id, all); setStop(null); } };
  const picture = (list: FileList | File[] | null) => {
    const all = [...list ?? []], ids = addFiles(mail.uploads, id, all, true);
    rich.current.show(ids.flatMap((up_, i) => { const url = mail.uploads.urls.get(up_); return url ? [{ id: up_, name: all[i]!.name, url }] : []; }));
  };
  /** A long mail that is passed on whole (`ORIGINAL` at the server) holds all of its files, so it goes with the first of them that is taken out. */
  const without = (file: Attachment) => { const theirs = thread?.messages.find((x) => x.id === answers)?.files ?? one.start?.files ?? []; return files.filter((x) => x !== file && !(x.id === 'original' && theirs.some((y) => y.id === file.id))); };
  const cancel = (up_: Upload) => { cancelFile(mail.uploads, up_.id); if (up_.inline) rich.current.takeOut(up_.id); };
  const take = (event: React.DragEvent) => {
    const items = [...event.dataTransfer.items].filter((item) => item.kind === 'file'), folders = items.filter((item) => item.webkitGetAsEntry?.()?.isDirectory);
    setDrop(false);
    if (!items.length) return;
    event.preventDefault();
    if (folders.length) toast('A folder cannot go into a mail.', { fix: 'Pack it into a zip file first.' });
    attach(items.filter((item) => !folders.includes(item)).flatMap((item) => item.getAsFile() ?? []));
  };

  // ── Links ──
  const startLink = () => { if (link !== null) return setLink(null); setLink(rich.current.link() ?? ''); };
  const endLink = (typed: string | null) => {
    setLink(null);
    if (typed === null) rich.current.focus(); else rich.current.setLink(typed);
  };
  const run = (tool: Tool) => { if (tool === 'link') startLink(); else rich.current.run(tool); };

  // ── Saved replies ──
  const all = useMail((m) => m.replies), replies = useMemo(() => forBox(all, one.body.mailbox), [all, one.body.mailbox]), [typed_, setTyped] = useState<Typed | null>(null), [shut, setShut] = useState(false), slashKeys = useRef<((key: string) => boolean) | null>(null);
  useEffect(() => { void mail.askReplies(); }, []);
  // Put away with Escape, it stays away until the next "/".
  const onSlash = useCallback((typed: Typed | null) => { setTyped(typed); if (!typed) setShut(false); }, []), field = useCallback(() => section.current?.querySelector<HTMLElement>('[data-editor]') ?? null, []);
  const call = (reply: Reply, slash = false) => {
    // Who it goes to may still stand there as letters.
    takeIn(); setTyped(null);
    rich.current.insert(ready(reply.html, mail.drafts.all.get(here.current)?.body.to ?? [], (picture) => addFiles(mail.uploads, here.current, [picture], true)[0]!), slash);
  };
  const saveReply = async () => {
    const { html: words, lost } = await kept(rich.current.taken(), async (file) => mail.uploads.bytes.get(await mail.draftPicture(here.current, file) ?? '') ?? null);
    if (words) set({ overlay: { kind: 'save-reply', html: words, lost, box: one.body.mailbox } }); else toast('There is nothing to save yet.', { fix: 'Write something first.' });
  };
  const beside = (...tools: string[]) => tools.map((tool) => section.current?.querySelector(`[data-tool="${tool}"]`)).find((el) => el?.getClientRects().length)?.getBoundingClientRect() ?? null;
  const openReplies = () => set({ overlay: { kind: 'replies', anchor: beside('replies', 'more'), box: one.body.mailbox, run: call, keep: () => void saveReply() } });

  // ── Nobody answers ──
  const pickRemind = () => set({ overlay: { kind: 'if-nobody', anchor: bell.current?.getBoundingClientRect() ?? null, on: remind, run: (when) => write({ remind: when }) } });

  // ── Going ──
  /** `since`: when the person saw the mail that they send, if that was before this press. `other`: it goes the other way this one time, with the thread archived or left where it is. */
  const go = (at = hour ?? undefined, since = performance.now() - MOMENT, other = false) => {
    setHour(at ?? null);
    if (at && at <= Date.now()) { setHour(null); return setStop({ id: 'changed', text: 'Not sent. The hour you chose has passed. Choose another one, or press Send again and it goes now.', anyway: false }); }
    // Later than that they can have been somewhere else all the while. So it is said once in any case.
    const justNow = came.current > since || isNews(mail.drafts.all.get(id)?.draft ?? null);
    if (justNow || unsaid.current) { unsaid.current = false; return setStop({ id: 'changed', text: `Not sent. ${by} has changed this draft ${justNow ? 'just now' : 'since you opened it'}. Read it, then press Send again.`, anyway: false }); }
    takeIn(); keep();
    if (lacks && !orphan) return setStop({ id: 'lacks', text: `The mail you ${mode === 'forward' ? 'forward' : 'answer'} is not here yet. Send this when it is.`, anyway: false });
    turned.current = other;
    if (orphan) mail.drafts.write(id, { mode: 'new', thread: null, answers: null, files: files.filter((file) => !one.start?.files?.some((x) => x.id === file.id)) });
    const now = mail.drafts.all.get(id);
    if (!now) return;
    if (mail.drafts.twins(id).length) return setStop(NO_STOP);
    const uploads = mail.uploads.of(id), writer = one.body.thread ? [...mail.writers.get(one.body.thread) ?? []].find((who) => who !== mail.me?.person.id) : undefined, known = writer && mail.person(writer);
    const all = stops({
      mode, to: now.body.to ?? [], cc: now.body.cc ?? [], bcc: now.body.bcc ?? [], subject: now.body.subject ?? '', text: rich.current.words(), files: (now.body.files ?? []).length + uploads.length, thread: thread?.messages ?? [], whole,
      mine: [...(boxes ?? []).flatMap((x) => [x.email, ...x.sendAs.map((y) => y.email)]), mail.me?.person.email ?? ''], writer: known ? firstName(known) : null, mayHaveGone: now.mayHaveGone, failed: uploads.find((x) => x.state === 'failed')?.name ?? null,
      bytes: weigh(now.body, uploads), largest: mail.mailbox(now.body.mailbox)?.largest ?? null, counted: mail.counted.get(id) ?? null, remindAt: now.body.remind && 'at' in now.body.remind ? now.body.remind.at : null, goesAt: at ?? Date.now(),
    }), count = mail.counted.get(id) ?? countPeople(now.body);
    const first = all.find((x) => !x.anyway || !accepted.current.has(x.id)) ?? null;
    // What the page said under the answer is what goes, also when the text of the answered mail is there again by then.
    if (!first && quote && mode !== 'forward' && thread?.messages.some((x) => x.id === answers && x.missing)) mail.drafts.write(id, { quote: false });
    if (!first) { setHour(null); return void sendDraft(id, { sure: now.mayHaveGone !== null, ...(at ? { goAt: at } : {}), ...(count > MANY_PEOPLE ? { people: count } : {}), archive: canArchive && archives !== other }); }
    setStop(first);
    if (first.id !== 'nobody' && first.id !== 'wrong') return;
    // Said at the line where it is wrong, too.
    const line = (first.id === 'wrong' && LINES.find((x) => (now.body[x] ?? []).some((one) => !isAddress(one.email)))) || 'to';
    setFull(true); if (line === 'cc') setCopies(true); if (line === 'bcc') setBlind(true);
    setBad({ line, text: first.text }); focusOn(line);
  };
  const copyTo = (line: 'cc' | 'bcc') => { setFull(true); if (line === 'cc') setCopies(true); else setBlind(true); focusOn(line); };
  const anyway = () => { if (stop && stop.id !== 'two') accepted.current.add(stop.id); go(undefined, undefined, turned.current); };
  const pickTime = () => { const since = performance.now() - MOMENT; set({ overlay: { kind: 'later', title: 'Send later', verb: 'Send', anchor: later.current!.getBoundingClientRect(), run: (at) => go(at, since), ...(canArchive ? { once: { label: once, icon: archives ? Send : Archive, run: () => go(undefined, since, true) } } : {}) } }); };
  // The keyboard goes back in the same step: what is opened right after this keeps it.
  const close = () => { takeIn(); keep(); flushSync(closeWriting); if (!get().writing) ['[data-thread-scroll]', `.row[data-row="${CSS.escape(id)}"] [data-main]`, '.row[data-current="true"] [data-main]', '.row [data-main][tabindex="0"]'].map((what) => document.querySelector<HTMLElement>(what)).find(Boolean)?.focus(); };
  // Escape and the way back of a phone come here too, wherever the keyboard is.
  const leave = useRef(close);
  leave.current = close;
  const offers = useRef<() => Command[]>(() => []);
  offers.current = () => [
    { id: 'write-link', name: 'Add a link', keys: [], group: 'Write', run: startLink }, ...(canArchive ? [{ id: 'write-once', name: once, keys: [], group: 'Write', run: () => go(undefined, undefined, true) } as Command] : []), { id: 'send-later', name: 'Send later', keys: ['mod+shift+Enter'], group: 'Write', run: pickTime }, { id: 'write-remind', name: 'Remind me if nobody answers', keys: [], group: 'Write', run: pickRemind },
    ...replies.map((reply): Command => ({ id: `reply-${reply.id}`, name: reply.name, note: 'Saved reply', keys: [], group: 'Write', run: () => call(reply) })), { id: 'save-reply', name: 'Save as reply', keys: [], group: 'Write', run: () => void saveReply() },
  ];
  useLayoutEffect(() => { editor.close = () => leave.current(); editor.commands = () => offers.current(); editor.put = (text) => rich.current.put(text); return () => { editor.close = editor.commands = editor.put = null; }; }, []);
  const keys = (event: React.KeyboardEvent) => {
    const mod = event.metaKey || event.ctrlKey, on = (what: () => void) => { event.preventDefault(); event.stopPropagation(); what(); };
    if (event.nativeEvent.isComposing) return;
    const line = mod && event.shiftKey && ({ c: 'cc', b: 'bcc' } as const)[event.key.toLowerCase()];
    if (line) on(() => copyTo(line));
    else if (mod && event.key === 'Enter') on(event.repeat ? () => {} : event.shiftKey ? pickTime : () => go());
    else if (mod && event.key.toLowerCase() === 'k' && (event.target as HTMLElement).closest('[data-editor]')) on(rich.current.marked() ? startLink : openCommands);
    else if (event.key === 'Escape' && !event.defaultPrevented) on(stop && (event.target as HTMLElement).closest('.stop') ? () => { setStop(null); rich.current.focus(); } : close);
  };

  /** A button that goes with its own press leaves the keyboard on the text, and not on nothing. */
  const leaves = (run: () => void) => { const held = document.activeElement?.matches(':focus-visible') && section.current?.contains(document.activeElement); flushSync(run); if (held && !section.current?.contains(document.activeElement)) rich.current.focus(); };

  // ── What is seen ──
  // Said while there is still time to take something out, and not only when Send is pressed.
  const uploads = useMail((m) => m.uploads.of(id).map((x) => x.size).join()), big = tooBig(weigh(one.body, uploads ? uploads.split(',').map((size) => ({ size: Number(size) })) : []), box?.largest ?? null);
  const senders = (fresh ? (boxes ?? []).filter(sends) : box ? [box] : []).flatMap((x) => x.sendAs.map((address) => ({ mailbox: x.id, name: address.name, email: address.email }))), sender = `${one.body.mailbox} ${from}`;
  const saved = one.draft?.savedAt, words = typing || state === 'saving' ? (isBlank(one) && !typing ? '' : 'Saving') : state === 'saved' ? (saved && !isBlank(one) ? `Saved ${dayDiff(saved) === 0 ? clock(saved) : when(saved)}` : '') : state === 'here' ? 'Saved on this device' : 'Not saved', wrong = state === 'not' && !typing;
  const savedLine = <span className="saved" data-wrong={wrong || undefined}>{words}</span>;
  const names = (all: Address[]) => (all.length > 3 ? `${all.slice(0, 2).map(firstName).join(', ')} and ${all.length - 2} more` : all.map(nameOf).join(', ')), as = box?.shared && box.names && box.names !== 'address' ? ` as ${nameOutside(box, '', mail.me?.person.name ?? '')}` : '', short = box && (box.shared || box.sendAs.length > 1) ? `, from ${box.shared ? `${from.split('@')[0]}@${as}` : from}` : '';
  const several = to.length + cc.length + bcc.length, line = (all: Address[]) => (whole ? all.map((x, i) => <span key={x.email}>{i > 0 && ', '}<Named one={x} /></span>) : names(all));
  const who = <button type="button" className="who-line" data-whole={whole || undefined} data-tip="Change who gets this" onClick={() => { setCopies(cc.length + bcc.length > 0); setBlind(bcc.length > 0); focusOn('to'); setFull(true); }}><span className="quiet">to</span> {line(to)}{cc.length > 0 && <><span className="quiet">, cc</span> {line(cc)}</>}{bcc.length > 0 && <><span className="quiet">, bcc</span> {line(bcc)}</>}{whole && several > 3 && <span className="quiet">, {several} people</span>}{short && <span className="quiet">{short}</span>}<span className="sr-only">. Change</span></button>;
  const kinds = (): MenuItem[] => (['reply', 'all', 'forward'] as const).map((kind) => ({ label: TITLES[kind], on: mode === kind, run: () => { if (kind === mode || !thread) return; takeIn(); keep(); turnInto(id, kind, thread); const next = mail.drafts.all.get(id)!.body; setFull(kind === 'forward'); if (kind === 'forward') focusOn('to'); setCopies((next.cc ?? []).length > 0); setBlind((next.bcc ?? []).length > 0); setStop(null); } }));
  const kind = thread && mode !== 'new' ? <MenuButton label="Kind of answer" items={kinds} className="mode-button">{TITLES[mode]}<ChevronDown size={12} aria-hidden="true" /></MenuButton> : TITLES[mode];
  const more = canArchive ? `Send later, or ${once[0]!.toLowerCase()}${once.slice(1)}` : 'Send later';
  const sendButton = <span className="split" data-long={archives || undefined}><button type="button" className="btn primary" data-tip={says} data-keys={`${MOD} Enter`} onClick={() => go()}><Send size={14} aria-hidden="true" />{says}</button><button type="button" ref={later} className="btn primary split-more" aria-label="Send later" {...(canArchive ? { 'aria-description': more } : {})} aria-haspopup="dialog" data-tip={more} data-keys={`${MOD} Shift Enter`} onClick={pickTime}>{phone ? <Clock size={16} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}</button></span>;
  // Of a shared mailbox others see a name that does not stand beside the address here.
  const outside = box?.shared ? nameOutside(box, senders.find((x) => `${x.mailbox} ${x.email}` === sender)?.name ?? box.sendAs.find((x) => x.email === from)?.name ?? '', mail.me?.person.name ?? '') : null;
  const bellButton = <span ref={bell} className="bell"><IconButton icon={Bell} size={phone ? 20 : 15} label="Remind me if nobody answers" aria-haspopup="dialog" aria-pressed={remind !== null} onClick={pickRemind} /></span>;
  const own = box?.signature.trim() ? box.signature : '';
  const people = (line: Line, label: string, value: Address[]) => <People label={label} start={line === 'to' ? half : ''} value={value} whole={whole} others={[...to, ...cc, ...bcc].filter((x) => !value.includes(x))} focus={line === focus.line ? focus.n : 0} wrong={bad?.line === line ? bad.text : null} typed={typed} onChange={(next) => write({ [line]: next })} />;

  return (
    <section ref={leaving} className={`composer${fresh ? ' fresh' : ''}`} data-whole={whole || undefined} aria-label={TITLES[mode]} onKeyDown={keys}
      onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDrop(true); } }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(false); }} onDrop={take}>
      {(phone || fresh) && <div className="composer-top"><IconButton icon={X} size={phone ? 20 : 16} label="Close, keep as draft" keys={phone ? undefined : 'Esc'} onClick={close} /><h2>{kind}</h2>{phone ? <>{bellButton}{sendButton}</> : savedLine}</div>}
      <By one={one} changed={changed} />
      <div className="composer-fields">
        {!fresh && !phone && <div className="mode">{kind}{full ? <span className="grow" /> : who}{savedLine}<IconButton icon={X} size={14} className="tiny" label="Close, keep as draft" keys="Esc" onClick={close} /></div>}
        {phone && !full && who}
        {full && <>
          {(senders.length > 1 || outside !== null) && <div className="to-row from-row"><label htmlFor={`${id}-from`}>From</label><div className="from-field">{senders.length < 2 ? <output id={`${id}-from`} className="from-only">{from}</output> : <select id={`${id}-from`} className="from" value={sender} onChange={(event) => { const [mailbox = '', email = ''] = event.target.value.split(' '); write({ mailbox, from: email }); }}>{!senders.some((x) => `${x.mailbox} ${x.email}` === sender) && <option value={sender}>{from}</option>}{senders.map((x) => <option key={`${x.mailbox} ${x.email}`} value={`${x.mailbox} ${x.email}`}>{x.email}{senders.some((y) => y !== x && y.email === x.email) ? ` (${mail.mailbox(x.mailbox)?.name})` : ''}</option>)}</select>}{outside !== null && <p className="from-name">{outside ? <>Others see <strong>{outside}</strong></> : 'Others see the address only'}</p>}</div></div>}
          {/* First in the order of the keyboard, so that Tab goes from the people to the subject. */}
          <div className="to-line">{!showCc && <button type="button" className="btn ghost small" data-tip="Add Cc" data-keys={`${MOD} Shift C`} onClick={() => copyTo('cc')}>Cc</button>}{!showBcc && <button type="button" className="btn ghost small" data-tip="Add Bcc" data-keys={`${MOD} Shift B`} onClick={() => copyTo('bcc')}>Bcc</button>}{people('to', 'To', to)}</div>
          {showCc && people('cc', 'Cc', cc)}{showBcc && people('bcc', 'Bcc', bcc)}
        </>}
        {(fresh || mode === 'forward' || other || titled) && <div className="to-row"><label htmlFor={`${id}-subject`}>Subject</label><input id={`${id}-subject`} className="subject" autoComplete="off" value={subject} maxLength={2000} onChange={(event) => write({ subject: event.target.value })} /></div>}
        {whole && subject.length > (phone ? 36 : 70) && <p className="subject-whole">{subject}</p>}
      </div>
      <div className="writing" onClick={(event) => { if (event.target === event.currentTarget) rich.current.focus('end'); }}>
        <RichText start={html} label="Message" placeholder={fresh || mode === 'forward' ? 'Write your message' : to.length + cc.length === 1 ? `Write to ${firstName(to[0] ?? cc[0]!)}` : 'Write your reply'} api={rich} onType={onType} onMarks={setMarks} onPictures={picture} onFiles={attach} owns={(file) => (mail.drafts.all.get(id)?.body.files ?? []).some((x) => x.id === (mail.uploads.names.get(file) ?? file)) || mail.uploads.of(id).some((x) => x.id === file)} picture={(file) => mail.draftPicture(id, file)} onSlash={onSlash} keys={slashKeys} />
        {typed_ && !shut && replies.length > 0 && <Slash typed={typed_} replies={replies} keys={slashKeys} field={field} onPick={(reply) => call(reply, true)} onLeave={() => setShut(true)} />}
        {own && (signature ? <Signature html={own} onLeave={() => leaves(() => write({ signature: false }))} /> : <button type="button" className="add-signature" onClick={() => leaves(() => write({ signature: true }))}>Add your signature</button>)}
        {answers && <Quoted key={`${mode}${answers}`} mode={mode} answers={answers} thread={thread} files={files} on={quote} gone={orphan} onTurn={(on) => leaves(() => write({ quote: on }))} />}
        {lacks && !orphan && late && <p className="quiet" role="note">{mode === 'forward' ? 'The mail you forward is not here yet. It is added as soon as it comes.' : 'The mail you answer is not here yet. Whom this goes to is filled in as soon as it comes.'}</p>}
        <Attached id={id} files={files} html={html} whole={whole} onRemove={(file: Attachment) => leaves(() => write({ files: without(file) }))} onCancel={(up_) => leaves(() => cancel(up_))} />
        {(one.draft?.lacks ?? []).length > 0 && <p className="quiet" role="note">Changed in another mail program. {one.draft!.lacks.join(', ')} could not be taken over: add {one.draft!.lacks.length === 1 ? 'it' : 'them'} again here.</p>}
      </div>
      {link !== null && <LinkForm start={link} onDone={endLink} />}
      {stop ? <StopLine key={stop.id} text={stop.text} button={stop.id === 'two' ? 'Look at both' : stop.id === 'many' ? 'Send to all of them' : stop.id === 'early' ? 'Choose another day' : stop.anyway ? 'Send anyway' : null} press={stop.id === 'two' ? onBoth : stop.id === 'early' ? pickRemind : anyway} other={stop.id === 'may-have-gone' ? { name: 'Look in Sent', run: () => { keep(); goTo('sent'); } } : null} grab={stop.anyway || stop.id === 'two' || stop.id === 'early'} />
        : big ? <StopLine text={big} button={null} press={anyway} other={null} grab={false} /> : two ? <StopLine text={NO_STOP.text} button="Look at both" press={onBoth} other={null} grab={false} /> : one.mayHaveGone ? <StopLine text={one.mayHaveGone} button={null} press={onBoth} other={{ name: 'Look in Sent', run: () => { keep(); goTo('sent'); } }} grab={false} /> : null}
      {remind && <p className="remind-line"><Bell size={13} strokeWidth={1.7} aria-hidden="true" /><button type="button" className="plain" aria-label={`${remindWords(remind)} Change`} onClick={pickRemind}>{remindWords(remind)}</button><IconButton icon={X} size={12} className="tiny" label="Do not remind me" onClick={() => leaves(() => write({ remind: null }))} /></p>}
      {hour !== null && <p className="remind-line"><Clock size={13} strokeWidth={1.7} aria-hidden="true" /><button type="button" className="plain" aria-label={`Goes out ${whenIn(hour)}, once you press Send. Change`} onClick={pickTime}>Goes out {whenIn(hour)}, once you press Send.</button><IconButton icon={X} size={12} className="tiny" label="Do not wait until then" onClick={() => leaves(() => setHour(null))} /></p>}
      <div className="composer-foot">
        <Tools marks={marks} run={run} phone={phone} others={[{ id: 'attach', icon: Paperclip, label: 'Attach files', run: () => pick.current!.click() }, { id: 'picture', icon: ImagePlus, label: 'Picture in the text', run: () => pickPicture.current!.click(), wide: true }, { id: 'replies', icon: MessageSquareText, label: 'Saved replies', run: openReplies, wide: true }]} />
        <input ref={pick} type="file" multiple hidden aria-label="Files to attach" onChange={(event) => { attach(event.target.files); event.target.value = ''; }} /><input ref={pickPicture} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden aria-label="Pictures for the text" onChange={(event) => { picture(event.target.files); event.target.value = ''; }} />
        {phone ? <span className="grow saved-foot">{savedLine}</span> : <span className="grow" />}
        <IconButton icon={Trash2} size={phone ? 20 : 15} label="Delete this draft" onClick={() => { keep(); discard(id); }} />{!phone && <>{bellButton}{sendButton}</>}
      </div>
      {drop && <p className="drop">Let go to attach</p>}
      <span className="sr-only" role="status">{state === 'here' || wrong ? words : ''}</span>
    </section>
  );
}

/** Said while it is written: the days count from when the mail has gone. */
const remindWords = (when: Remind) => ('at' in when ? `Reminds you ${whenIn(when.at)}, if nobody answers.` : `Reminds you ${when.days === 1 ? 'the day' : when.days === 7 ? 'a week' : `${when.days === 3 ? 'three' : when.days} days`} after it goes, if nobody answers.`);
/** What a mail weighs before it is made ready: its files, also those that still go up, and its words. */
const weigh = ({ files = [], html = '' }: Partial<Body>, going: { size: number }[]) => [...files, ...going].reduce((sum, file) => sum + file.size, 0) + html.length;
/** Who wrote it, when it was not the person, and what they ask. */
function By({ one: { draft, body: { files = [] } }, changed }: { one: Draft; /** When the assistant changed it while it was open here. */ changed: number | null }) {
  if (!draft || (!draft.writtenBy && !draft.askedToSend)) return null;
  const { writtenBy: by, askedToSend: asks, edited } = draft, name = by ?? asks!.by;
  return <div className="defty-draft">{/^defty$/i.test(name) && <DeftyMark size={20} />}<p className="grow">{by && <><strong>{edited ? `Written by ${by}, changed by you.` : `Written by ${by}.`}</strong> {!edited && 'Read it before you send it. '}{files.length > 0 && `${many(files.length, 'file')} ${files.length === 1 ? 'goes' : 'go'} along. `}</>}{changed !== null && !edited && <span className="changed" role="status">{name} has changed this draft just now, at {clock(changed)}. </span>}{asks && <>{asks.by} asks you to send this.{asks.note && ` “${asks.note}”`}</>}</p>{asks && <NotNow draft={draft} />}</div>;
}
/** As the mailbox has it. The server puts it under the text. */
function Signature({ html, onLeave }: { html: string; onLeave: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  // Whoever manages the mailbox wrote it. It stands in this page itself, so it is cleaned like a draft.
  useEffect(() => { const page = document.createElement('template'); if (/<[a-z][^>]*>/i.test(html)) page.innerHTML = forEditor(html); box.current!.replaceChildren(page.innerHTML ? document.importNode(page.content, true) : html); }, [html]);
  return <div className="signature"><div ref={box} className="signature-text" role="group" aria-label="Your signature" /><IconButton icon={X} size={12} className="tiny" label="Leave the signature out" onClick={onLeave} /></div>;
}
/** What stands in the way, once, beside Send. `grab`: the keyboard goes to the answer. */
function StopLine({ text, button, press, other, grab }: { text: string; button: string | null; press: () => void; other: { name: string; run: () => void } | null; grab: boolean }) {
  const first = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (grab) first.current?.focus(); }, [grab]);
  return <div className="stop" role="alert"><AlertCircle size={15} aria-hidden="true" /><p className="grow">{text}</p>{other && <button type="button" className="btn ghost small" onClick={other.run}>{other.name}</button>}{button && <button ref={first} type="button" className="btn secondary small" onClick={press}>{button}</button>}</div>;
}
