import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { Address } from '../../../shared/types.ts';
import { nameOf } from '../lib/text.ts';
import { PHONE, useApp, useMail } from '../lib/store.ts';
import icon from '../assets/icon.webp';
import wordmarkDark from '../assets/wordmark-dark.webp';
import wordmarkLight from '../assets/wordmark-light.webp';
import { BrokenWindow, part } from './Part.tsx';

export const LOGO = { icon, dark: wordmarkDark, light: wordmarkLight };

export function useMedia(query: string): boolean {
  const [is, setIs] = useState(() => matchMedia(query).matches);
  useEffect(() => { const media = matchMedia(query), on = () => setIs(media.matches); on(); media.addEventListener('change', on); return () => media.removeEventListener('change', on); }, [query]);
  return is;
}
export const usePhone = () => useMedia(PHONE);

/** A person is a circle: a colleague with their picture, anyone else with a letter in the tint of their name. */
export function Avatar({ who, size = 32, label }: { who: Address; size?: number; label?: boolean }) {
  const face = useMail((m) => (who.email ? (m.me?.person.email === who.email ? m.me.person.picture : m.deft?.people.find((one) => one.email === who.email)?.picture) ?? null : null)), name = nameOf(who) || '?', [broken, setBroken] = useState<string | null>(null);
  if (face && face !== broken) return <img src={face} onError={() => setBroken(face)} alt={label ? name : ''} title={label ? name : undefined} className="avatar" style={{ width: size, height: size }} />;
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = name.charCodeAt(i) + ((hash << 5) - hash);
  const tint = (Math.abs(hash) % 6) + 1, named = label ? { role: 'img', 'aria-label': name, title: name } : { 'aria-hidden': true };
  return <span {...named} className="avatar" style={{ width: size, height: size, fontSize: Math.max(11, Math.round(size * 0.38)), background: `var(--person-tint-${tint}-bg)`, color: `var(--person-tint-${tint}-fg)` }}>{([...name.replace(/^(Dr|Prof)\. /, '')][0] ?? '?').toUpperCase()}</span>;
}
type Tip = { tip?: string; keys?: string };
export function IconButton({ icon: Icon, label, keys, tip = label, size = 16, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & Tip & { icon: LucideIcon; label: string; size?: number }) {
  return <button type="button" aria-label={label} data-tip={tip} data-keys={keys} className={`icon-button ${className}`} {...rest}><Icon size={size} strokeWidth={1.5} aria-hidden="true" /></button>;
}
export const Kbd = ({ keys }: { keys: string[] }) => <span className="keys">{keys.map((key, i) => <kbd key={i}>{key}</kbd>)}</span>;

export type MenuItem = { label: string; note?: string; icon?: LucideIcon; keys?: string[]; run: () => void; danger?: boolean; on?: boolean; /** Can be on together with others: the menu stays open. */ many?: boolean; mark?: ReactNode } | { heading: string } | { custom: ReactNode; /** Without a line above it. */ bare?: true };
const Menu = part(() => import('./Floating.tsx'), (it) => it.Menu, { say: (it, { onClose }) => <BrokenWindow {...it} onClose={onClose} /> });
export const bringMenus = Menu.ahead;
/** A button that opens a Menu. `person`: the one behind one's own picture (person.ts). */
export function MenuButton({ items, label, children, align, ...rest }: { items: (() => MenuItem[]) | 'person'; label: string; children: ReactNode; align?: 'start' | 'end' } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { 'data-tip'?: string; 'data-keys'?: string }) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  return <><button type="button" aria-haspopup="menu" aria-expanded={Boolean(anchor)} {...rest} onClick={(event) => setAnchor(event.currentTarget.getBoundingClientRect())}>{children}</button>{anchor && <Menu label={label} items={items === 'person' ? items : items()} anchor={anchor} align={align} onClose={() => setAnchor(null)} />}</>;
}
