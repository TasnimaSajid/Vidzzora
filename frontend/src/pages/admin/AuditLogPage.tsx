import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api/client';
import type { AuditEntry, Paginated } from '../../api/types';
import { useApi } from '../../hooks/useApi';
import { useDebounced } from '../../hooks/useDebounced';
import { ErrorState, Loading } from '../../components/States';
import { PageHead, formatDate } from '../../components/Bits';
import { Icon } from '../../components/Icon';

const TYPES = ['VideoProject', 'Scene', 'RenderJob', 'Publication', 'Channel', 'Schedule', 'StylePreset', 'User', 'Plan', 'Settings'];
const LIMIT = 25;
const TYPE_LABELS: Record<string, string> = {
  VideoProject: 'Video',
  Scene: 'Scene',
  RenderJob: 'Render',
  Publication: 'Upload',
  Channel: 'Channel',
  Schedule: 'Schedule',
  StylePreset: 'Style',
  User: 'Person',
  Plan: 'Plan',
  Settings: 'Settings',
};

/** SCRIPT_APPROVED reads as "Script approved". The code stays in a tooltip for searching. */
function actionText(code: string): string {
  const t = code.toLowerCase().replace(/[_.]+/g, ' ').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : code;
}

export function AuditLogPage() {
  const [search, setSearch] = useState('');
  const [entityType, setEntityType] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<AuditEntry | null>(null);
  const q = useDebounced(search);

  const { data, error, loading, reload } = useApi(
    () =>
      api<Paginated<AuditEntry>>('/admin/audit-logs', {
        query: {
          search: q,
          entityType,
          from: from ? new Date(from).toISOString() : '',
          to: to ? new Date(`${to}T23:59:59`).toISOString() : '',
          page,
          limit: LIMIT,
        },
      }),
    [q, entityType, from, to, page],
  );
  const pages = data ? Math.max(1, Math.ceil(data.total / LIMIT)) : 1;
  const reset = (fn: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    fn(e.target.value);
    setPage(1);
  };

  return (
    <>
      <PageHead title="Activity log" sub="Who changed what, and when. Only admins can see this." />
      <div className="toolbar" role="search">
        <div className="search">
          <Icon name="search" size={16} />
          <label className="sr-only" htmlFor="a-search">
            Search person or action
          </label>
          <input id="a-search" className="input" type="search" placeholder="Person or action, such as approved" value={search} onChange={reset(setSearch)} />
        </div>
        <label className="sr-only" htmlFor="a-type">
          Record type
        </label>
        <select id="a-type" className={`select chip ${entityType ? 'is-set' : ''}`} value={entityType} onChange={reset(setEntityType)}>
          <option value="">All records</option>
          {TYPES.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABELS[t] ?? t}
            </option>
          ))}
        </select>
        <span className="pair">
          <label className="small" htmlFor="a-from">
            From
          </label>
          <input id="a-from" className="input chip" type="date" value={from} onChange={reset(setFrom)} />
        </span>
        <span className="pair">
          <label className="small" htmlFor="a-to">
            To
          </label>
          <input id="a-to" className="input chip" type="date" value={to} onChange={reset(setTo)} />
        </span>
      </div>
      {error && <ErrorState error={error} onRetry={() => reload()} />}
      {loading && !data ? (
        <Loading />
      ) : (
        data && (
          <div className="table-wrap" style={{ opacity: loading ? 0.6 : 1 }}>
            <table className="cards t-audit">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>Action</th>
                  <th>Record</th>
                  <th>
                    <span className="sr-only">Details</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((a) => (
                  <tr key={a.id} className="spot lit">
                    <td className="mono muted" style={{ whiteSpace: 'nowrap' }}>
                      {formatDate(a.createdAt)}
                    </td>
                    <td>{a.actorEmail}</td>
                    <td>
                      <span title={a.action}>{actionText(a.action)}</span>
                    </td>
                    <td className="muted">
                      {TYPE_LABELS[a.entityType] ?? a.entityType} <span className="mono dim">{a.entityId.slice(0, 8)}</span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn btn-sm btn-ghost" onClick={() => setOpen(a)}>
                        Details
                      </button>
                    </td>
                  </tr>
                ))}
                {data.items.length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted">
                      No entries match.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )
      )}
      {data && pages > 1 && (
        <nav className="pager" aria-label="Pages">
          <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            <Icon name="arrow-left" size={14} /> Previous
          </button>
          <span className="mono">
            {page} / {pages} · {data.total} entries
          </span>
          <button className="btn btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Next <Icon name="arrow-right" size={14} />
          </button>
        </nav>
      )}
      {open && <EntryDrawer entry={open} onClose={() => setOpen(null)} />}
    </>
  );
}

/** One log entry, in full. Closes on Escape, on the backdrop and on its button, and hands focus back. */
function EntryDrawer({ entry, onClose }: { entry: AuditEntry; onClose: () => void }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      opener?.focus?.();
    };
  }, []);
  return createPortal(
    <>
      <div className="overlay" onMouseDown={onClose} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-h">
        <div className="row between nowrap">
          <h2 id="drawer-h">{actionText(entry.action)}</h2>
          <button className="icon-btn" onClick={onClose} autoFocus aria-label="Close">
            <Icon name="x" size={18} />
          </button>
        </div>
        <dl className="kv">
          <dt>When</dt>
          <dd>{formatDate(entry.createdAt)}</dd>
          <dt>Who</dt>
          <dd>{entry.actorEmail}</dd>
          <dt>Record</dt>
          <dd>{TYPE_LABELS[entry.entityType] ?? entry.entityType}</dd>
          <dt>Record id</dt>
          <dd className="mono">{entry.entityId}</dd>
        </dl>
        <h3 className="t-label" style={{ margin: '28px 0 10px' }}>
          Details
        </h3>
        <pre>{JSON.stringify(entry.details, null, 2)}</pre>
      </aside>
    </>,
    document.body,
  );
}
