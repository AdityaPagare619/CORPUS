// ModalShell — the single way every CORPUS dialog reaches the screen.
//
// Why a portal + inline critical layout:
//   Inline modals inherit every ancestor's stacking context, transform and
//   overflow, and any later stylesheet rule on `.modal` / `.modal-backdrop`
//   can collapse them. Rendering into document.body and pinning the few
//   layout-critical properties inline means no cascade can make the backdrop
//   appear without its dialog card again. Visual skin (paper, type, borders)
//   still comes from atelier.css.
import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const BACKDROP_STYLE: CSSProperties = {
  position: 'fixed',
  inset: 0,
  zIndex: 1000,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 20,
  opacity: 1,
  visibility: 'visible',
};

const DIALOG_STYLE: CSSProperties = {
  position: 'relative',
  zIndex: 1001,
  display: 'flex',
  flexDirection: 'column',
  maxWidth: 'calc(100vw - 32px)',
  maxHeight: 'min(86vh, 820px)',
  overflowX: 'hidden',
  overflowY: 'auto',
  opacity: 1,
  visibility: 'visible',
  transform: 'none',
};

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface ModalShellProps {
  id: string;
  labelledby: string;
  onClose: () => void;
  className?: string;
  /** Align the dialog to the upper third (command palette style). */
  top?: boolean;
  children: ReactNode;
}

export function ModalShell({ id, labelledby, onClose, className, top, children }: ModalShellProps) {
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    document.body.classList.add('modal-open');
    const dialog = dialogRef.current;
    const t = window.setTimeout(() => {
      const target = dialog?.querySelector<HTMLElement>('[autofocus]') ?? dialog?.querySelector<HTMLElement>(FOCUSABLE);
      target?.focus();
    }, 20);

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); return; }
      if (e.key !== 'Tab' || !dialog) return;
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0]!; const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', onKey, true);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('keydown', onKey, true);
      if (!document.querySelector('.corpus-modal-backdrop')) document.body.classList.remove('modal-open');
      previouslyFocused?.focus?.();
    };
  }, []);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      className="modal-backdrop open corpus-modal-backdrop"
      style={{ ...BACKDROP_STYLE, alignItems: top ? 'flex-start' : 'center', paddingTop: top ? '12vh' : 20 }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <section
        ref={dialogRef}
        className={`modal corpus-modal ${className ?? ''}`}
        style={DIALOG_STYLE}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledby}
        id={id}
      >
        {children}
      </section>
    </div>,
    document.body,
  );
}
