import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api/client';
import type { DashboardStats, Paginated, Preset, Project, ProjectStatus, Publication } from '../api/types';
import { FORMAT_LABELS, STATUS_LABELS, besideName } from '../api/types';
import { useApi } from '../hooks/useApi';
import { useInterval } from '../hooks/useInterval';
import { useAuth } from '../context/AuthContext';
import { ErrorState, Loading } from '../components/States';
import { Count, formatDate } from '../components/Bits';
import { HomeHero } from '../components/HomeHero';
import { PresetPoster, ProjectPoster, glassCover, styleCover } from '../components/Poster';
import { ShortRect } from '../components/ShortRect';
import '../styles/category-glass.css';
import '../styles/home-cards.css';
import { STEPS } from '../brand/examples';

/** Engine stage names as the Render step shows them. */
const STAGE_NAMES: Record<string, string> = {
  voice: 'Voice',
  images: 'Pictures',
  review: 'Your review',
  captions: 'Captions',
  clips: 'Clips',
  assemble: 'Assembly',
  package: 'Package',
  qa: 'Checks',
};

/** The next few bookings, soonest first, whatever order the list arrived in. */
const soonest = (list: Publication[]) => [...list].sort((a, b) => +new Date(a.scheduledFor) - +new Date(b.scheduledFor)).slice(0, 5);

