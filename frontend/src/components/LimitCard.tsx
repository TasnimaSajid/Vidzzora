import { useEffect, useMemo, useRef, useState } from 'react';
import { explain, type Problem, type ProblemKind } from '../api/problems';
import '../styles/limits.css';

/** "4:59", "1h 12m" or "a moment". */
function left(ms: number): string {
  if (ms <= 0) return 'now';
  const s = Math.ceil(ms / 1000);
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

/** Ticks once a second until the target time, then stops. */
function useCountdown(target: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (target === null || target <= Date.now()) return;
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= target) clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, [target]);
  return target === null ? 0 : Math.max(0, target - now);
}

/** A small scene for each kind of stop, drawn in the app's own colours. */
function Scene({ kind }: { kind: ProblemKind }) {
  if (kind === 'script_limit' || kind === 'script_busy') {
    return (
      <svg className="lim-art lim-art--pen" viewBox="0 0 120 96" aria-hidden="true">
        <rect className="lim-paper" x="18" y="14" width="64" height="76" rx="6" />
        <line className="lim-ink lim-ink-1" x1="28" y1="32" x2="70" y2="32" />
        <line className="lim-ink lim-ink-2" x1="28" y1="44" x2="64" y2="44" />
        <line className="lim-ink lim-ink-3" x1="28" y1="56" x2="54" y2="56" />
        {/* A pencil whose tip rests at the end of the last line. Drawn upright with the tip at 0,0,
            then leaned over; the inner group moves around the tip. */}
        <g transform="translate(57 58) rotate(38)">
          <g className="lim-pen">
            <path className="lim-pen-wood" d="M0 0 L-4.5 -10 H4.5 Z" />
            <path className="lim-pen-lead" d="M0 0 L-1.6 -3.6 H1.6 Z" />
            <rect className="lim-pen-body" x="-4.5" y="-40" width="9" height="30" />
            <rect className="lim-pen-band" x="-4.5" y="-44" width="9" height="4" />
            <rect className="lim-pen-cap" x="-4.5" y="-51" width="9" height="7" rx="2.5" />
          </g>
        </g>
        {kind === 'script_limit' ? (
          <g className="lim-zzz">
            <text x="92" y="30">z</text>
            <text x="100" y="20">z</text>
            <text x="108" y="10">z</text>
          </g>
        ) : (
          <g className="lim-dots">
            <circle cx="94" cy="80" r="3" />
            <circle cx="104" cy="80" r="3" />
            <circle cx="114" cy="80" r="3" />
          </g>
        )}
      </svg>
    );
  }
  if (kind === 'image_limit' || kind === 'image_shared_limit' || kind === 'image_busy' || kind === 'image_account') {
    return (
      <svg className="lim-art lim-art--film" viewBox="0 0 120 96" aria-hidden="true">
        <g className="lim-frames">
          <rect x="8" y="22" width="30" height="24" rx="4" />
          <rect x="44" y="18" width="30" height="24" rx="4" />
          <rect x="80" y="22" width="30" height="24" rx="4" />
        </g>
        <g className="lim-sun">
          <circle cx="59" cy="30" r="5" />
        </g>
        <rect className="lim-batt" x="34" y="60" width="48" height="22" rx="5" />
        <rect className="lim-batt-cap" x="82" y="66" width="5" height="10" rx="2" />
        <rect className="lim-batt-fill" x="38" y="64" width="40" height="14" rx="3" />
        <path className="lim-bolt" d="M60 63 l-6 9 h5 l-3 8 l9 -11 h-5 l3 -6 z" />
      </svg>
    );
  }
  return (
    <svg className="lim-art lim-art--plug" viewBox="0 0 120 96" aria-hidden="true">
      <path className="lim-cable" d="M6 60 C 26 60, 30 48, 46 48" />
      <g className="lim-plug-l">
        <rect x="44" y="38" width="18" height="20" rx="4" />
        <line x1="62" y1="43" x2="68" y2="43" />
        <line x1="62" y1="53" x2="68" y2="53" />
      </g>
      <g className="lim-plug-r">
        <rect x="76" y="38" width="18" height="20" rx="4" />
      </g>
      <path className="lim-cable" d="M94 48 C 108 48, 110 62, 116 62" />
      <g className="lim-spark">
        <line x1="71" y1="30" x2="71" y2="24" />
        <line x1="64" y1="32" x2="60" y2="28" />
        <line x1="78" y1="32" x2="82" y2="28" />
      </g>
    </svg>
  );
}

