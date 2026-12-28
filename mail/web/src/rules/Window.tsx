/** The window of a rule. The sentence is the form: each part of it is a word that is pressed and changed. Under it stands which mail fits, so that nobody has to guess what it will do. */
import '../styles/later.css';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import type { Label, Mailbox, Rule, RuleThen, RuleWhen } from '../../../shared/types.ts';
import { Trouble } from '../data/client.ts';
import type { Out } from '../data/routes.ts';
import { asks, closeOverlay, mail, toast, useMail, type Overlay } from '../lib/store.ts';
import { many, nameOf } from '../lib/text.ts';
import { when as whenWas } from '../lib/time.ts';
import { answering, takerName } from '../team/give.ts';
import { Avatar, type MenuItem } from '../ui/bits.tsx';
import { Dialog } from '../ui/Dialog.tsx';
import { Menu } from '../ui/Floating.tsx';
import { LabelMark } from '../ui/Shell.tsx';
import { came, useCame, useCursor } from '../setup/forms.ts';
import { closeWindow, fields, useLeave, useSaving } from '../setup/unsaved.ts';
import { back, drop, remove, rulesOf, startOf, why } from './do.ts';
import { domainOf, isWhole, namedIn, NEEDS, REST, sentence, typedFrom, without, type Part, type Words } from './words.ts';

type Tried = Out<'tryRule'>;
const NONE: Label[] = [], BOXES: Mailbox[] = [], WHENS = ['from', 'to', 'subject', 'file', 'list'] as const;
/** What each word is, over its choices. */
const ASKS: Record<What, string> = { from: 'Whose mail', to: 'To which address', subject: 'Words in the subject', file: 'With a file', list: 'From a mailing list', label: 'Label or folder', place: 'Where it stands', give: 'Who has it', star: 'Star', read: 'Read', some: 'Only some of it', more: 'Do more with it' };

type What = Part | 'some' | 'more';
/** `start`: what the window began with. `menu`: the word whose menu was open. */
type Typed = { start: { box: string; words: Words; old: Rule | null }; words: Words; also: boolean; half: Half['all']; press: { of: string; key: string; now: string }; menu: What | null };
export function RuleWindow({ overlay }: { overlay: Extract<Overlay, { kind: 'rule' }> }) {
  const [start, setStart] = useState((): Typed['start'] | null => came<Typed>('rule')?.start ?? (typeof overlay.rule === 'object' ? { box: overlay.rule.mailbox, words: overlay.rule as Words, old: overlay.rule } : overlay.rule ? null : overlay.when ? { box: overlay.box!, words: { when: overlay.when, then: overlay.then ?? {} }, old: null } : { box: '', words: { when: {}, then: {} }, ...startOf(overlay.of, overlay.box), old: null })), [wrong, setWrong] = useState('');
  const box = useMail((m) => (start ? m.mailbox(start.box) : undefined)), blank = !overlay.rule && Boolean(start) && !start!.words.when.from, title = overlay.rule ? 'Change the rule' : blank ? 'New rule' : 'Always do this with such mail';
  useEffect(() => { if (typeof overlay.rule !== 'string' || start) return; void rulesOf(overlay.box!).then((all) => { const old = all.find((one) => one.id === overlay.rule); if (old) setStart({ box: old.mailbox, words: old, old }); else setWrong('This rule is not there any more.'); }, (error: unknown) => setWrong(why(error))); }, [overlay]); // eslint-disable-line react-hooks/exhaustive-deps
  const boxes = useMail((m) => m.me?.mailboxes) ?? BOXES, managed = boxes.filter((one) => one.may === 'manage');
  if (start && box) return <Form key={box.id} title={title} box={box} words={{ when: start.words.when, then: start.words.then }} rule={start.old} boxes={blank && managed.length > 1 ? managed : BOXES} onBox={(id) => setStart({ ...start, box: id })} close={() => closeWindow(overlay)} />;
  return <Dialog title={title} onClose={closeOverlay} width={520}><div className="card-form">{wrong || start ? <p role="alert">{wrong || 'Whoever manages a mailbox makes its rules.'}</p> : <p className="quiet" role="status">Looking for the rule</p>}<div className="card-foot"><button type="button" className="btn ghost" onClick={closeOverlay}>Close</button></div></div></Dialog>;
}