/** Home says what needs review, offers the next video, then lists renders and uploads. */
export function DashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const stats = useApi(() => api<DashboardStats>('/dashboard'));
  const review = useApi(async () => {
    const [made, scripted, images] = await Promise.all([
      api<Paginated<Project>>('/projects', { query: { status: 'READY', autoState: 'review', limit: 20 } }),
      api<Paginated<Project>>('/projects', { query: { status: 'SCRIPTED', limit: 5 } }),
      api<Paginated<Project>>('/projects', { query: { status: 'IMAGES_REVIEW', limit: 5 } }),
    ]);
    // Finished videos come first, the one that posts soonest on top.
    const soon = made.items.filter((p) => p.scheduleId).sort((a, b) => (a.postAt ?? '').localeCompare(b.postAt ?? ''));
    return [...soon, ...images.items, ...scripted.items].filter((p) => p.ownerId === user?.id && p.autoState !== 'running');
  });
  const uploads = useApi(() => api<Publication[]>('/publications', { query: { status: 'SCHEDULED' } }));
  const presets = useApi(() => api<Preset[]>('/presets'));

  const rendering = (stats.data?.projectsByStatus.RENDERING ?? 0) > 0;
  useInterval(
    () => {
      stats.reload(true);
      review.reload(true);
    },
    rendering ? 4000 : 30_000,
    true,
  );

  if (stats.loading && !stats.data) return <Loading />;
  if (stats.error) return <ErrorState error={stats.error} onRetry={() => stats.reload()} />;
  const s = stats.data!;
  const by = s.projectsByStatus;
  const needs = review.data ?? [];
  const waiting = review.loading && !review.data;
  // What waits for a review has its own part below, so it is not counted here as well.
  const nonZero = (Object.keys(STATUS_LABELS) as ProjectStatus[]).filter((k) => (by[k] ?? 0) > 0 && k !== 'SCRIPTED' && k !== 'IMAGES_REVIEW');
  const recent = s.recentRenders.filter((j) => !needs.some((p) => p.id === j.projectId));
  // The renders come without their style, which is needed to show its cover while a video has no picture.
  const withStyle = (j: (typeof recent)[number]) => {
    const preset = j.project && presets.data?.find((x) => x.id === j.project!.presetId);
    return j.project && preset ? { ...j, project: { ...j.project, preset } } : j;
  };
  // Nothing made yet: the page shows the way in, not a set of empty lists.
  const firstRun = s.totalProjects === 0;

  return (
    <>
      <HomeHero
        title={firstRun ? 'Make your first video' : 'Make your next video'}
        onStart={(topic) => navigate(topic ? `/projects/new?topic=${encodeURIComponent(topic)}` : '/projects/new')}
      />
      <div className="wrap">
        {!firstRun && (
          <p className="home-line" aria-label="Projects by status">
            <Link to="/projects">
              <Count value={s.totalProjects} /> {s.totalProjects === 1 ? 'project' : 'projects'}
            </Link>
            {nonZero.map((k) => (
              <Link key={k} to={`/projects?status=${k}`} className={`status status-${k}`}>
                <Count value={by[k] ?? 0} /> {STATUS_LABELS[k].toLowerCase()}
              </Link>
            ))}
          </p>
        )}

      {(waiting || needs.length > 0) && (
        <section className="block" aria-labelledby="needs-h">
          <div className="block-head">
            <h2 id="needs-h">
              Needs review {needs.length > 0 && <span className="count mono">{needs.length}</span>}
            </h2>
          </div>
          {waiting ? (
            <div className="skeleton" style={{ height: 320 }} />
          ) : (
            <div className="needs">
              {needs.map((p) => (p.aspect === 'PORTRAIT' ? <ShortCard key={p.id} project={p} /> : <NeedCard key={p.id} project={p} />))}
            </div>
          )}
        </section>
      )}

      <StyleRow />

      {firstRun ? (
        <FirstRun />
      ) : (
        <div className="home-cols">
          <section className="block" aria-labelledby="rec-h">
            <div className="block-head">
              <h2 id="rec-h">Recent renders</h2>
            </div>
            {s.recentRenders.length === 0 ? (
              <p className="quiet">
                No renders yet. <Link to="/projects/new" className="link">Make a video</Link>, approve its script and start your first render.
              </p>
            ) : recent.length === 0 ? (
              <p className="quiet">Your latest renders are waiting for you above.</p>
            ) : (
              <div className="renders">
                {recent.map(withStyle).map((j) => (
                  <Link key={j.id} to={`/projects/${j.projectId}`} className="render" title={j.project?.title}>
                    <div className="frame">{!j.project ? <div className="poster" /> : j.project.aspect === 'PORTRAIT' ? <ShortRect project={j.project} showDuration /> : <ProjectPoster project={j.project} width={480} cover />}</div>
                    <span className="render-words">
                      <span className="render-title truncate">{j.project?.title}</span>
                      {j.state === 'waiting_for_review' ? (
                        <span className="render-sub render-wait">Waiting for your picture check</span>
                      ) : j.progress < 100 && j.state !== 'failed' ? (
                        <span className="render-live" aria-label={`${j.progress}% done`}>
                          <span className="progress">
                            <span style={{ width: `${j.progress}%` }} />
                          </span>
                          <span className="mono">
                            {STAGE_NAMES[j.stage] ?? j.stage} · {j.progress}%
                          </span>
                        </span>
                      ) : (
                        <span className={`render-sub ${j.state === 'failed' ? 'text-danger' : ''}`}>
                          {j.state === 'failed' ? 'Stopped · open it to try again' : `Finished ${formatDate(j.finishedAt ?? j.createdAt)}`}
                        </span>
                      )}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </section>

          <section className="block" aria-labelledby="up-h">
            <div className="block-head">
              <h2 id="up-h">Next uploads</h2>
            </div>
            {uploads.error ? (
              <ErrorState error={uploads.error} />
            ) : !uploads.data ? (
              <Loading />
            ) : uploads.data.length === 0 ? (
              <p className="quiet">Nothing is booked. Finish a video and schedule it on a channel.</p>
            ) : (
              <ol className="agenda">
                {soonest(uploads.data).map((u) => (
                  <li key={u.id}>
                    <span className="agenda-when">
                      <span className="mono">{new Date(u.scheduledFor).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
                      <span>{formatDate(u.scheduledFor, false)}</span>
                    </span>
                    <span className="agenda-what">
                      <Link to={`/projects/${u.projectId}`} className="truncate">
                        {u.project?.title}
                      </Link>
                      <span>
                        {u.channel?.title} · {u.visibility}
                      </span>
                    </span>
                  </li>
                ))}
                <li className="agenda-all">
                  <Link to="/uploads">All uploads</Link>
                </li>
              </ol>
            )}
          </section>
        </div>
      )}

      </div>
    </>
  );
}

/**
 * The opening of a script, for the card that asks you to read it. The project list carries no scenes,
 * so the script is fetched once per card; while it loads, or if it cannot, the card simply has no words behind it.
 */
function useOpening(p: Project): { lines: string[]; count: number } | null {
  const wanted = p.status === 'SCRIPTED';
  const [got, setGot] = useState<{ id: string; lines: string[]; count: number } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    api<Project>(`/projects/${p.id}`)
      .then((full) => {
        const scenes = full.scenes ?? [];
        const lines = scenes
          .slice(0, 3)
          .map((sc) => sc.narration)
          .filter(Boolean);
        if (live) setGot({ id: p.id, lines, count: scenes.length });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [p.id, p.updatedAt, wanted]);
  return wanted && got && got.id === p.id ? got : null;
}

/** What the card's one button says. It is also the only place that says what is waiting. */
const reviewAction = (p: Project) => (p.status === 'READY' ? 'Watch and approve' : p.status === 'IMAGES_REVIEW' ? 'Review pictures' : 'Read the script');

/** A short that needs review: a wide rectangle in the picture's own colour, with the words beside the picture. */
function ShortCard({ project: p }: { project: Project }) {
  const action = reviewAction(p);
  return (
    <article className="need-short">
      <ShortRect project={p} scrub={false}>
        <h3 className="need-title">{p.title}</h3>
        {p.centralQuestion && <p className="need-quote">{p.centralQuestion}</p>}
        <span className="need-meta">
          {FORMAT_LABELS[p.preset.format]} · {p.targetMinutes} min
          {p.status === 'READY' && p.postAt ? ` · posts ${formatDate(p.postAt)}` : ''}
        </span>
        <Link to={`/projects/${p.id}`} className="btn btn-primary" aria-label={`${action}: ${p.title}`}>
          {action}
        </Link>
      </ShortRect>
    </article>
  );
}

/** One wide project that needs review, shown with its first picture or the opening lines of its script. */
function NeedCard({ project: p }: { project: Project }) {
  const made = p.status === 'READY';
  const images = p.status === 'IMAGES_REVIEW' || made;
  const opening = useOpening(p);
  const count = opening?.count ?? p.scenes?.length ?? 0;
  // A video with no pictures of its own yet stands behind its category's glass.
  const cover = images ? undefined : styleCover(p.preset);
  const action = reviewAction(p);
  return (
    <article className={`need spot ${images ? 'is-pictures' : 'is-script'}`}>
      <ProjectPoster project={p} width={1280} bare showDuration={false} scrub={false} />
      {cover && (
        <>
          <img className="need-cover" src={cover.src} alt="" style={{ objectPosition: cover.focus }} />
          <img className="need-cover need-glass" src={glassCover(cover.src)} alt="" />
        </>
      )}
      <i className="need-haze" aria-hidden="true" />
      {opening && opening.lines.length > 0 && (
        <ol className="need-script" aria-hidden="true">
          {opening.lines.map((line, i) => (
            <li key={i}>
              <span className="mono">{String(i + 1).padStart(2, '0')}</span>
              {line}
            </li>
          ))}
        </ol>
      )}
      <i className="spot-light" aria-hidden="true" />
      <div className="need-over">
        <h3 className="need-title">{p.title}</h3>
        {p.centralQuestion && <p className="need-quote">{p.centralQuestion}</p>}
        <div className="need-foot">
          <span className="need-meta">
            {FORMAT_LABELS[p.preset.format]} · {p.targetMinutes} min
            {count > 0 ? ` · ${count} scenes` : ''}
            {made && p.postAt ? ` · posts ${formatDate(p.postAt)}` : ''}
          </span>
          <Link to={`/projects/${p.id}`} className="btn btn-light" aria-label={`${action}: ${p.title}`}>
            {action}
          </Link>
        </div>
      </div>
    </article>
  );
}

/** Every style a video can be made in, one press away. Each card opens the new video form with that style picked. */
function StyleRow() {
  const presets = useApi(() => api<Preset[]>('/presets'));
  const list = presets.data?.filter((p) => p.isActive) ?? [];
  if (list.length === 0) return null;
  return (
    <section className="block" aria-labelledby="styles-h">
      <div className="block-head">
        <h2 id="styles-h">Start with a style</h2>
      </div>
      <ul className="style-row">
        {list.map((p) => (
          <li key={p.id}>
            <Link to={`/projects/new?style=${p.id}`} className="style-tile">
              <PresetPoster preset={p} />
              <span className="preset-over">
                <span className="preset-name">{p.name}</span>
                <span className="preset-format">
                  {besideName(p, `${p.defaultMinutes} min`)}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Shown until the first project exists: one picture and the four moments of making a video. */
function FirstRun() {
  return (
    <section className="firstrun" aria-labelledby="first-h">
      <div className="firstrun-picture">
        <img src="/art/first-run.jpg" alt="" />
      </div>
      <div className="firstrun-over">
        <h2 id="first-h">How it works</h2>
        <ol>
          {STEPS.map((step, i) => (
            <li key={step.title}>
              <span className="mono">{String(i + 1).padStart(2, '0')}</span>
              <strong>{step.title}</strong>
              <span>{step.text}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
