import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api/client';
import type { Paginated, Project, ProjectStatus, VideoFormat } from '../api/types';
import { FORMAT_LABELS, STATUS_LABELS } from '../api/types';
import { useApi } from '../hooks/useApi';
import { useDebounced } from '../hooks/useDebounced';
import { useLimelight } from '../hooks/useLimelight';
import { useMedia } from '../hooks/useMedia';
import { ErrorState, EmptyState, SkeletonGrid } from '../components/States';
import { PageHead, StatusBadge, formatDate, shapeOf } from '../components/Bits';
import { ProjectPoster } from '../components/Poster';
import { ShortRect } from '../components/ShortRect';
import { Icon } from '../components/Icon';

const LIMIT = 12;
const VIEW_KEY = 'vidzzora.projects.view';

export function ProjectsPage() {
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('search') ?? '');
  const [picked, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'));
  // A phone is too narrow for the table, so it always gets the pictures; the choice is kept for wider screens.
  const narrow = useMedia('(max-width: 719px)');
  const view = narrow ? 'grid' : picked;
  const seg = useRef<HTMLDivElement>(null);
  useLimelight(seg, `${view}:${narrow}`, { item: 'button', on: '[aria-pressed="true"]', follow: false });
  const q = useDebounced(search, 300);
  const status = params.get('status') ?? '';
  const format = params.get('format') ?? '';
  const aspect = params.get('aspect') ?? '';
  const page = Number(params.get('page') ?? 1);

  const { data, error, loading, reload } = useApi(
    () => api<Paginated<Project>>('/projects', { query: { search: q, status, format, aspect, page, limit: LIMIT } }),
    [q, status, format, aspect, page],
  );

  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    if (k !== 'page') next.delete('page');
    setParams(next, { replace: true });
  };
  const pickView = (v: 'grid' | 'list') => {
    setView(v);
    localStorage.setItem(VIEW_KEY, v);
  };

  const pages = data ? Math.max(1, Math.ceil(data.total / LIMIT)) : 1;
  const filtered = Boolean(q || status || format || aspect);

  return (
    <>
      <PageHead art="summer" title="Projects" sub={data ? `${data.total} ${data.total === 1 ? 'video' : 'videos'}${filtered ? ' match' : ''}` : ' '} />

      <div className="toolbar is-even" role="search">
        <div className="search">
          <Icon name="search" size={16} />
          <label className="sr-only" htmlFor="search">
            Search projects
          </label>
          <input
            id="search"
            className="input"
            type="search"
            placeholder="Search by title or topic"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setParam('page', '');
            }}
          />
        </div>
        <label className="sr-only" htmlFor="f-status">
          Status
        </label>
        <select id="f-status" className={`select chip ${status ? 'is-set' : ''}`} value={status} onChange={(e) => setParam('status', e.target.value)}>
          <option value="">Status</option>
          {(Object.keys(STATUS_LABELS) as ProjectStatus[]).map((s) => (
            <option key={s} value={s}>
              {STATUS_LABELS[s]}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="f-format">
          Format
        </label>
        <select id="f-format" className={`select chip ${format ? 'is-set' : ''}`} value={format} onChange={(e) => setParam('format', e.target.value)}>
          <option value="">Format</option>
          {(Object.keys(FORMAT_LABELS) as VideoFormat[]).map((f) => (
            <option key={f} value={f}>
              {FORMAT_LABELS[f]}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="f-aspect">
          Shape
        </label>
        <select id="f-aspect" className={`select chip ${aspect ? 'is-set' : ''}`} value={aspect} onChange={(e) => setParam('aspect', e.target.value)}>
          <option value="">Shape</option>
          <option value="LANDSCAPE">Wide (16:9)</option>
          <option value="PORTRAIT">Upright (9:16)</option>
        </select>
        {filtered && (
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setSearch('');
              setParams({}, { replace: true });
            }}
          >
            Clear
          </button>
        )}
        {!narrow && (
          <div className="seg push limelight is-thumb" role="group" aria-label="View" ref={seg}>
            <button aria-pressed={view === 'grid'} onClick={() => pickView('grid')} aria-label="Grid view">
              <Icon name="grid" size={15} />
            </button>
            <button aria-pressed={view === 'list'} onClick={() => pickView('list')} aria-label="List view">
              <Icon name="rows" size={15} />
            </button>
          </div>
        )}
      </div>

      {error && <ErrorState error={error} onRetry={() => reload()} />}
      {loading && !data && <SkeletonGrid />}
      {data &&
        data.items.length === 0 &&
        (filtered ? (
          <EmptyState
            title="No matches"
            text="Try another search or clear the filters."
            action={
              <button
                className="btn"
                onClick={() => {
                  setSearch('');
                  setParams({}, { replace: true });
                }}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <EmptyState
            title="No videos yet"
            text="Say what the video is about and pick a style. Vidzzora writes the script."
            action={
              <Link to="/projects/new" className="btn btn-primary">
                Make your first video
              </Link>
            }
          />
        ))}

      {data && data.items.length > 0 && view === 'grid' && (
        <div className="project-grid" style={{ opacity: loading ? 0.6 : 1 }}>
          {data.items.map((p) => (
            <Link key={p.id} to={`/projects/${p.id}`} className="project-card">
              <span className="frame">
                {p.aspect === 'PORTRAIT' ? <ShortRect project={p} showDuration /> : <ProjectPoster project={p} cover />}
              </span>
              <span className="project-words">
                <span className="project-title clamp-2">{p.title}</span>
                <span className="project-meta">
                  <StatusBadge status={p.status} />
                  <span>
                    {p.durationSeconds ? p.preset.name : `${p.preset.name} · ${p.targetMinutes} min`}
                  </span>
                </span>
              </span>
            </Link>
          ))}
        </div>
      )}

      {data && data.items.length > 0 && view === 'list' && (
        <div className="table-wrap" style={{ opacity: loading ? 0.6 : 1 }}>
          <table>
            <thead>
              <tr>
                <th>Title</th>
                <th>Status</th>
                <th>Style</th>
                <th>Shape</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p.id} className="spot lit">
                  <td>
                    <Link to={`/projects/${p.id}`} className="list-title">
                      <span className="list-pic">
                        <span className="frame">
                          {p.aspect === 'PORTRAIT' ? <ShortRect project={p} width={240} /> : <ProjectPoster project={p} width={240} showDuration={false} bare cover />}
                        </span>
                      </span>
                      <span className="cell-main clamp-2">{p.title}</span>
                    </Link>
                  </td>
                  <td>
                    <StatusBadge status={p.status} />
                  </td>
                  <td className="muted">{p.preset.name}</td>
                  <td className="mono muted">{shapeOf(p.aspect)}</td>
                  <td className="cell-sub">{formatDate(p.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data && pages > 1 && (
        <nav className="pager" aria-label="Pages">
          <button className="btn btn-sm" disabled={page <= 1} onClick={() => setParam('page', String(page - 1))}>
            <Icon name="arrow-left" size={14} /> Previous
          </button>
          <span className="mono">
            {page} / {pages}
          </span>
          <button className="btn btn-sm" disabled={page >= pages} onClick={() => setParam('page', String(page + 1))}>
            Next <Icon name="arrow-right" size={14} />
          </button>
        </nav>
      )}
    </>
  );
}
