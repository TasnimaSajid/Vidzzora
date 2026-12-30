import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, mediaUrl } from '../api/client';
import { useProjectMedia } from '../components/Poster';
import { Player } from '../components/Player';
import type { Project, ProjectMedia, ProjectStatus, Scene, ScriptProblem } from '../api/types';
import { MOTION_LABELS, STAGES, VISUAL_LABELS, besideName } from '../api/types';
import { useApi } from '../hooks/useApi';
import { useInterval } from '../hooks/useInterval';
import { useLimelight } from '../hooks/useLimelight';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { ErrorState, EmptyState, Loading, Spinner } from '../components/States';
import { LimitCard } from '../components/LimitCard';
import { explain } from '../api/problems';
import { Button, ConfirmDialog, Dialog, StatusBadge, formatDate } from '../components/Bits';
import { Icon } from '../components/Icon';
import { SlidePicture } from '../components/SlidePicture';
import { slideCaption, slideOf } from '../components/slideSpec';
import { NarrationPanel } from '../components/NarrationPanel';
import { ShortWorkspace } from '../components/ShortWorkspace';
import { PostPanel, ReviewPanel, YouTubeDetails } from '../components/YouTubePost';
import {
  CentralQuestion,
  EDITABLE,
  FailedNote,
  LIVE,
  PromptDialog,
  STAGE_LABELS,
  SceneDialog,
  canRewriteScene,
  errText,
  isTechnical,
  needsApproval,
  sentence,
  two,
  usePictures,
  useRenderWork,
  useScriptWork,
  wordCount,
} from '../components/projectWork';

type Step = 'script' | 'render' | 'review' | 'video';
function defaultStep(s: ProjectStatus): Step {
  if (s === 'IMAGES_REVIEW') return 'review';
  if (s === 'RENDERING' || s === 'APPROVED' || s === 'FAILED') return 'render';
  if (s === 'READY' || s === 'PUBLISHED') return 'video';
  return 'script';
}
/** The step where the project waits on its owner, if it does. */
function waitingStep(s: ProjectStatus, toApprove: boolean): Step | null {
  if (toApprove) return 'video';
  if (s === 'SCRIPTED') return 'script';
  if (s === 'APPROVED') return 'render';
  if (s === 'IMAGES_REVIEW') return 'review';
  return null;
}