export interface LimitCardProps {
  /** An error, a message from the engine, or an explained problem. */
  error: unknown;
  /** Shown as the "Try again" button, enabled when the timer runs out. */
  onRetry?: () => void;
  onClose?: () => void;
  /** card: in the page. sheet: floating over the page. chip: one line under a picture. */
  variant?: 'card' | 'sheet' | 'chip';
}

/** A friendly, animated stop sign for limits and busy services, with a countdown and the ways to keep going. */
export function LimitCard({ error, onRetry, onClose, variant = 'card' }: LimitCardProps) {
  const p: Problem = useMemo(() => (isProblem(error) ? error : explain(error)), [error]);
  const started = useRef(Date.now());
  const target = p.resetsAt ? p.resetsAt.getTime() : p.retryAfterSec ? started.current + p.retryAfterSec * 1000 : null;
  const remaining = useCountdown(target);
  const total = target ? Math.max(1, target - started.current) : 1;
  const done = remaining === 0;
  const [auto, setAuto] = useState(false);
  const [open, setOpen] = useState(false);
  const fired = useRef(false);

  useEffect(() => {
    if (auto && done && onRetry && !fired.current) {
      fired.current = true;
      onRetry();
    }
  }, [auto, done, onRetry]);

  const backAt = p.resetsAt
    ? p.resetsAt.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
    : null;

  if (variant === 'chip') {
    return (
      <p className={`lim-chip lim--${p.kind}`} role="status">
        <span className="lim-chip-dot" aria-hidden="true" />
        <span>
          <strong>{p.title}.</strong> {target ? (done ? 'You can try again now.' : `Back in ${left(remaining)}.`) : p.text}
        </span>
      </p>
    );
  }

  const R = 22;
  const C = 2 * Math.PI * R;
  return (
    <section className={`lim lim--${variant} lim--${p.kind}`} role="alert" aria-live="assertive">
      {onClose && (
        <button type="button" className="lim-close" onClick={onClose} aria-label="Close">
          ×
        </button>
      )}
      <div className="lim-glow" aria-hidden="true" />
      <Scene kind={p.kind} />
      <div className="lim-body">
        <h3 className="lim-title">{p.title}</h3>
        <p className="lim-text">{p.text}</p>

        {target && (
          <div className="lim-timer">
            <svg viewBox="0 0 52 52" className="lim-ring" aria-hidden="true">
              <circle cx="26" cy="26" r={R} className="lim-ring-bg" />
              <circle
                cx="26"
                cy="26"
                r={R}
                className="lim-ring-fg"
                strokeDasharray={C}
                strokeDashoffset={C * (remaining / total)}
              />
            </svg>
            <div>
              <div className="lim-time mono" aria-live="off">
                {done ? 'Ready' : left(remaining)}
              </div>
              <div className="lim-sub">
                {done ? 'You can try again now.' : backAt ? `Refills ${backAt}, your time` : 'until it is worth trying again'}
              </div>
            </div>
          </div>
        )}

        <div className="lim-actions">
          {onRetry && (
            <button type="button" className={`btn btn-sm ${done && p.kind !== 'image_account' ? 'btn-primary lim-ready' : ''}`} disabled={!done} onClick={onRetry}>
              {done ? 'Try again' : `Try again in ${left(remaining)}`}
            </button>
          )}
          {p.kind === 'image_account' && (
            // A plain link: this card also shows outside the router (from a toast).
            <a href="/images" className="btn btn-sm btn-primary">
              Connect Cloudflare
            </a>
          )}
          {p.tips.length > 0 && (
            <button type="button" className="link lim-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? 'Hide tips' : 'What can I do?'}
            </button>
          )}
        </div>
        {onRetry && target && !done && (
          <label className="lim-auto">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Try again for me when the timer ends
          </label>
        )}
        {open && (
          <ul className="lim-tips">
            {p.tips.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function isProblem(x: unknown): x is Problem {
  return !!x && typeof x === 'object' && 'kind' in x && 'tips' in x && 'friendly' in x;
}
