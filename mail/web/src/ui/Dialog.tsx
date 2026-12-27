/** What only the parts need that come after the first list: a window, and the pictures of files and of Defty. */
import { useId, useRef, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { FileArchive, FileSpreadsheet, FileText, Image as ImageIcon, X, type LucideIcon } from 'lucide-react';
import type { FileKind } from '../lib/files.ts';
import { IconButton } from './bits.tsx';
import { useFocusInside } from './Floating.tsx';

/** Defty's own mark: the square reversed, with Deft's slash. */
export const DeftyMark = ({ size = 24 }: { size?: number }) => (
  <span className="defty-mark" aria-hidden="true" style={{ width: size, height: size, borderRadius: size < 32 ? 6 : 10, fontSize: size * 0.5 }}>
    <svg viewBox="0 0 254 387" width="0.66em" height="1em" fill="currentColor"><path d="M153 0H254L100 387H0Z" /></svg>
  </span>
);


const KINDS: Record<FileKind, LucideIcon> = { pdf: FileText, image: ImageIcon, doc: FileText, sheet: FileSpreadsheet, zip: FileArchive };
export const KindIcon = ({ kind, size = 16 }: { kind: FileKind; size?: number }) => { const Icon = KINDS[kind]; return <Icon size={size} strokeWidth={1.5} aria-hidden="true" />; };

/** A window over the page; from below on a phone. */
export function Dialog({ title, onClose, children, width = 440, hideTitle, first, className = '' }: { title: string; onClose: () => void; children: ReactNode; width?: number; hideTitle?: boolean; first?: string; className?: string }) {
  const box = useRef<HTMLDivElement>(null), id = useId();
  useFocusInside(box, onClose, first);
  return createPortal(
    // The same press would take the keyboard out of what has opened with it.
    <div className="scrim" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }} onMouseDown={(event) => { if (event.target === event.currentTarget) event.preventDefault(); }}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className={`dialog ${className}`} style={{ '--width': `${width / 16}rem` } as CSSProperties}>
        <div className={hideTitle ? 'sr-only' : 'dialog-head'}><h2 id={id}>{title}</h2>{!hideTitle && <IconButton icon={X} label="Close" onClick={onClose} />}</div>
        {children}
      </div>
    </div>, document.body);
}
