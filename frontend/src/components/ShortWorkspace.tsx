import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router';
import { mediaUrl } from '../api/client';
import { explain } from '../api/problems';
import type { Project, Scene } from '../api/types';
import { STAGES } from '../api/types';
import { useInterval } from '../hooks/useInterval';
import { usePictureTint } from '../hooks/usePictureTint';
import { Button, ConfirmDialog } from './Bits';
import { Icon } from './Icon';
import { LimitCard } from './LimitCard';
import { NarrationPanel } from './NarrationPanel';
import { Player } from './Player';
import { styleCover } from './Poster';
import { SlidePicture } from './SlidePicture';
import { slideOf } from './slideSpec';
import { Spinner } from './States';
import { PostPanel, ReviewPanel, YouTubeDetails } from './YouTubePost';
import {
  CentralQuestion,
  EDITABLE,
  PromptDialog,
  STAGE_LABELS,
  SceneDialog,
  canRewriteScene,
  needsApproval,
  sentence,
  two,
  usePictures,
  useRenderWork,
  useScriptWork,
} from './projectWork';
import '../styles/shorts.css';

type Part = 'post' | 'script' | 'pictures' | 'settings';
const PART_LABELS: Record<Part, string> = { post: 'Post', script: 'Script', pictures: 'Pictures', settings: 'Settings' };

/** What matters most now comes first: posting a finished video, checking new pictures, or reading the script. */
function partsOf(p: Project): Part[] {
  if (['READY', 'PUBLISHED'].includes(p.status)) return ['post', 'script', 'pictures', 'settings'];
  if (p.status === 'IMAGES_REVIEW') return ['pictures', 'script', 'settings'];
  return ['script', 'pictures', 'settings'];
}

type ScriptWork = ReturnType<typeof useScriptWork>;
type RenderWork = ReturnType<typeof useRenderWork>;
type Pictures = ReturnType<typeof usePictures>;

/**
 * The page of a short. The upright video is shown whole in a wide 16:9 rectangle, and the rest of the rectangle has the
 * video's own background colour. What to do next is beside it and everything else is under it. Picking a scene, in the
 * script or on the filmstrip, shows it in the rectangle. On a phone the video is on top and the rest is behind tabs.
 */
export function ShortWorkspace({ project: p, isOwner, head, note, onChange }: { project: Project; isOwner: boolean; head: ReactNode; note: ReactNode; onChange: () => void }) {
  const script = useScriptWork(p, onChange);
  const render = useRenderWork(p, onChange);
  const pictures = usePictures(p, onChange);
  // The frame and the filmstrip fill up while the pictures are being made.
  useInterval(() => pictures.media.reload(true), 5000, p.status === 'RENDERING');

  const made = ['READY', 'PUBLISHED'].includes(p.status);
  const parts = partsOf(p);
  const [part, setPart] = useState<Part>(parts[0]);
  /** The scene in the frame. Null: the video once there is one, and the first scene until then. */
  const [picked, setPicked] = useState<number | null>(null);
  const [lastStatus, setLastStatus] = useState(p.status);
  if (lastStatus !== p.status) {
    setLastStatus(p.status);
    setPart(parts[0]);
    setPicked(null);
  }

  const { scenes } = script;
  const hasVideo = made && Boolean(pictures.m?.hasVideo);
  const shown = scenes.find((s) => s.index === picked) ?? (hasVideo ? null : (scenes[0] ?? null));

  // Before the pictures are made every scene would show the same example, so there is nothing to step through yet.
  const visible = Boolean(pictures.m) || scenes.some((s) => slideOf(scenes, s));

  const stage = useRef<HTMLElement>(null);
  const pick = (index: number | null) => {
    setPicked(index);
    // The rectangle may have scrolled away, so it comes back.
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    stage.current?.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  };

  const section = (key: Part, children: ReactNode) => (
    <section key={key} className={`short-part ${part === key ? 'is-open' : ''}`} aria-label={PART_LABELS[key]}>
      {children}
    </section>
  );
  const contents: Record<Part, () => ReactNode> = {
    post: () => <YouTubeDetails project={p} media={pictures.m} onChange={onChange} />,
    script: () => <ScriptLines project={p} work={script} shown={visible ? (shown?.index ?? null) : null} onPick={pick} onChange={onChange} />,
    pictures: () => <Filmstrip project={p} scenes={scenes} work={pictures} shown={shown} visible={visible} isOwner={isOwner} onPick={pick} />,
    settings: () => (
      <>
        <CentralQuestion project={p} editable={EDITABLE.includes(p.status)} onChange={onChange} />
        <NarrationPanel project={p} isOwner={isOwner} onChange={onChange} />
        {p.status === 'READY' && <RenderAgain work={render} />}
      </>
    ),
  };

  return (
    <div className="shortpage">
      <div className="short-head">
        {head}
        {note}
      </div>
      <ShortStage ref={stage} project={p} scenes={scenes} shown={shown} visible={visible} hasVideo={hasVideo} work={pictures} onPick={pick} />
      <div className="short-do">
        <NextStep project={p} isOwner={isOwner} script={script} render={render} pictures={pictures} />
        {made && (
          <div className={`short-post ${part === 'post' ? 'is-open' : ''}`}>
            {needsApproval(p) ? <ReviewPanel project={p} onChange={onChange} /> : <PostPanel project={p} onChange={onChange} />}
          </div>
        )}
      </div>
      <div className="short-side">
        {scenes.length > 0 && (
          <>
            <nav className="short-tabs" aria-label="Parts of this short">
              {parts.map((k) => (
                <button key={k} type="button" aria-current={part === k ? 'true' : undefined} onClick={() => setPart(k)}>
                  {PART_LABELS[k]}
                </button>
              ))}
            </nav>
            {parts.map((k) => section(k, contents[k]()))}
          </>
        )}
      </div>
      {script.confirmRegen && (
        <ConfirmDialog
          title="Rewrite the whole script?"
          text="All current scenes will be replaced with a new script."
          confirmLabel="Rewrite"
          busy={script.busy === 'gen'}
          onConfirm={script.generate}
          onClose={() => script.setConfirmRegen(false)}
        />
      )}
    </div>
  );
}