/** `boxes`: where one begins without a mail, the mailbox is chosen too. */
function Form({ title, box, words: first, rule, boxes, onBox, close }: { title: string; box: Mailbox; words: Words; rule: Rule | null; boxes: Mailbox[]; onBox: (id: string) => void; close: () => void }) {
  const was = useCame<Typed>('rule'), [words, setWords] = useState(was?.words ?? first), [open, setOpen] = useState<{ what: What; anchor: DOMRect } | null>(null), [also, setAlso] = useState(was?.also ?? false), form = useRef<HTMLFormElement>(null), { busy, setBusy } = useSaving(form), [wrong, setWrong] = useState(''), [old, setOld] = useState(rule), says = useRef<HTMLParagraphElement>(null);
  const labels = useMail((m) => m.me?.labels ?? NONE).filter((one) => one.mailbox === box.id), { when, then } = words, label = labels.find((one) => one.id === then.label) ?? (old && old.then.label === then.label ? namedIn(labels, old, box) : null), gone = then.label !== undefined && !labels.some((one) => one.id === then.label), people = answering(box), lost = then.give !== undefined && !people.some((one) => one.id === then.give), taker = useMail((m) => takerName(then.give, m)) ?? old?.gives?.name;
  const ready = isWhole(words) && !gone && !lost, asked = useTried(box.id, words, ready), tried = asked?.is ?? null, press = useRef(was?.press ?? { of: '', key: '', now: '' });
  // What is typed in the menu of a word and not used yet. It stands there again when that menu is opened once more.
  const [half, setHalf] = useState<Half['all']>(was?.half ?? {}), halves: Half = { all: half, put: (name, text) => setHalf(({ [name]: _, ...all }) => (text ? { ...all, [name]: text } : all)), used: (name, text) => setHalf(({ [name]: now, ...all }) => (now && now !== text ? { ...all, [name]: now } : all)) }, changed = also || Object.keys(half).length > 0 || JSON.stringify(words) !== JSON.stringify(first), leave = useLeave(changed, close, 'rule', (): Typed => ({ start: { box: box.id, words: first, old }, words, also, half, press: press.current, menu: open?.what ?? null }), box.id);
  // What was typed there and not used yet is seen again.
  useLayoutEffect(() => { if (was?.menu && Object.keys(half).length) setOpen({ what: was.menu, anchor: says.current!.getBoundingClientRect() }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The word that had the keyboard can be gone with what was chosen.
  useLayoutEffect(() => { if (document.activeElement === document.body) says.current?.querySelector<HTMLElement>('button')?.focus(); });
  // Whoever wanted the same for what lies here meant those mails, and other words are for others.
  const change = (to: Partial<Words>) => { setWords((now) => ({ ...now, ...to })); setAlso(false); setWrong(''); };
  const setWhen = (part: keyof RuleWhen, value?: RuleWhen[keyof RuleWhen]) => change({ when: value === undefined ? without(when, part) : { ...when, [part]: value } });
  const setThen = (part: keyof RuleThen, value?: RuleThen[keyof RuleThen]) => {
    const folder = part === 'label' && labels.find((one) => one.id === value)?.kind === 'folder';
    // Mail in a folder has left the inbox.
    change({ then: value === undefined ? without(then, part) : { ...(folder ? without(then, 'place') : then), [part]: value } });
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true); setWrong('');
    // The same press once more is the same rule, and the same mail filed once.
    const of = JSON.stringify([words, also]);
    if (press.current.of !== of) press.current = { of, key: crypto.randomUUID(), now: crypto.randomUUID() };
    const { key, now } = press.current, more = also ? { now } : {};
    try {
      const { rule: made, did } = old ? await mail.call('changeRule', { at: { id: old.id }, in: { ...words, seen: old.version, ...more } }) : await mail.call('newRule', { at: { id: box.id }, in: { key, ...words, ...more } });
      close();
      // The rule first: when that does not work now, all of it stays as it is, and can be taken back with another press.
      const undo = back(async () => { await (old ? mail.call('changeRule', { at: { id: old.id }, in: { when: old.when, then: old.then, seen: made.version } }) : drop(made)); if (did) mail.takeBack(did.id); });
      toast(old ? (did ? `The rule is changed, and ${many(did.filed, 'mail')} filed.` : 'The rule is changed.') : did ? `${many(did.filed, 'mail')} filed, and new mail like this from now on.` : 'New mail like this is filed from now on.', { undo, ...(did ? { acts: [did.id] } : {}) });
    } catch (error) {
      const text = why(error), { code } = error as Trouble;
      setWrong(text); setBusy(false);
      if (!old || (code !== 'changed-since' && code !== 'not-found')) return;
      // Theirs is the one that the next press is for. When there is none any more, this one is kept as a new one.
      const theirs = await rulesOf(box.id).then((all) => all.find((one) => one.id === old.id) ?? null, () => old);
      setOld(theirs); setWrong(theirs ? 'Somebody has changed this rule meanwhile. Save again to put yours in its place.' : 'Somebody has removed this rule meanwhile. Save keeps yours as a new one.');
    }
  };
  const at = (what: What) => (event: React.MouseEvent) => setOpen({ what, anchor: event.currentTarget.getBoundingClientRect() }), over = (what: Part) => () => setOpen((now) => ({ what, anchor: now?.anchor ?? says.current!.getBoundingClientRect() }));
  const folder = label?.kind === 'folder', only = <T extends object>(some: T) => Object.keys(some).length === 1;
  // What is not in the sentence yet.
  const some: MenuItem[] = [
    ...(when.from ? [] : [{ label: 'From somebody', run: over('from') }]), ...(when.to !== undefined || !box.sendAs.length ? [] : [box.sendAs.length > 1 ? { label: 'To one of my addresses', run: over('to') } : { label: 'To my address', run: () => setWhen('to', box.sendAs[0]!.email.toLowerCase()) }]), ...(when.subject === undefined ? [{ label: 'With words in the subject', run: over('subject') }] : []),
    ...(when.file ? [] : [{ label: 'With a file', run: () => setWhen('file', true) }]), ...(when.list ? [] : [{ label: 'From a mailing list', run: () => setWhen('list', true) }])];
  const more: MenuItem[] = [
    ...(then.label === undefined ? [{ label: box.can.labels ? 'Give it a label' : 'Put it into a folder', run: over('label') }] : []), ...(then.place || folder ? [] : [{ label: 'Take it out of the inbox', run: () => setThen('place', 'out') }]),
    ...(then.give !== undefined || !people.length ? [] : [{ label: 'Give to', run: over('give') }]), ...(then.star ? [] : [{ label: 'Give it a star', run: () => setThen('star', true) }]), ...(then.read ? [] : [{ label: 'Mark it read', run: () => setThen('read', true) }])];
  const items = (what: What): MenuItem[] => {
    switch (what) {
      case 'some': return some;
      case 'more': return more;
      case 'from': {
        const now = when.from, known = now && !('domain' in now) ? now : first.when.from && !('domain' in first.when.from) ? first.when.from : null, domain = now && 'domain' in now ? now.domain : known && domainOf(known);
        return [...(known ? [{ label: nameOf(known), ...(known.name ? { note: known.email } : {}), on: now === known, run: () => setWhen('from', known) }] : []), ...(domain ? [{ label: `Everybody at ${domain}`, on: Boolean(now && 'domain' in now), run: () => setWhen('from', { domain }) }] : []),
          ...(now && !only(when) ? [{ label: 'Anybody', run: () => setWhen('from') }] : []),
          { custom: <Typed half={halves} name="An address, or a domain" start="" verb="Use it" check={(text) => (typedFrom(text) ? '' : 'Write it like ana@studio.example, or studio.example.')} run={(text) => { setOpen(null); setWhen('from', typedFrom(text)!); }} /> }];
      }
      case 'to': return [...box.sendAs.map((one): MenuItem => ({ label: one.email, on: when.to === one.email.toLowerCase(), run: () => setWhen('to', one.email.toLowerCase()) })), ...(when.to !== undefined && !only(when) ? [{ label: box.sendAs.length > 1 ? 'Any of my addresses' : 'Any address', run: () => setWhen('to') }] : [])];
      case 'subject': return [...(when.subject !== undefined && !only(when) ? [{ label: 'Any subject', run: () => setWhen('subject') }] : []), { custom: <Typed half={halves} name="Words in the subject" start={when.subject ?? ''} verb="Use them" check={(text) => (/[\p{L}\p{N}]/u.test(text) ? '' : 'Type at least one word.')} run={(text) => { setOpen(null); setWhen('subject', text.trim().replace(/\s+/g, ' ')); }} /> }];
      case 'file': return [{ label: 'With a file', on: true, run: () => {} }, ...(only(when) ? [] : [{ label: 'With or without a file', run: () => setWhen('file') }])];
      case 'list': return [{ label: 'From a mailing list', on: true, run: () => {} }, ...(only(when) ? [] : [{ label: 'From a list or not', run: () => setWhen('list') }])];
      case 'give': return [...people.map((one): MenuItem => ({ label: one.id === mail.me?.person.id ? 'Me' : one.name, mark: <Avatar who={one} size={20} />, on: then.give === one.id, run: () => setThen('give', one.id) })), ...(then.give !== undefined && !only(then) ? [{ label: 'Nobody', run: () => setThen('give') }] : [])];
      case 'star': return [{ label: 'A star', on: true, run: () => {} }, ...(only(then) ? [] : [{ label: 'No star', run: () => setThen('star') }])];
      case 'read': return [{ label: 'Marked read', on: true, run: () => {} }, ...(only(then) ? [] : [{ label: 'Stays unread', run: () => setThen('read') }])];
      case 'place': return [...([['out', 'Leaves the inbox'], ['needs', `Stands under ${NEEDS}`], ['rest', `Stands under ${REST}`]] as const).map(([place, name]): MenuItem => ({ label: name, on: then.place === place, run: () => setThen('place', place) })), ...(then.place && !only(then) ? [{ label: 'Stands where it does without a rule', run: () => setThen('place') }] : [])];
      case 'label': return [...labels.map((one): MenuItem => ({ label: one.name, mark: <LabelMark label={one} />, on: one.id === then.label, run: () => setThen('label', one.id) })), ...(then.label !== undefined && !only(then) ? [{ label: 'None', run: () => setThen('label') }] : []),
        { custom: <NewLabel half={halves} box={box} onMade={(id, isFolder) => { setOpen(null); change({ then: { ...(isFolder ? without(then, 'place') : then), label: id } }); }} /> }];
    }
  };
  return <Dialog title={title} onClose={leave} width={520} first=".btn.primary"><form ref={form} data-form="rule" className="card-form rule-form" onSubmit={(event) => void save(event)}><div {...fields(busy)}>
    {boxes.length > 0 && <label>Mailbox<select className="input" value={box.id} onChange={({ target: { value } }) => asks(changed, () => onBox(value)) || onBox(value)}>{boxes.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></label>}
    <p ref={says} className="rule-says" id="rule-says">{sentence(words, label, taker).map((one, i) => (one.part ? <button key={one.part} type="button" className="rule-word" aria-haspopup="menu" aria-label={`${ASKS[one.part]}: ${one.text}`} aria-expanded={open?.what === one.part} data-wrong={(one.part === 'label' && gone) || (one.part === 'give' && lost) || undefined} onClick={at(one.part)}>{one.text}</button> : <span key={i}>{one.text}</span>))}</p>
    <div className="rule-more">{some.length > 0 && <button type="button" className="btn ghost small" aria-haspopup="menu" onClick={at('some')}><Plus size={13} aria-hidden="true" />Only some of it</button>}{more.length > 0 && <button type="button" className="btn ghost small" aria-haspopup="menu" onClick={at('more')}><Plus size={13} aria-hidden="true" />Do more with it</button>}</div>
    {gone ? <p className="wrong" role="alert">{label ? `${label.name} is not there any more. Choose another one.` : 'This label is not there any more. Choose another one.'}</p> : lost ? <p className="wrong" role="alert">{taker ?? 'This person'} may not answer in this mailbox any more. Choose somebody else.</p> : <Fits tried={tried} words={words} />}
    {ready && tried && 'count' in tried && tried.inbox > 0 && <label className="check"><input type="checkbox" checked={also} disabled={!asked!.now} onChange={(event) => setAlso(event.target.checked)} />{tried.inbox === 1 ? 'Do the same with the one that lies in the inbox now' : `Do the same with the ${tried.inbox.toLocaleString('en-US')} that lie in the inbox now`}</label>}</div>
    {wrong && <p className="wrong" role="alert">{wrong}</p>}
    <div className="card-foot">{old && <button type="button" className="btn ghost rule-remove tone-blocked" disabled={busy} onClick={() => { setBusy(true); void take(old, close, (text) => { setWrong(text); setBusy(false); }); }}>Remove</button>}<button type="button" className="btn ghost" onClick={leave}>Cancel</button><button type="submit" className="btn primary" disabled={!ready || busy} aria-busy={busy} aria-describedby="rule-says">{old ? 'Save' : 'Always do this'}</button></div></form>
    {open && <Menu key={open.what} label={ASKS[open.what]} anchor={open.anchor} items={items(open.what)} onClose={() => setOpen(null)} />}</Dialog>;
}
async function take(rule: Rule, close: () => void, wrong: (text: string) => void) {
  try { const all = await rulesOf(rule.mailbox); await remove(rule, all[all.findIndex((one) => one.id === rule.id) + 1]?.id ?? null); close(); } catch (error) { wrong(why(error)); }
}

/** Which mail fits, asked of the server for each other sentence. The last answer stays until the next one is here. `now`: it is for these very words. */
function useTried(box: string, words: Words, ready: boolean): { is: Tried | { wrong: string }; now: boolean } | null {
  const [tried, setTried] = useState<{ of: string; is: Tried | { wrong: string } } | null>(null), of = JSON.stringify(words);
  useEffect(() => {
    if (!ready) return;
    const stop = new AbortController();
    mail.call('tryRule', { at: { id: box }, in: JSON.parse(of) as Words, signal: stop.signal }).then((is) => { if (!stop.signal.aborted) setTried({ of, is }); }, (error: unknown) => { if (stop.signal.aborted) return; setTried({ of, is: { wrong: why(error) } }); });
    return () => stop.abort();
  }, [box, of, ready]);
  return ready && tried ? { is: tried.is, now: tried.of === of } : null;
}
function Fits({ tried, words }: { tried: Tried | { wrong: string } | null; words: Words }) {
  if (!isWhole(words)) return <p className="quiet small-text" role="status">{Object.keys(words.when).length ? 'Choose what happens with it.' : 'Choose which mail it is for.'}</p>;
  if (!tried) return <div className="rule-fits" role="status"><p className="quiet small-text">Looking which mail fits</p></div>;
  if ('wrong' in tried) return <p className="quiet small-text" role="status">{tried.wrong}</p>;
  const { count, more, newest } = tried;
  return <div className="rule-fits"><p className="quiet small-text" role="status">{count ? `${more ? 'At least ' : ''}${many(count, 'mail')} of the last three months ${count === 1 && !more ? 'fits' : 'fit'}${count > newest.length || more ? '. The newest:' : ':'}` : 'No mail of the last three months fits. It is for what comes from now on.'}</p>
    {newest.length > 0 && <ul aria-label="The newest that fit">{newest.map((one, i) => <li key={i}><span className="grow"><strong className="ellipsis">{nameOf(one.from)}</strong><span className="ellipsis">{one.subject || '(no subject)'}</span></span><time dateTime={new Date(one.at).toISOString()}>{whenWas(one.at)}</time></li>)}</ul>}</div>;
}

/** Something to type in place of the choices over it. Enter takes it. */
type Half = { all: Record<string, string>; put: (name: string, text: string) => void; /** This went where it belongs. Whatever else was typed since stays. */ used: (name: string, text: string) => void };
function Typed({ half, name, start, verb, check, run }: { half: Half; name: string; start: string; verb: string; check: (text: string) => string; run: (text: string) => void | Promise<string> }) {
  const [text, setText] = useState(half.all[name] ?? start), [wrong, setWrong] = useState(''), [busy, setBusy] = useState(false);
  useCursor('rule typed');
  const go = async () => { const no = check(text); if (no || busy) return setWrong(no); setBusy(true); const said = await run(text); if (said) { setWrong(said); setBusy(false); } else half.used(name, text); };
  const keep = (now: string) => half.put(name, now.trim() && now !== start ? now : '');
  return <form data-form="rule typed" className="pick-time" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); void go(); }}><label htmlFor="rule-typed">{name}</label><div><input id="rule-typed" className="input" value={text} maxLength={200} autoComplete="off" autoCapitalize="off" spellCheck={false} readOnly={busy} aria-invalid={wrong ? true : undefined} aria-describedby="rule-typed-wrong" onChange={(event) => { setText(event.target.value); keep(event.target.value); setWrong(''); }} /><button type="submit" className="btn secondary small" disabled={!text.trim() || busy} aria-busy={busy}>{verb}</button></div><p id="rule-typed-wrong" className="small-text" role="alert">{wrong}</p></form>;
}
function NewLabel({ half, box, onMade }: { half: Half; box: Mailbox; onMade: (id: string, folder: boolean) => void }) {
  // Who has closed this menu meanwhile finds the label in it the next time, and the word that they are at stays.
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  return <Typed half={half} name={`New ${box.can.labels ? 'label' : 'folder'}`} start="" verb="Create" check={() => ''} run={async (text) => {
    try { const made = await mail.call('makeLabel', { at: { id: box.id }, in: { name: text.trim(), color: null } }); mail.labelIs(null, made); if (here.current) onMade(made.id, made.kind === 'folder'); return ''; } catch (error) { return why(error); }
  }} />;
}
