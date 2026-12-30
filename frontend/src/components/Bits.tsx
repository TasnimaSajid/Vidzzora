import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ProjectStatus } from '../api/types';
import { STATUS_LABELS } from '../api/types';
import { Spinner } from './States';

/** One signal per state: a small coloured mark beside plain text. */
export function StatusBadge({ status }: { status: ProjectStatus }) {
  return <span className={`status status-${status}`}>{STATUS_LABELS[status]}</span>;
}

/**
 * A number that counts up to its value when it first shows, and on from the old value when it changes.
 * With reduced motion it shows the value at once. (The number ticker pattern, as in the 21st.dev component library.)
 */
export function Count({ value }: { value: number }) {
  const [shown, setShown] = useState(0);
  const last = useRef(0);
  useEffect(() => {
    const ms = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 700;
    const from = last.current;
    const start = performance.now();
    let id = requestAnimationFrame(function tick(now) {
      const t = ms ? Math.min(1, (now - start) / ms) : 1;
      const v = Math.round(from + (value - from) * (1 - Math.pow(1 - t, 3)));
      last.current = v;
      setShown(v);
      if (t < 1) id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [value]);
  return <span className="mono">{shown}</span>;
}

/** The seeded sample channel: uploads to it are pretend, so say so wherever it can be picked. */
export function isDemoChannel(c: { externalId: string; title: string }): boolean {
  return /^UC(demo|fake)/i.test(c.externalId) || /\(demo\)/i.test(c.title);
}

export function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function formatDate(iso: string, withTime = true): string {
  return new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  });
}

/** "16:9 · 10 min" and friends: the facts of a video in one quiet line. */
export function shapeOf(aspect: string): string {
  return aspect === 'PORTRAIT' ? '9:16' : '16:9';
}

export function initialsOf(name: string | undefined): string {
  return (name ?? '?')
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export function Button({
  busy,
  children,
  variant,
  size,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean; variant?: 'primary' | 'danger' | 'danger-solid' | 'ghost'; size?: 'sm' | 'lg' }) {
  return (
    <button
      {...rest}
      className={`btn ${variant ? `btn-${variant}` : ''} ${size ? `btn-${size}` : ''} ${rest.className ?? ''}`}
      disabled={busy || rest.disabled}
      aria-busy={busy || undefined}
    >
      {busy && <Spinner label="Working" />}
      {children}
    </button>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal dialog. Closes on Escape and on the backdrop, keeps Tab inside itself, focuses its first field
 * and hands focus back to whatever opened it. Give `onSubmit` and it is a form.
 */
export function Dialog({
  title,
  onClose,
  children,
  wide,
  onSubmit,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  onSubmit?: (e: FormEvent) => void;
}) {
  const ref = useRef<HTMLDivElement & HTMLFormElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const box = ref.current;
    const first = box?.querySelector<HTMLElement>('[autofocus], input, select, textarea') ?? box?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== 'Tab' || !box) return;
      const items = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const start = items[0];
      const end = items[items.length - 1];
      if (e.shiftKey && document.activeElement === start) {
        e.preventDefault();
        end.focus();
      } else if (!e.shiftKey && document.activeElement === end) {
        e.preventDefault();
        start.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, []);
  const props = { ref, className: `dialog ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': true, 'aria-labelledby': 'dialog-title' } as const;
  const body = (
    <>
      <h2 id="dialog-title">{title}</h2>
      {children}
    </>
  );
  // Drawn at the top of the document, so it covers the whole window, the bar included, whatever page it was opened from.
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      {onSubmit ? (
        <form {...props} onSubmit={onSubmit} noValidate>
          {body}
        </form>
      ) : (
        <div {...props}>{body}</div>
      )}
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  title,
  text,
  confirmLabel = 'Delete',
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  text: string;
  confirmLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{text}</p>
      <div className="dialog-actions">
        <button className="btn" onClick={onClose}>
          Cancel
        </button>
        <Button variant="danger-solid" busy={busy} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}

export function Field({
  label,
  error,
  hint,
  children,
  className,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`field ${className ?? ''}`}>
      <span>
        {label} {hint && <span className="hint">· {hint}</span>}
      </span>
      {children}
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

/** The top of a page: a title, one line under it, and the page's actions. With `art` it is set on one of the landing page's paintings. */
export function PageHead({ title, sub, actions, art }: { title: string; sub?: ReactNode; actions?: ReactNode; art?: 'spring' | 'summer' | 'autumn' | 'winter' | 'night' }) {
  return (
    <header className={`page-head ${art ? 'has-art' : ''}`}>
      {art && <img className="page-art" src={art === 'night' ? '/landing/px/back.jpg' : `/landing/seasons/${art}.jpg`} alt="" />}
      <div>
        <h1 className="t-h1">{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}