/* ------------------------------ The frame ------------------------------ */

function ShortStage({
  ref,
  project: p,
  scenes,
  shown,
  visible,
  hasVideo,
  work,
  onPick,
}: {
  ref: React.Ref<HTMLElement>;
  project: Project;
  scenes: Scene[];
  shown: Scene | null;
  visible: boolean;
  hasVideo: boolean;
  work: Pictures;
  onPick: (index: number | null) => void;
}) {
  const { tint, setTint, read } = usePictureTint();
  const { m, src, byIndex } = work;
  const image = shown ? byIndex.get(shown.index) : undefined;
  const picture = shown && image?.hasImage && !image.regenerating ? src(shown.index, 960) : null;
  const slide = shown && !picture ? slideOf(scenes, shown) : null;
  const video = !shown && hasVideo && m ? mediaUrl(p.id, 'video', m.token) : null;
  const poster = video && m ? mediaUrl(p.id, 'scene/1', m.token, { w: 960, v: byIndex.get(1)?.version ?? undefined }) : null;
  // Until there is a picture of its own, a short shows what its style looks like.
  const cover = !picture && !slide && !video ? styleCover(p.preset) : undefined;

  // A drawn slide is always on the same dark blue.
  const isSlide = Boolean(slide);
  useEffect(() => {
    if (isSlide) setTint([13, 18, 37]);
  }, [isSlide, setTint]);

  // The rectangle follows the video from scene to scene. Before it plays, it has the colour of the poster.
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!video || !poster) return;
    let live = true;
    const first = new Image();
    first.crossOrigin = 'anonymous';
    first.onload = () => live && read(first);
    first.src = poster;
    const el = frame.current?.querySelector('video');
    const follow = () => {
      if (!el || el.readyState < 2 || (el.paused && el.currentTime === 0)) return;
      live = false; // the poster is no longer what is on show
      read(el);
    };
    el?.addEventListener('timeupdate', follow);
    el?.addEventListener('seeked', follow);
    return () => {
      live = false;
      el?.removeEventListener('timeupdate', follow);
      el?.removeEventListener('seeked', follow);
    };
  }, [video, poster, read]);

  const at = shown ? scenes.findIndex((s) => s.id === shown.id) : -1;
  const style = tint ? ({ '--tint': `rgb(${tint.join(' ')})` } as CSSProperties) : undefined;

  return (
    <aside ref={ref} className="short-stage" style={style} aria-label={video ? 'The video' : 'The scene on show'}>
      <div className="short-frame" ref={frame}>
        {video ? (
          <Player label={p.title} poster={poster ?? undefined} src={video} />
        ) : picture && shown ? (
          <img key={picture} src={picture} crossOrigin="anonymous" alt={shown.imagePrompt} onLoad={(e) => read(e.currentTarget)} />
        ) : slide ? (
          <SlidePicture spec={slide} portrait />
        ) : (
          <>
            {cover && <img src={cover.src} crossOrigin="anonymous" alt="" onLoad={(e) => read(e.currentTarget)} />}
            <p className="short-frame-note">
              {image?.regenerating ? (
                <>
                  <Spinner /> Making a new picture…
                </>
              ) : cover ? (
                'An example of this style'
              ) : (
                'No picture yet'
              )}
            </p>
          </>
        )}
      </div>
      <div className="short-caption">
        {shown && visible ? (
          <>
            <button type="button" disabled={at <= 0} onClick={() => onPick(scenes[at - 1].index)} aria-label="Previous scene">
              <Icon name="chevron-left" size={18} />
            </button>
            <span>
              Scene {shown.index} of {scenes.length}
            </span>
            <button type="button" disabled={at >= scenes.length - 1} onClick={() => onPick(scenes[at + 1].index)} aria-label="Next scene">
              <Icon name="chevron-right" size={18} />
            </button>
            {hasVideo && (
              <button type="button" className="has-words" onClick={() => onPick(null)}>
                <Icon name="play" size={14} /> Back to video
              </button>
            )}
          </>
        ) : video && m ? (
          <>
            <span>1080×1920</span>
            <a className="has-words" href={mediaUrl(p.id, 'video', m.token, { download: 1 })}>
              <Icon name="download" size={14} /> Download
            </a>
          </>
        ) : null}
      </div>
    </aside>
  );
}