export function ProjectDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const project = useApi(() => api<Project>(`/projects/${id}`), [id]);
  const [step, setStep] = useState<Step | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const p = project.data;
  const auto = p?.autoState === 'running' && !['READY', 'PUBLISHED'].includes(p.status);
  const live = p ? LIVE.includes(p.status) || auto : false;
  useInterval(() => project.reload(true), 2500, live);

  // Follow the project to the next step when its status moves on.
  const [lastStatus, setLastStatus] = useState<ProjectStatus | null>(null);
  useEffect(() => {
    if (p && p.status !== lastStatus) {
      if (lastStatus) setStep(defaultStep(p.status));
      setLastStatus(p.status);
    }
  }, [p, lastStatus]);

  // A light rests on the open step and slides to the one under the pointer.
  const stepsNav = useRef<HTMLElement>(null);
  useLimelight(stepsNav, `${p?.id ?? ''}:${step ?? p?.status ?? ''}`, { item: 'button', on: '[aria-current]' });

  if (project.loading && !p) return <Loading />;
  if (project.error) return <ErrorState error={project.error} onRetry={() => project.reload()} />;
  if (!p) return null;
  const current = step ?? defaultStep(p.status);
  const isOwner = p.ownerId === user?.id;
  const waiting = auto ? null : waitingStep(p.status, needsApproval(p));

  const remove = async () => {
    setDeleting(true);
    try {
      await api(`/projects/${p.id}`, { method: 'DELETE' });
      toast('success', 'Project deleted.');
      navigate('/projects');
    } catch (e) {
      toast('error', errText(e), { error: e });
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  // A render pauses half-way for the picture check, so Render is only done once the video is made.
  // Steps that cannot be used yet are dimmed and say why on hover; they still open, to show what comes next.
  const made = ['READY', 'PUBLISHED'].includes(p.status);
  const steps: { key: Step; label: string; done: boolean; locked?: string; note?: string }[] = [
    { key: 'script', label: 'Script', done: !['DRAFT', 'SCRIPTED', 'FAILED'].includes(p.status) },
    {
      key: 'render',
      label: 'Render',
      done: made,
      locked: ['DRAFT', 'SCRIPTED'].includes(p.status) ? 'Approve the script first' : undefined,
      note: p.status === 'IMAGES_REVIEW' ? 'Paused' : p.status === 'RENDERING' ? 'Working' : undefined,
    },
    {
      key: 'review',
      label: 'Pictures',
      done: made,
      locked: ['DRAFT', 'SCRIPTED', 'APPROVED', 'FAILED'].includes(p.status) ? 'Pictures appear once the render reaches them' : undefined,
    },
    { key: 'video', label: 'Video', done: p.status === 'PUBLISHED', locked: made ? undefined : 'The video appears once it is made' },
  ];

  const short = p.aspect === 'PORTRAIT';
  const back = (
    <Link to="/projects" className="back">
      <Icon name="chevron-left" size={16} /> Projects
    </Link>
  );
  const head = (
    <header className="work-head">
      {!short && back}
      <div className="work-title">
        <h1 className="t-h1">{p.title}</h1>
        <div className="page-actions">
          {EDITABLE.includes(p.status) && (
            <Link to={`/projects/${p.id}/edit`} className="btn btn-ghost btn-sm">
              <Icon name="edit" size={15} /> Edit details
            </Link>
          )}
          {p.status !== 'RENDERING' && (
            <button className="btn btn-ghost btn-sm text-danger" onClick={() => setConfirmDelete(true)}>
              <Icon name="trash" size={15} /> Delete
            </button>
          )}
        </div>
      </div>
      <p className="work-meta">
        {/* "Ready" would argue with the panel that asks for approval. The player shows how long a finished video is. */}
        {!needsApproval(p) && <StatusBadge status={p.status} />}
        <span>{[p.preset.name, besideName(p.preset, ...(made ? [] : [`${p.targetMinutes} min`]))].filter(Boolean).join(' · ')}</span>
      </p>
    </header>
  );
  const autopilot = <AutopilotNote project={p} isOwner={isOwner} onChange={() => project.reload(true)} />;
  const deletion = confirmDelete && (
        <ConfirmDialog
          title="Delete this project?"
          text={`"${p.title}" and all its scenes will be removed. This cannot be undone.`}
          busy={deleting}
          onConfirm={remove}
          onClose={() => setConfirmDelete(false)}
        />
      );

  // A short is one upright picture, so it has a page of its own shape: the video on the left, all the rest beside it.
  if (short) {
    return (
      <>
        {back}
        <ShortWorkspace key={p.id} project={p} isOwner={isOwner} head={head} note={autopilot} onChange={() => project.reload(true)} />
        {deletion}
      </>
    );
  }

  return (
    <>
      {head}

      {autopilot}

      <nav className="steps limelight is-thumb" aria-label="Project steps" ref={stepsNav}>
        {steps.map((s, i) => (
          <button
            key={s.key}
            className={`step ${s.done ? 'is-done' : ''} ${s.locked && current !== s.key ? 'is-locked' : ''}`}
            aria-current={current === s.key ? 'step' : undefined}
            title={s.locked}
            onClick={() => setStep(s.key)}
          >
            <span className="step-n" aria-hidden="true">
              {s.done ? <Icon name="check" size={13} /> : i + 1}
            </span>
            <span className="step-label">{s.label}</span>
            {s.done && <span className="sr-only">, done</span>}
            {s.locked && <span className="sr-only">, {s.locked.toLowerCase()}</span>}
            {waiting === s.key && current !== s.key ? <span className="step-wait">Needs review</span> : s.note && <span className="step-note">{s.note}</span>}
          </button>
        ))}
      </nav>

      {current === 'script' && <ScriptStep project={p} isOwner={isOwner} onChange={() => project.reload(true)} onOpenRender={() => setStep('render')} />}
      {current === 'render' && <RenderStep project={p} onChange={() => project.reload(true)} />}
      {current === 'review' && <ReviewStep project={p} isOwner={isOwner} onChange={() => project.reload(true)} />}
      {current === 'video' && <VideoStep project={p} onChange={() => project.reload(true)} />}

      {deletion}
    </>
  );
}

/** For videos from a schedule: says that Vidzzora is making this one, what it is waiting for, and how to take over. */
function AutopilotNote({ project: p, isOwner, onChange }: { project: Project; isOwner: boolean; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const running = p.autoState === 'running';
  if (!(running || p.autoState === 'stopped') || ['READY', 'PUBLISHED'].includes(p.status)) return null;

  const set = async (on: boolean) => {
    setBusy(true);
    try {
      await api(`/projects/${p.id}/autopilot`, { method: 'POST', body: { on } });
      onChange();
    } catch (e) {
      toast('error', errText(e));
    } finally {
      setBusy(false);
    }
  };
  // The list of services in brackets and "try again" are no use here: it tries again by itself.
  const reason = sentence(p.autoNote?.replace(/ \(.*\)/, '').replace(/ Wait a minute and try again\.?$/, ''));

  return (
    <div className={`note auto-note ${running ? '' : 'note-error'}`} role="status">
      <div>
        <strong>{running ? 'Vidzzora is making this video by itself.' : 'Vidzzora could not finish this video by itself.'}</strong>{' '}
        {running && p.autoNote && explain(p.autoNote).kind === 'image_account'
          ? 'It carries on once your Cloudflare account is connected.'
          : running
            ? p.autoNextAt
              ? `${reason ?? ''} It tries again ${formatDate(p.autoNextAt)}.`
              : p.postAt
                ? `It is planned to post ${formatDate(p.postAt)}.`
                : 'You do not need to press anything.'
            : reason}
      </div>
      {isOwner && (
        <Button size="sm" busy={busy} onClick={() => set(!running)}>
          {running ? 'Let me check it myself' : 'Try again'}
        </Button>
      )}
    </div>
  );
}

/**
 * The one decision a step waits for. It is written first in the page, so it is read first,
 * and it rests on the bottom edge of the screen while you scroll the work it is about.
 */
function Dock({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <section className="dock" aria-label="Needs review">
      <div className="dock-text">
        <strong>{title}</strong>
        <span>{text}</span>
      </div>
      {children}
    </section>
  );
}

/* ------------------------------ Script ------------------------------ */

const JOB_STATE_LABELS: Record<string, string> = {
  queued: 'Waiting',
  running: 'Working',
  succeeded: 'Done',
  failed: 'Stopped',
  canceled: 'Cancelled',
  cancelled: 'Cancelled',
  waiting_for_review: 'Paused for picture check',
};

function ScriptStep({ project: p, isOwner, onChange, onOpenRender }: { project: Project; isOwner: boolean; onChange: () => void; onOpenRender: () => void }) {
  const { scenes, lint, busy, confirmRegen, setConfirmRegen, generate, fix, approve, move, problemsFor, general, problemScenes, fixable } = useScriptWork(p, onChange);
  const [adding, setAdding] = useState(false);
  const editable = EDITABLE.includes(p.status);
  // Once the engine has drawn a scene, the storyboard shows its real picture beside the narration.
  const media = useProjectMedia(p, true);
  const pictureFor = (i: number) => {
    const img = media?.scenes.find((x) => x.index === i);
    return media && img?.hasImage ? mediaUrl(p.id, `scene/${i}`, media.token, { w: 480, v: img.version ?? undefined }) : null;
  };
  const canApprove = isOwner && p.status === 'SCRIPTED' && lint.data?.ok;

  if (scenes.length === 0) {
    return (
      <EmptyState
        title={p.autoState === 'running' ? 'The script is being written' : 'No script yet'}
        text="Vidzzora writes the scenes for you: narration, picture prompts and camera moves. You can edit everything after."
        action={
          editable && p.autoState !== 'running' ? (
            <Button variant="primary" busy={busy === 'gen'} onClick={generate}>
              <Icon name="sparkle" size={16} /> Write the script
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="work-step">
      {p.status === 'SCRIPTED' && p.autoState !== 'running' && (
        <Dock
          title="Read the script"
          text={
            !isOwner
              ? 'Only the project owner can approve.'
              : lint.data?.ok
                ? 'Every rule passes. Nothing renders until you approve.'
                : !lint.data
                  ? 'Checking the script…'
                  : problemScenes.length
                    ? `Scene${problemScenes.length === 1 ? '' : 's'} ${problemScenes.join(', ')} ${problemScenes.length === 1 ? 'needs' : 'need'} a rewrite first, marked in red.`
                    : 'The script needs a rewrite first.'
          }
        >
          {isOwner && fixable > 0 && (
            <Button variant="primary" disabled={busy !== null} busy={busy === 'fix'} onClick={() => fix()}>
              <Icon name="sparkle" size={16} /> {fixable === 1 ? 'Rewrite the marked scene' : `Rewrite ${fixable} marked scenes`}
            </Button>
          )}
          <Button variant={fixable > 0 ? undefined : 'primary'} disabled={!canApprove} busy={busy === 'approve'} onClick={approve}>
            <Icon name="check" size={16} /> Approve script
          </Button>
        </Dock>
      )}
      {p.status === 'APPROVED' && (
        <div className="note note-ok">
          <div>Editing a scene sends it back for approval.</div>
        </div>
      )}
      {p.status === 'FAILED' && <FailedNote project={p} onOpenRender={onOpenRender} />}
      {!editable && (
        <div className="note">
          <div>
            {p.status === 'RENDERING' || p.status === 'IMAGES_REVIEW'
              ? "The script can't be changed while the video is being made."
              : "The video is finished, so the script can't be changed."}
          </div>
        </div>
      )}

      <CentralQuestion project={p} editable={editable} onChange={onChange} />

      <NarrationPanel project={p} isOwner={isOwner} onChange={onChange} />

      {general.length > 0 && (
        <div className="note note-error" role="alert">
          <div>
            {general.map((g) => (
              <div key={g.rule}>{g.message}</div>
            ))}
          </div>
        </div>
      )}

      <div className="block-head board-head">
        <h2>
          Storyboard <span className="count mono">{scenes.length} scenes</span>
        </h2>
        {editable && (
          <div className="page-actions">
            <button className="btn btn-sm" onClick={() => setConfirmRegen(true)}>
              <Icon name="sparkle" size={15} /> Rewrite script
            </button>
            <button className="btn btn-sm" onClick={() => setAdding(true)}>
              <Icon name="plus" size={15} /> Add scene
            </button>
          </div>
        )}
      </div>

      <div className={`board ${p.aspect === 'PORTRAIT' ? 'is-portrait' : ''}`}>
        {scenes.map((s) => (
          <SceneRow
            key={s.id}
            scene={s}
            project={p}
            editable={editable}
            problems={editable ? problemsFor(s.index) : []}
            total={scenes.length}
            picture={pictureFor(s.index)}
            busy={busy}
            onMove={move}
            onRewrite={() => fix(s)}
            onRewriteScript={() => setConfirmRegen(true)}
            onSaved={() => {
              onChange();
              lint.reload(true);
            }}
          />
        ))}
      </div>

      {adding && (
        <SceneDialog
          project={p}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            onChange();
            lint.reload(true);
          }}
        />
      )}
      {confirmRegen && (
        <ConfirmDialog
          title="Rewrite the whole script?"
          text="All current scenes will be replaced with a new script."
          confirmLabel="Rewrite"
          busy={busy === 'gen'}
          onConfirm={generate}
          onClose={() => setConfirmRegen(false)}
        />
      )}
    </div>
  );
}

function SceneRow({
  scene: s,
  project,
  editable,
  problems,
  total,
  busy,
  onMove,
  onRewrite,
  onRewriteScript,
  onSaved,
  picture,
}: {
  scene: Scene;
  project: Project;
  editable: boolean;
  problems: ScriptProblem[];
  total: number;
  busy: string | null;
  picture: string | null;
  onMove: (s: Scene, dir: -1 | 1) => void;
  onRewrite: () => void;
  onRewriteScript: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [openPrompt, setOpenPrompt] = useState(false);
  const [openSlide, setOpenSlide] = useState(false);
  const slide = slideOf(project.scenes ?? [], s);
  const portrait = project.aspect === 'PORTRAIT';
  const words = wordCount(s.narration);
  // Pictures are only drawn once the script is approved, so before then the frame says so instead of looking broken.
  const beforeApproval = ['DRAFT', 'SCRIPTED'].includes(project.status);

  const del = async () => {
    setDeleting(true);
    try {
      await api(`/scenes/${s.id}`, { method: 'DELETE' });
      toast('success', `Scene ${s.index} deleted.`);
      onSaved();
    } catch (e) {
      toast('error', errText(e), { error: e });
    } finally {
      setDeleting(false);
      setConfirmDel(false);
    }
  };

  return (
    <article className={`scene ${problems.length ? 'has-problem' : ''}`} aria-label={`Scene ${s.index}`}>
      <div className="scene-frame">
        {picture ? (
          <img src={picture} alt={s.imagePrompt} loading="lazy" />
        ) : slide ? (
          <button type="button" className="slide-open" onClick={() => setOpenSlide(true)} aria-label={`Show the slide of scene ${s.index} larger`}>
            <SlidePicture spec={slide} portrait={portrait} />
          </button>
        ) : (
          <span className="scene-empty" aria-hidden="true">
            <Icon name="image" size={18} />
            {s.visual === 'ai_image' ? (beforeApproval ? 'Drawn after you approve' : 'No picture yet') : VISUAL_LABELS[s.visual]}
          </span>
        )}
      </div>
      <div className="scene-body">
        <p className="scene-idx">
          <span className="mono">{two(s.index)}</span>
          <span>{s.section}</span>
          {s.title && <span className="scene-card-title">“{s.title}”</span>}
        </p>
        <p className="scene-line">{s.narration}</p>
        {slide ? (
          <p className="scene-picture">
            <span className="scene-picture-label">Slide</span> {slideCaption(slide)}
          </p>
        ) : s.visual === 'code' ? (
          <p className="scene-picture">This slide can't be drawn. Edit the scene and paste the code to show.</p>
        ) : (
          <p className="scene-picture">
            <span className="scene-picture-label">Picture</span>{' '}
            {s.visual === 'ai_image' ? (
              s.imagePrompt.length > 150 && !openPrompt ? (
                <>
                  {s.imagePrompt.slice(0, s.imagePrompt.lastIndexOf(' ', 140))}…{' '}
                  <button type="button" className="link" onClick={() => setOpenPrompt(true)}>
                    Show all
                  </button>
                </>
              ) : (
                s.imagePrompt
              )
            ) : (
              VISUAL_LABELS[s.visual]
            )}
          </p>
        )}
        <p className="scene-meta">
          <span>Camera: {MOTION_LABELS[s.motion].toLowerCase()}</span>
          {s.timelineDate && (
            <span>
              Date: {s.timelineDate}
              {s.timelineLabel ? `, ${s.timelineLabel}` : ''}
            </span>
          )}
          <span className={words < 12 || words > 30 ? 'text-danger' : ''}>{words} words</span>
        </p>
        {problems.map((pr) => (
          <p key={pr.rule} className="scene-problem">
            <span>{pr.message}</span>
          </p>
        ))}
        {editable && problems.length > 0 && (
          <div className="scene-fix">
            {problems.some(canRewriteScene) ? (
              <Button size="sm" disabled={busy !== null} busy={busy === `fix-${s.id}`} onClick={onRewrite}>
                <Icon name="sparkle" size={15} /> Rewrite this scene
              </Button>
            ) : (
              <Button size="sm" disabled={busy !== null} onClick={onRewriteScript}>
                <Icon name="sparkle" size={15} /> Rewrite script
              </Button>
            )}
          </div>
        )}
      </div>
      {editable && (
        <div className="scene-actions">
          <button className="icon-btn" onClick={() => setEditing(true)} aria-label={`Edit scene ${s.index}`}>
            <Icon name="edit" size={16} />
          </button>
          <button className="icon-btn" disabled={s.index === 1 || busy !== null} onClick={() => onMove(s, -1)} aria-label={`Move scene ${s.index} up`}>
            <Icon name="up" size={16} />
          </button>
          <button className="icon-btn" disabled={s.index === total || busy !== null} onClick={() => onMove(s, 1)} aria-label={`Move scene ${s.index} down`}>
            <Icon name="down" size={16} />
          </button>
          <button className="icon-btn danger" onClick={() => setConfirmDel(true)} aria-label={`Delete scene ${s.index}`}>
            <Icon name="trash" size={16} />
          </button>
        </div>
      )}
      {openSlide && slide && (
        <Dialog title={`Scene ${s.index}`} onClose={() => setOpenSlide(false)} wide>
          <div className={`slide-large ${portrait ? 'portrait' : ''}`}>
            <SlidePicture spec={slide} portrait={portrait} />
          </div>
          <p className="zoom-line">{s.narration}</p>
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={() => setOpenSlide(false)}>
              Close
            </button>
          </div>
        </Dialog>
      )}
      {editing && (
        <SceneDialog
          project={project}
          scene={s}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onSaved();
          }}
        />
      )}
      {confirmDel && (
        <ConfirmDialog title={`Delete scene ${s.index}?`} text="The scenes after it move up by one." busy={deleting} onConfirm={del} onClose={() => setConfirmDel(false)} />
      )}
    </article>
  );
}

/* ------------------------------ Render ------------------------------ */

function RenderStep({ project: p, onChange }: { project: Project; onChange: () => void }) {
  const { jobs, job, account: a, needsAccount, failure, start, busy } = useRenderWork(p, onChange);
  const [confirmAgain, setConfirmAgain] = useState(false);

  const startAgain = async () => {
    await start();
    setConfirmAgain(false);
  };

  // An approved script has no render of its own yet: whatever is in the list belongs to an earlier attempt.
  // A failed render can be started again as it is, so it gets the same start button.
  const failed = p.status === 'FAILED';
  const idle = p.status === 'APPROVED' || failed;
  const shown = idle ? undefined : job;
  const earlier = (jobs.data ?? []).slice(shown ? 1 : 0);
  const stageIdx = shown ? STAGES.indexOf(shown.stage as (typeof STAGES)[number]) : -1;
  const working = shown && shown.state !== 'done' && shown.state !== 'failed' && shown.state !== 'waiting_for_review';

  return (
    <div className="work-step">
      {['DRAFT', 'SCRIPTED'].includes(p.status) && (
        <div className="note">
          <div>Approve the script first. Nothing renders before that.</div>
        </div>
      )}
      {p.status === 'FAILED' &&
        !needsAccount &&
        failure?.kind !== 'image_account' &&
        (failure?.friendly ? (
          <LimitCard error={failure} onRetry={start} />
        ) : (
          <div className="note note-error" role="alert">
            <div>
              <strong>The last render failed.</strong> {sentence(job?.error) ?? 'The engine gave no reason.'} You can start it again without changing the script.
            </div>
          </div>
        ))}

      {jobs.error && <ErrorState error={jobs.error} />}
      {idle ? (
        <section className="stagebox spot is-idle" aria-label={failed ? 'Render again' : 'Ready to render'}>
          <i className="spot-light" aria-hidden="true" />
          <div className="stagebox-top">
            <div className="stagebox-ask">
              <h2 className="t-h2">{needsAccount ? (a?.connected ? 'Connect Cloudflare again.' : 'One step first.') : failed ? 'Try it once more.' : 'Make the video.'}</h2>
              <p>
                {needsAccount
                  ? 'Your pictures are made on your own free Cloudflare account. Connect it once, and you can start this video.'
                  : 'Voice, pictures, captions and the final video are made in 8 stages. It pauses for you at the pictures.'}
              </p>
            </div>
            {needsAccount ? (
              <Link to="/images" state={{ from: `/projects/${p.id}` }} className="btn btn-lg btn-primary">
                Connect Cloudflare
              </Link>
            ) : (
              <Button variant="primary" size="lg" busy={busy} onClick={start}>
                <Icon name={failed ? 'refresh' : 'play'} size={15} /> {failed ? 'Render again' : 'Start render'}
              </Button>
            )}
          </div>
          <ol className="stages">
            {STAGES.map((s, i) => (
              <li key={s}>
                <span className="mono">{two(i + 1)}</span>
                {STAGE_LABELS[s]}
              </li>
            ))}
          </ol>
        </section>
      ) : shown ? (
        <section className={`stagebox spot ${working ? 'is-working' : ''}`} aria-live="polite">
          <i className="spot-light" aria-hidden="true" />
          <div className="stagebox-top">
            <p className="stagebox-pct mono">
              {shown.progress}
              <small>%</small>
            </p>
            <p className="stagebox-now">
              {shown.state === 'waiting_for_review'
                ? 'Waiting for you to accept the scene pictures.'
                : shown.state === 'done'
                  ? `Finished ${shown.finishedAt ? formatDate(shown.finishedAt) : ''}.`
                  : shown.state === 'failed'
                    ? 'This render stopped.'
                    : shown.stage === 'queued'
                      ? 'Waiting for its turn to start.'
                      : `Working on ${(STAGE_LABELS[shown.stage as (typeof STAGES)[number]] ?? shown.stage).toLowerCase()}…`}
            </p>
          </div>
          <span className="progress" aria-hidden="true">
            <span style={{ width: `${shown.progress}%` }} />
          </span>
          <ol className="stages">
            {STAGES.map((s, i) => {
              const done = shown.state === 'done' || i < stageIdx;
              const cur = i === stageIdx && shown.state !== 'done';
              const waiting = cur && shown.state === 'waiting_for_review';
              return (
                <li key={s} className={`${done ? 'is-done' : ''} ${cur ? 'is-current' : ''} ${waiting ? 'is-waiting' : ''}`} aria-current={cur ? 'step' : undefined}>
                  <span className="mono">{two(i + 1)}</span>
                  {STAGE_LABELS[s]}
                </li>
              );
            })}
          </ol>
        </section>
      ) : (
        !jobs.loading && <p className="quiet">No renders yet.</p>
      )}

      {p.status === 'READY' && (
        <div className="rerender">
          <p>
            Makes this video again with the engine as it is now. Pictures and voice that are already made are kept.
          </p>
          <Button onClick={() => setConfirmAgain(true)}>
            <Icon name="refresh" size={15} /> Render again
          </Button>
        </div>
      )}
      {confirmAgain && (
        <ConfirmDialog
          title="Render this video again?"
          text="The current video is replaced when the new render finishes. It pauses for you at the pictures, as before."
          confirmLabel="Render again"
          busy={busy}
          onConfirm={startAgain}
          onClose={() => setConfirmAgain(false)}
        />
      )}

      {earlier.length > 0 && (
        <section className="block">
          <div className="block-head">
            <h2>Earlier renders</h2>
          </div>
          <ul className="rows">
            {earlier.map((j) => (
              <li key={j.id}>
                <span className="grow">{formatDate(j.createdAt)}</span>
                {j.error && (
                  <span className="field-error" title={isTechnical(j.error) ? j.error : undefined}>
                    {sentence(j.error)}
                  </span>
                )}
                <span className="dim">{(JOB_STATE_LABELS[j.state] ?? j.state.replace(/_/g, ' ')).replace(/^./, (c) => c.toUpperCase())}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/* ------------------------------ Review ------------------------------ */

function ReviewStep({ project: p, isOwner, onChange }: { project: Project; isOwner: boolean; onChange: () => void }) {
  const { media, m, byIndex, working, busy, accept, regen, src } = usePictures(p, onChange);
  const [editing, setEditing] = useState<Scene | null>(null);
  const [zoom, setZoom] = useState<Scene | null>(null);
  const scenes = p.scenes ?? [];
  const reviewing = p.status === 'IMAGES_REVIEW';
  const portrait = p.aspect === 'PORTRAIT';

  return (
    <div className="work-step">
      {reviewing ? (
        <Dock
          title="Check the pictures"
          text={
            !isOwner
              ? 'Only the project owner can accept the pictures.'
              : working
                ? 'A new picture is being made. You can accept the set as soon as it is done.'
                : 'Make a new one where a picture does not fit its line.'
          }
        >
          <Button variant="primary" busy={busy} disabled={!isOwner || working} onClick={accept}>
            <Icon name="check" size={16} /> Accept pictures
          </Button>
        </Dock>
      ) : (
        <div className="note">
          <div>{['READY', 'PUBLISHED'].includes(p.status) ? 'These pictures were accepted.' : 'Pictures appear here when the render reaches the review stage.'}</div>
        </div>
      )}
      {media.error && (
        <div className="note note-error" role="alert">
          <div>{media.error.message}</div>
        </div>
      )}
      {m?.engine === 'fake' && (
        <div className="note note-warn">
          <div>Test mode is on (ENGINE_MODE=fake), so no real pictures are made.</div>
        </div>
      )}
      <div className={`sheet ${portrait ? 'is-portrait' : ''}`}>
        {scenes.map((s) => {
          const img = byIndex.get(s.index);
          return (
            <figure key={s.id} className="shot">
              {img?.hasImage && !img.regenerating ? (
                <button type="button" className="shot-img spot" onClick={() => setZoom(s)} aria-label={`Open scene ${s.index} picture`}>
                  <img src={src(s.index, 640)} alt={s.imagePrompt} loading="lazy" />
                  <i className="spot-light" aria-hidden="true" />
                  <span className="shot-n mono" aria-hidden="true">
                    {two(s.index)}
                  </span>
                </button>
              ) : (
                <div className="shot-img is-empty">
                  {img?.regenerating ? (
                    <>
                      <Spinner /> <span>Making a new picture…</span>
                    </>
                  ) : (
                    <span>{m ? 'No picture yet' : media.loading ? 'Loading…' : ''}</span>
                  )}
                  <span className="shot-n mono" aria-hidden="true">
                    {two(s.index)}
                  </span>
                </div>
              )}
              <figcaption>
                <p className="clamp-3">{s.narration}</p>
                {img?.error && (explain(img.error).friendly ? <LimitCard variant="chip" error={img.error} /> : <p className="field-error">{sentence(img.error)}</p>)}
                {reviewing && isOwner && img && (
                  <div className="shot-actions">
                    <button className="btn btn-sm" disabled={img.regenerating} onClick={() => regen(s)}>
                      <Icon name="refresh" size={14} /> {img.drawnLocally ? 'Draw again' : 'New picture'}
                    </button>
                    {!img.drawnLocally && (
                      <button className="btn btn-sm btn-ghost" disabled={img.regenerating} onClick={() => setEditing(s)}>
                        Change prompt
                      </button>
                    )}
                    {img.regenerations > 0 && <span className="tiny dim">remade {img.regenerations}×</span>}
                  </div>
                )}
              </figcaption>
            </figure>
          );
        })}
      </div>
      {editing && <PromptDialog scene={editing} onClose={() => setEditing(null)} onSave={async (text) => ((await regen(editing, text)) ? setEditing(null) : undefined)} />}
      {zoom && m && (
        <Dialog title={`Scene ${zoom.index}`} onClose={() => setZoom(null)} wide>
          <img className={`zoom-img ${portrait ? 'portrait' : ''}`} src={src(zoom.index)} alt={zoom.imagePrompt} />
          <p className="zoom-line">{zoom.narration}</p>
          <p className="small muted">Picture prompt: {zoom.imagePrompt}</p>
          <div className="dialog-actions">
            <button className="btn" onClick={() => setZoom(null)}>
              Close
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/* ------------------------------ Video ------------------------------ */

function VideoStep({ project: p, onChange }: { project: Project; onChange: () => void }) {
  const ready = ['READY', 'PUBLISHED'].includes(p.status);
  const media = useApi(() => (ready ? api<ProjectMedia>(`/projects/${p.id}/media`) : Promise.resolve(null)), [p.id, ready]);

  if (!['READY', 'PUBLISHED'].includes(p.status)) {
    return (
      <div className="note">
        <div>The video appears here once it is rendered and the pictures are accepted.</div>
      </div>
    );
  }

  const portrait = p.aspect === 'PORTRAIT';

  return (
    <div className={`video-cols ${portrait ? 'is-portrait' : ''}`}>
      <section className="video-main">
        {media.data?.hasVideo ? (
          <>
            <Player portrait={portrait} label={p.title} poster={mediaUrl(p.id, 'scene/1', media.data.token, { w: 960 })} src={mediaUrl(p.id, 'video', media.data.token)} />
            <div className="video-facts">
              <span className="mono">
                {portrait ? '1080×1920' : '1920×1080'} · MP4
              </span>
              <a className="btn btn-sm" href={mediaUrl(p.id, 'video', media.data.token, { download: 1 })}>
                <Icon name="download" size={14} /> Download
              </a>
            </div>
          </>
        ) : (
          <div className={`novideo ${portrait ? 'portrait' : ''}`}>
            <p>
              {media.loading
                ? 'Loading the video…'
                : media.data?.engine === 'fake'
                  ? 'Test mode is on (ENGINE_MODE=fake), so there is no video file.'
                  : (media.error?.message ?? 'The video file is not available.')}
            </p>
          </div>
        )}
        <YouTubeDetails project={p} media={media.data} onChange={onChange} />
      </section>

      {needsApproval(p) ? <ReviewPanel project={p} onChange={onChange} /> : <PostPanel project={p} onChange={onChange} />}
    </div>
  );
}
