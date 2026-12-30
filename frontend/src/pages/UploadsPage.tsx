import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client';
import type { Publication, PublicationStatus } from '../api/types';
import { useApi } from '../hooks/useApi';
import { ErrorState, EmptyState, Loading } from '../components/States';
import { PageHead } from '../components/Bits';
import { Icon } from '../components/Icon';

const STATUS_TEXT: Record<PublicationStatus, string> = {
  SCHEDULED: 'Scheduled',
  UPLOADING: 'Uploading',
  PUBLISHED: 'Published',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};

/** Bookings in the order given, gathered under the day they fall on. */
function byDay(list: Publication[]): [string, Publication[]][] {
  const groups = new Map<string, Publication[]>();
  list.forEach((p) => {
    const key = new Date(p.scheduledFor).toDateString();
    groups.set(key, [...(groups.get(key) ?? []), p]);
  });
  return [...groups.entries()];
}

/** The upload agenda: what is coming up, then what is over, each grouped by day. */
export function UploadsPage() {
  const [status, setStatus] = useState<string>('');
  const { data, error, loading, reload } = useApi(() => api<Publication[]>('/publications', { query: { status } }), [status]);

  // What is still to come is read soonest first; what is over is read latest first.
  const time = (p: Publication) => +new Date(p.scheduledFor);
  const pending = (data ?? []).filter((p) => p.status === 'SCHEDULED' || p.status === 'UPLOADING').sort((x, y) => time(x) - time(y));
  const over = (data ?? []).filter((p) => p.status !== 'SCHEDULED' && p.status !== 'UPLOADING').sort((x, y) => time(y) - time(x));
  const parts = [
    { key: 'next', title: 'Coming up', items: pending },
    { key: 'over', title: 'Earlier', items: over },
  ].filter((part) => part.items.length > 0);
  const today = new Date().toDateString();

  return (
    <>
      <PageHead art="winter" title="Uploads" sub="Every booked and finished upload, by day." />
      {(status || data?.length !== 0) && (
      <div className="toolbar">
        <label className="sr-only" htmlFor="u-status">
          Status
        </label>
        <select id="u-status" className={`select chip ${status ? 'is-set' : ''}`} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All uploads</option>
          <option value="SCHEDULED">Scheduled</option>
          <option value="PUBLISHED">Published</option>
          <option value="FAILED">Failed</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>
      )}
      {error && <ErrorState error={error} onRetry={() => reload()} />}
      {loading && !data && <Loading />}
      {data && data.length === 0 && (
        <EmptyState
          title={status ? 'No uploads with this status' : 'Nothing booked'}
          text="Finish a video and schedule it from its Video step."
          action={
            <Link to="/projects?status=READY" className="btn btn-primary">
              See finished videos
            </Link>
          }
        />
      )}
      {parts.map((part) => (
        <section key={part.key} className="agenda-part" aria-labelledby={`up-${part.key}`}>
          <div className="block-head">
            <h2 id={`up-${part.key}`}>
              {part.title} <span className="count mono">{part.items.length}</span>
            </h2>
          </div>
          <div className="days">
            {byDay(part.items).map(([day, items]) => {
              const d = new Date(day);
              return (
                <section key={day} className="day" aria-label={d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}>
                  <h3 className="day-head">
                    <span className="day-num">{d.getDate()}</span>
                    <span className="day-name">
                      <span>{day === today ? 'Today' : d.toLocaleDateString(undefined, { weekday: 'long' })}</span>
                      <span>{d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
                    </span>
                  </h3>
                  <ul className="day-rows">
                    {items.map((p) => (
                      <li key={p.id} className="spot lit">
                        <span className="mono day-time">{new Date(p.scheduledFor).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
                        <div className="grow">
                          <Link to={`/projects/${p.projectId}`} className="cell-main truncate">
                            {p.project?.title}
                          </Link>
                          <span className="cell-sub">
                            {p.channel?.title} · {p.visibility}
                            {p.error ? ` · ${p.error}` : ''}
                          </span>
                        </div>
                        {/* What is coming up is scheduled, and a link to YouTube shows it is posted. Only the rest needs a word. */}
                        {p.status !== 'SCHEDULED' && !(p.status === 'PUBLISHED' && p.url) && <span className={`status status-${p.status}`}>{STATUS_TEXT[p.status]}</span>}
                        {p.url ? (
                          <a href={p.url} target="_blank" rel="noreferrer" className="icon-btn" aria-label={`Open ${p.project?.title ?? 'video'} on YouTube`}>
                            <Icon name="external" size={16} />
                          </a>
                        ) : (
                          <span className="icon-gap" aria-hidden="true" />
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}