/* ------------------------------ The one thing to do next ------------------------------ */

function NextStep({ project: p, isOwner, script, render, pictures }: { project: Project; isOwner: boolean; script: ScriptWork; render: RenderWork; pictures: Pictures }) {
  const { lint, busy, problemScenes, fixable } = script;
  const { job, needsAccount, account, failure } = render;
  const auto = p.autoState === 'running';

  const ask = (title: string, text: string, actions?: ReactNode) => (
    <section className="short-next is-ask" aria-label="What to do next">
      <div className="short-next-text">
        <h2>{title}</h2>
        <p>{text}</p>
      </div>
      {actions && <div className="short-next-do">{actions}</div>}
    </section>
  );

  if (script.scenes.length === 0) {
    if (auto || !EDITABLE.includes(p.status)) return ask('The script is being written', 'The scenes appear here when it is done.');
    return ask(
      'No script yet',
      'Vidzzora writes the scenes for you. You can edit everything after.',
      <Button variant="primary" busy={busy === 'gen'} onClick={script.generate}>
        <Icon name="sparkle" size={16} /> Write the script
      </Button>,
    );
  }

  if (p.status === 'SCRIPTED' && !auto) {
    const many = problemScenes.length !== 1;
    return ask(
      'Read the script',
      !isOwner
        ? 'Only the project owner can approve.'
        : lint.data?.ok
          ? 'Every rule passes. No pictures are made until you approve.'
          : !lint.data
            ? 'Checking the script…'
            : problemScenes.length
              ? `Scene${many ? 's' : ''} ${problemScenes.join(', ')} ${many ? 'need' : 'needs'} a rewrite first, marked in red.`
              : 'The script needs a rewrite first.',
      <>
        {isOwner && fixable > 0 && (
          <Button variant="primary" disabled={busy !== null} busy={busy === 'fix'} onClick={() => script.fix()}>
            <Icon name="sparkle" size={16} /> {fixable === 1 ? 'Rewrite the marked scene' : `Rewrite ${fixable} marked scenes`}
          </Button>
        )}
        <Button variant={fixable > 0 ? undefined : 'primary'} disabled={!isOwner || !lint.data?.ok} busy={busy === 'approve'} onClick={script.approve}>
          <Icon name="check" size={16} /> Approve script
        </Button>
      </>,
    );
  }

  if ((p.status === 'APPROVED' || p.status === 'FAILED') && !auto) {
    if (needsAccount) {
      return ask(
        account?.connected ? 'Cloudflare ended your login' : 'One step first',
        'Your pictures are made on your own free Cloudflare account. Connect it once, and you can start this video.',
        <Link to="/images" state={{ from: `/projects/${p.id}` }} className="btn btn-primary">
          Connect Cloudflare
        </Link>,
      );
    }
    if (p.status === 'FAILED' && failure?.friendly) return <LimitCard error={failure} onRetry={render.start} />;
    const failed = p.status === 'FAILED';
    return ask(
      failed ? 'The last render failed' : 'Make the video',
      failed
        ? `${sentence(job?.error) ?? 'The engine gave no reason.'} You can start it again without changing the script.`
        : 'Voice, pictures, captions and the video are made for you. It pauses so you can check the pictures.',
      <Button variant="primary" busy={render.busy} onClick={render.start}>
        <Icon name={failed ? 'refresh' : 'play'} size={15} /> {failed ? 'Render again' : 'Start render'}
      </Button>,
    );
  }

  if (p.status === 'RENDERING') {
    const stage = STAGE_LABELS[job?.stage as (typeof STAGES)[number]];
    return (
      <section className="short-next" aria-label="Render progress" aria-live="polite">
        <div className="short-next-text">
          <h2>{stage ? `Working on ${stage.toLowerCase()}` : 'Waiting for its turn to start'}</h2>
          <span className="mono">{job?.progress ?? 0}%</span>
        </div>
        <span className="progress" aria-hidden="true">
          <span style={{ width: `${job?.progress ?? 0}%` }} />
        </span>
      </section>
    );
  }

  if (p.status === 'IMAGES_REVIEW') {
    return ask(
      'Check the pictures',
      !isOwner
        ? 'Only the project owner can accept the pictures.'
        : pictures.working
          ? 'A new picture is being made. You can accept the set as soon as it is done.'
          : 'Press each one to see it large. Make a new one where it does not fit its line.',
      <Button variant="primary" busy={pictures.busy} disabled={!isOwner || pictures.working} onClick={pictures.accept}>
        <Icon name="check" size={16} /> Accept pictures
      </Button>,
    );
  }

  // A finished video: posting is the first part below. Only a missing file needs words.
  if (['READY', 'PUBLISHED'].includes(p.status) && !pictures.media.loading && !pictures.m?.hasVideo) {
    return ask(
      'The video file is not here',
      pictures.m?.engine === 'fake' ? 'Test mode is on (ENGINE_MODE=fake), so there is no video file.' : (pictures.media.error?.message ?? 'The video file is not available.'),
    );
  }
  return null;
}

