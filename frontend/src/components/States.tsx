import type { ReactNode } from 'react';
import { ApiError } from '../api/client';
import { Icon } from './Icon';
import { LimitCard } from './LimitCard';
import { explain } from '../api/problems';

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return <span className="spin" role="status" aria-label={label} />;
}

export function Loading({ text = 'Loading…' }: { text?: string }) {
  return (
    <div className="center" aria-busy="true">
      <Spinner />
      <span className="muted small">{text}</span>
    </div>
  );
}

/** Empty frames in the shape of the grid that is about to load. */
export function SkeletonGrid({ count = 8 }: { count?: number }) {
  return (
    <div className="project-grid" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          <div className="skeleton" style={{ aspectRatio: '16 / 9' }} />
          <div className="skeleton" style={{ height: 18, width: '70%', marginTop: 14 }} />
          <div className="skeleton" style={{ height: 12, width: '45%', marginTop: 10 }} />
        </div>
      ))}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: ApiError | Error | null; onRetry?: () => void }) {
  if (!error) return null;
  const problem = explain(error);
  // Limits, busy services and a server that cannot be reached get the friendly card with a countdown.
  if (problem.friendly) return <LimitCard error={error} onRetry={onRetry} />;
  return (
    <div className="note note-error" role="alert">
      <div>
        <strong>{problem.kind === 'other' || problem.kind === 'forbidden' ? problem.text : `${problem.title}. ${problem.text}`}</strong>
        {problem.kind !== 'other' && error instanceof ApiError && error.fieldErrors.length > 0 && (
          <ul>
            {error.fieldErrors.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        )}
        {onRetry && (
          <div style={{ marginTop: 10 }}>
            <button className="btn btn-sm" onClick={onRetry}>
              Try again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** An empty frame, a line that says what belongs here, and the one way to fill it. */
export function EmptyState({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-frame" aria-hidden="true">
        <Icon name="play" size={16} />
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}