/* ------------------------------ Script ------------------------------ */

function ScriptLines({ project: p, work, shown, onPick, onChange }: { project: Project; work: ScriptWork; shown: number | null; onPick: (index: number) => void; onChange: () => void }) {
  const { scenes, busy, general, problemsFor } = work;
  const editable = EDITABLE.includes(p.status);
  const [editing, setEditing] = useState<Scene | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Scene | null>(null);

  return (
    <>
      <div className="block-head">
        <h2>
          Script <span className="count mono">{scenes.length} scenes</span>
        </h2>
        {editable && (
          <div className="page-actions">
            <button type="button" className="btn btn-sm" onClick={() => work.setConfirmRegen(true)}>
              <Icon name="sparkle" size={15} /> Rewrite script
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setEditing('new')}>
              <Icon name="plus" size={15} /> Add scene
            </button>
          </div>
        )}
      </div>
      {!editable && (
        <p className="short-hint">
          {['RENDERING', 'IMAGES_REVIEW'].includes(p.status) ? "The script can't be changed while the video is being made." : "The video is finished, so the script can't be changed."}
        </p>
      )}
      {general.length > 0 && (
        <div className="note note-error" role="alert">
          <div>
            {general.map((g) => (
              <div key={g.rule}>{g.message}</div>
            ))}
          </div>
        </div>
      )}
      <ol className="short-lines">
        {scenes.map((s) => {
          // Once the script is locked there is nothing to rewrite, so its warnings would only repeat on every scene.
          const problems = editable ? problemsFor(s.index) : [];
          return (
            <li key={s.id} className={`${shown === s.index ? 'is-shown' : ''} ${problems.length ? 'has-problem' : ''}`}>
              <button type="button" className="short-line" aria-pressed={shown === s.index} onClick={() => onPick(s.index)}>
                <span className="mono">{two(s.index)}</span>
                <span>{s.narration}</span>
              </button>
              {editable && (
                <div className="short-line-do">
                  <button type="button" className="icon-btn" onClick={() => setEditing(s)} aria-label={`Edit scene ${s.index}`}>
                    <Icon name="edit" size={16} />
                  </button>
                  <button type="button" className="icon-btn" disabled={s.index === 1 || busy !== null} onClick={() => work.move(s, -1)} aria-label={`Move scene ${s.index} up`}>
                    <Icon name="up" size={16} />
                  </button>
                  <button type="button" className="icon-btn" disabled={s.index === scenes.length || busy !== null} onClick={() => work.move(s, 1)} aria-label={`Move scene ${s.index} down`}>
                    <Icon name="down" size={16} />
                  </button>
                  <button type="button" className="icon-btn danger" onClick={() => setDeleting(s)} aria-label={`Delete scene ${s.index}`}>
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              )}
              {problems.length > 0 && (
                <div className="short-line-problems">
                  {problems.map((pr) => (
                    <p key={pr.rule} className="scene-problem">
                      <span>{pr.message}</span>
                    </p>
                  ))}
                  {editable &&
                    (problems.some(canRewriteScene) ? (
                      <Button size="sm" disabled={busy !== null} busy={busy === `fix-${s.id}`} onClick={() => work.fix(s)}>
                        <Icon name="sparkle" size={15} /> Rewrite this scene
                      </Button>
                    ) : (
                      <Button size="sm" disabled={busy !== null} onClick={() => work.setConfirmRegen(true)}>
                        <Icon name="sparkle" size={15} /> Rewrite script
                      </Button>
                    ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {editing && (
        <SceneDialog
          project={p}
          scene={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            onChange();
            work.lint.reload(true);
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete scene ${deleting.index}?`}
          text="The scenes after it move up by one."
          busy={busy === 'delete'}
          onConfirm={() => work.remove(deleting).then(() => setDeleting(null))}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}

/* ------------------------------ Pictures ------------------------------ */

function Filmstrip({
  project: p,
  scenes,
  work,
  shown,
  visible,
  isOwner,
  onPick,
}: {
  project: Project;
  scenes: Scene[];
  work: Pictures;
  shown: Scene | null;
  visible: boolean;
  isOwner: boolean;
  onPick: (index: number) => void;
}) {
  const { m, media, byIndex, src, regen } = work;
  const [editing, setEditing] = useState<Scene | null>(null);
  const reviewing = p.status === 'IMAGES_REVIEW' && isOwner;
  const image = shown ? byIndex.get(shown.index) : undefined;

  return (
    <>
      <div className="block-head">
        <h2>Pictures</h2>
      </div>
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
      {!m && !media.loading && !media.error && <p className="short-hint">They are drawn once you approve the script and start the render.</p>}
      {visible && (
        <ul className="short-strip">
          {scenes.map((s) => {
            const img = byIndex.get(s.index);
            const slide = img?.hasImage ? null : slideOf(scenes, s);
            return (
              <li key={s.id}>
                <button type="button" className={img?.error ? 'has-error' : ''} aria-pressed={shown?.index === s.index} onClick={() => onPick(s.index)} aria-label={`Show scene ${two(s.index)}`}>
                  {img?.regenerating ? <Spinner /> : img?.hasImage ? <img src={src(s.index, 240)} alt="" loading="lazy" /> : slide ? <SlidePicture spec={slide} portrait /> : <Icon name="image" size={18} />}
                  <span className="shot-n mono" aria-hidden="true">
                    {two(s.index)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {visible && shown && (
        <div className="short-picked">
          {/* The script beside it already has the line. It is only needed here to check a picture against. */}
          {reviewing && <p>{shown.narration}</p>}
          {shown.visual === 'ai_image' && <p className="dim">{shown.imagePrompt}</p>}
          {image?.error && (explain(image.error).friendly ? <LimitCard variant="chip" error={image.error} /> : <p className="field-error">{sentence(image.error)}</p>)}
          {reviewing && image && (
            <div className="shot-actions">
              <button type="button" className="btn btn-sm" disabled={image.regenerating} onClick={() => regen(shown)}>
                <Icon name="refresh" size={14} /> {image.drawnLocally ? 'Draw again' : 'New picture'}
              </button>
              {!image.drawnLocally && (
                <button type="button" className="btn btn-sm btn-ghost" disabled={image.regenerating} onClick={() => setEditing(shown)}>
                  Change prompt
                </button>
              )}
              {image.regenerations > 0 && <span className="tiny dim">remade {image.regenerations}×</span>}
            </div>
          )}
        </div>
      )}
      {editing && <PromptDialog scene={editing} onClose={() => setEditing(null)} onSave={async (text) => ((await regen(editing, text)) ? setEditing(null) : undefined)} />}
    </>
  );
}

/* ------------------------------ Settings ------------------------------ */

function RenderAgain({ work }: { work: RenderWork }) {
  const [asking, setAsking] = useState(false);
  return (
    <div className="rerender">
      <p>
        Makes this video again with the engine as it is now. Pictures and voice that are already made are kept.
      </p>
      <Button onClick={() => setAsking(true)}>
        <Icon name="refresh" size={15} /> Render again
      </Button>
      {asking && (
        <ConfirmDialog
          title="Render this video again?"
          text="The current video is replaced when the new render finishes. It pauses for you at the pictures, as before."
          confirmLabel="Render again"
          busy={work.busy}
          onConfirm={() => work.start().then(() => setAsking(false))}
          onClose={() => setAsking(false)}
        />
      )}
    </div>
  );
}
