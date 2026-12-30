/**
 * The parts of a project's page that the wide layout (pages/ProjectDetailPage.tsx) and the layout for shorts
 * (components/ShortWorkspace.tsx) share: the calls to the server, the dialogs and the plain words for engine errors.
 */
import { useEffect, useRef, useState } from 'react';
import { api, mediaUrl } from '../api/client';
import type { ImageAccount, Motion, Project, ProjectMedia, ProjectStatus, RenderJob, Scene, SceneVisual, ScriptProblem } from '../api/types';
import { MOTION_LABELS, STAGES, VISUAL_LABELS } from '../api/types';
import { useApi } from '../hooks/useApi';
import { useInterval } from '../hooks/useInterval';
import { useToast } from '../context/ToastContext';
import { explain, friendlyText } from '../api/problems';
import { Button, Dialog, Field } from './Bits';
import { LimitCard } from './LimitCard';
import { editableSource, withEditedSource } from './slideSpec';

export const EDITABLE: ProjectStatus[] = ['DRAFT', 'SCRIPTED', 'APPROVED', 'FAILED'];
export const LIVE: ProjectStatus[] = ['RENDERING', 'IMAGES_REVIEW'];
/** What each engine stage is called on screen. */
export const STAGE_LABELS: Record<(typeof STAGES)[number], string> = {
  voice: 'Voice',
  images: 'Pictures',
  review: 'Your review',
  captions: 'Captions',
  clips: 'Clips',
  assemble: 'Assembly',
  package: 'Package',
  qa: 'Checks',
};

/** A schedule's finished video, which posts once its owner approves it. */
export const needsApproval = (p: Project) => p.status === 'READY' && p.autoState === 'review' && Boolean(p.scheduleId);

/** Plain words for a toast or a form: limits and server trouble never show as code. */
export const errText = (e: unknown) => friendlyText(e);
export const two = (n: number) => String(n).padStart(2, '0');

/** An engine message as one tidy sentence: a capital to start, one full stop to end. */
export function sentence(text: string | null | undefined): string | null {
  const t = text?.trim().replace(/[.\s]+$/, '');
  if (!t) return null;
  if (isTechnical(t)) return 'It stopped because of a problem on the server, not in your script.';
  return `${t[0].toUpperCase()}${t.slice(1)}.`;
}

/** Engine errors that are file paths, Python exceptions or stack traces mean nothing to a creator. */
export function isTechnical(text: string): boolean {
  return /Errno|Traceback|Exception|[A-Za-z]:\\|\/(app|tmp|usr|data|work)\/|\.py\b|ENOENT|EACCES|\.env\b|_TOKEN\b|_KEY\b|start\.bat|vf (run|serve)|stack/i.test(text);
}

/** Why the last render stopped, said on the script too, with the way back to the render step to try again. */
export function FailedNote({ project: p, onOpenRender }: { project: Project; onOpenRender: () => void }) {
  const jobs = useApi(() => api<RenderJob[]>(`/projects/${p.id}/render-jobs`), [p.id, p.updatedAt]);
  const reason = sentence(jobs.data?.[0]?.error);
  const raw = jobs.data?.[0]?.error;
  // A picture limit is not a failure: show when the pictures refill instead.
  if (raw && explain(raw).friendly) return <LimitCard error={raw} />;
  return (
    <div className="note note-error" role="alert">
      <div>
        <strong>The last render failed.</strong> {reason ? `${reason} ` : ''}You can start the render again without changing the script.{' '}
        <button type="button" className="link" onClick={onOpenRender}>
          Go to render
        </button>
      </div>
    </div>
  );
}

/** One scene can be rewritten to solve this. A review of the wrong book needs a whole new script. */
export function canRewriteScene(pr: ScriptProblem) {
  return Boolean(pr.scene) && pr.rule !== 'right-book';
}

export function wordCount(t: string) {
  return t.trim() ? t.trim().split(/\s+/).length : 0;
}

/* ------------------------------ Script ------------------------------ */

/** Everything the script can be asked to do, with the rules it breaks. */
export function useScriptWork(p: Project, onChange: () => void) {
  const toast = useToast();
  const scenes = p.scenes ?? [];
  const lint = useApi(() => api<{ ok: boolean; problems: ScriptProblem[] }>(`/projects/${p.id}/lint`), [p.updatedAt, scenes.length]);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast('success', ok);
      onChange();
      lint.reload(true);
    } catch (e) {
      toast('error', errText(e), { error: e, retry: () => run(key, fn, ok) });
    } finally {
      setBusy(null);
    }
  };

  const generate = () =>
    run('gen', () => api(`/projects/${p.id}/generate-script`, { method: 'POST' }), 'Script written. Read it through, then approve it.').then(() => setConfirmRegen(false));
  /** Has the writer rewrite failing scenes (all of them, or one), then says what is left. */
  const fix = async (one?: Scene) => {
    setBusy(one ? `fix-${one.id}` : 'fix');
    try {
      const res = await api<{ rewritten: number[]; problems: ScriptProblem[] }>(one ? `/scenes/${one.id}/rewrite` : `/projects/${p.id}/fix-scenes`, { method: 'POST' });
      const left = res.problems.filter((x) => canRewriteScene(x) && (!one || x.scene === one.index));
      const leftScenes = [...new Set(left.map((x) => x.scene))];
      if (left.length) toast('error', `Scene${leftScenes.length === 1 ? '' : 's'} ${leftScenes.join(', ')} still ${leftScenes.length === 1 ? 'breaks' : 'break'} a rule. Try the rewrite again.`);
      else toast('success', one ? `Scene ${one.index} rewritten.` : 'The marked scenes are rewritten.');
      onChange();
      lint.reload(true);
    } catch (e) {
      toast('error', errText(e), { error: e, retry: () => fix(one) });
    } finally {
      setBusy(null);
    }
  };
  const approve = () => run('approve', () => api(`/projects/${p.id}/approve`, { method: 'POST' }), 'Script approved. You can start the render.');
  const move = (s: Scene, dir: -1 | 1) =>
    run(`move-${s.id}`, async () => {
      const target = s.index + dir;
      // The API inserts at an index; copy the scene to its new place, then remove the old one.
      const body = {
        index: dir === -1 ? target : target + 1,
        section: s.section,
        narration: s.narration,
        imagePrompt: s.imagePrompt,
        motion: s.motion,
        visual: s.visual,
        ...(s.visualSource ? { visualSource: s.visualSource } : {}),
        ...(s.timelineDate ? { timelineDate: s.timelineDate } : {}),
        ...(s.timelineLabel ? { timelineLabel: s.timelineLabel } : {}),
        ...(s.title ? { title: s.title } : {}),
      };
      await api(`/projects/${p.id}/scenes`, { method: 'POST', body });
      await api(`/scenes/${s.id}`, { method: 'DELETE' });
    });

  const remove = (s: Scene) => run('delete', () => api(`/scenes/${s.id}`, { method: 'DELETE' }), `Scene ${s.index} deleted.`);

  const problemsFor = (i: number) => lint.data?.problems.filter((x) => x.scene === i) ?? [];
  const general = lint.data?.problems.filter((x) => !x.scene) ?? [];
  const problemScenes = [...new Set((lint.data?.problems ?? []).map((x) => x.scene).filter((x): x is number => Boolean(x)))];
  const fixable = new Set((lint.data?.problems ?? []).filter(canRewriteScene).map((x) => x.scene)).size;

  return { scenes, lint, busy, run, confirmRegen, setConfirmRegen, generate, fix, approve, move, remove, problemsFor, general, problemScenes, fixable };
}

/** The question the video asks early and answers at the end, changed in place. */
export function CentralQuestion({ project: p, editable, onChange }: { project: Project; editable: boolean; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState(p.centralQuestion);
  useEffect(() => setQuestion(p.centralQuestion), [p.centralQuestion]);
  // The question wraps instead of being cut off: the box grows to fit its text.
  const questionBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = questionBox.current;
    if (!el) return;
    const grow = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    grow();
    // Its width changes with the window, and it has none at all while its tab is closed.
    let width = el.offsetWidth;
    const ro = new ResizeObserver(() => {
      if (el.offsetWidth === width) return;
      width = el.offsetWidth;
      grow();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [question]);

  const save = async () => {
    setBusy(true);
    try {
      await api(`/projects/${p.id}`, { method: 'PATCH', body: { centralQuestion: question } });
      toast('success', 'Saved.');
      onChange();
    } catch (e) {
      toast('error', errText(e), { error: e, retry: save });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="cq">
      <label htmlFor="cq">The question this video answers</label>
      <div className="cq-row">
        <textarea
          id="cq"
          ref={questionBox}
          rows={1}
          className="cq-input"
          value={question}
          disabled={!editable}
          maxLength={300}
          onChange={(e) => setQuestion(e.target.value.replace(/\s*\n\s*/g, ' '))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
          placeholder="The one question the video asks early and answers at the end"
        />
        {editable && question !== p.centralQuestion && (
          <Button size="sm" busy={busy} onClick={save}>
            Save
          </Button>
        )}
      </div>
      {p.structure && <span className="cq-note">Told as: {p.structure.replace(/-/g, ' ')}</span>}
    </section>
  );
}

export function SceneDialog({ project, scene, onClose, onSaved }: { project: Project; scene?: Scene; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const timeline = project.preset.format === 'TIMELINE';
  const [f, setF] = useState({
    section: scene?.section ?? 'body',
    narration: scene?.narration ?? '',
    imagePrompt: scene?.imagePrompt ?? '',
    motion: (scene?.motion ?? 'zoom_in') as Motion,
    visual: (scene?.visual ?? 'ai_image') as SceneVisual,
    visualSource: scene?.visual === 'code' ? editableSource(scene.visualSource) : (scene?.visualSource ?? ''),
    timelineDate: scene?.timelineDate ?? '',
    timelineLabel: scene?.timelineLabel ?? '',
    title: scene?.title ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const words = wordCount(f.narration);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (f.narration.trim().length < 3) er.narration = 'Write the narration for this scene.';
    if (f.imagePrompt.trim().length < 3) er.imagePrompt = 'Describe the picture in a few words.';
    if (f.visual === 'code' && !f.visualSource.trim()) er.visualSource = 'Paste the code to show.';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    const body = {
      section: f.section.trim() || 'body',
      narration: f.narration.trim(),
      imagePrompt: f.imagePrompt.trim(),
      motion: f.motion,
      visual: f.visual,
      ...(f.visualSource.trim() ? { visualSource: scene?.visual === 'code' && f.visual === 'code' ? withEditedSource(scene.visualSource, f.visualSource) : f.visualSource } : {}),
      ...(f.timelineDate.trim() ? { timelineDate: f.timelineDate.trim() } : {}),
      ...(f.timelineLabel.trim() ? { timelineLabel: f.timelineLabel.trim() } : {}),
      title: f.title.trim(),
    };
    try {
      if (scene) await api(`/scenes/${scene.id}`, { method: 'PATCH', body });
      else await api(`/projects/${project.id}/scenes`, { method: 'POST', body });
      toast('success', scene ? `Scene ${scene.index} saved.` : 'Scene added at the end.');
      onSaved();
    } catch (err) {
      setErrors({ form: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={scene ? `Edit scene ${scene.index}` : 'Add a scene'} onClose={onClose} onSubmit={save} wide>
      {errors.form && (
        <div className="note note-error" role="alert">
          <div>{errors.form}</div>
        </div>
      )}
      <div className="form-grid">
        <Field label="Narration" hint={`${words} words, aim for 12 to 30`} error={errors.narration} className="full">
          <textarea className="textarea" value={f.narration} onChange={set('narration')} maxLength={400} aria-invalid={Boolean(errors.narration)} autoFocus />
        </Field>
        <Field label="Picture" error={errors.imagePrompt} hint="subject and action only, no text" className="full">
          <textarea className="textarea" value={f.imagePrompt} onChange={set('imagePrompt')} maxLength={600} aria-invalid={Boolean(errors.imagePrompt)} />
        </Field>
        <Field label="On-screen title" hint="optional, 1 to 4 words shown big as the scene opens" className="full">
          <input className="input" value={f.title} onChange={set('title')} maxLength={60} placeholder="THE ESCAPE" />
        </Field>
        <Field label="Visual type">
          <select className="select" value={f.visual} onChange={set('visual')}>
            {(Object.keys(VISUAL_LABELS) as SceneVisual[]).map((v) => (
              <option key={v} value={v}>
                {VISUAL_LABELS[v]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Camera move">
          <select className="select" value={f.motion} onChange={set('motion')}>
            {(Object.keys(MOTION_LABELS) as Motion[]).map((m) => (
              <option key={m} value={m}>
                {MOTION_LABELS[m]}
              </option>
            ))}
          </select>
        </Field>
        {(f.visual === 'code' || f.visual === 'diagram' || f.visual === 'cover') && (
          <Field label={f.visual === 'code' ? 'Code' : f.visual === 'cover' ? 'Book ISBN' : 'Diagram (Mermaid)'} error={errors.visualSource} className="full">
            <textarea className={`textarea ${f.visual !== 'cover' ? 'code' : ''}`} value={f.visualSource} onChange={set('visualSource')} maxLength={4000} />
          </Field>
        )}
        {timeline && (
          <>
            <Field label="Timeline date" hint="for example 1492">
              <input className="input" value={f.timelineDate} onChange={set('timelineDate')} maxLength={40} />
            </Field>
            <Field label="Timeline label">
              <input className="input" value={f.timelineLabel} onChange={set('timelineLabel')} maxLength={80} />
            </Field>
          </>
        )}
        <Field label="Section" hint="A short label for this part, such as Opening or The turn">
          <input className="input" value={f.section} onChange={set('section')} maxLength={40} />
        </Field>
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <Button type="submit" variant="primary" busy={busy}>
          {scene ? 'Save scene' : 'Add scene'}
        </Button>
      </div>
    </Dialog>
  );
}

/* ------------------------------ Render ------------------------------ */

/** The renders of a project, what the next one still needs, and how to start it. */
export function useRenderWork(p: Project, onChange: () => void) {
  const toast = useToast();
  const jobs = useApi(() => api<RenderJob[]>(`/projects/${p.id}/render-jobs`), [p.id]);
  const [busy, setBusy] = useState(false);
  useInterval(() => jobs.reload(true), 2500, LIVE.includes(p.status));
  useEffect(() => {
    jobs.reload(true);
  }, [p.status]); // eslint-disable-line react-hooks/exhaustive-deps
  const job = jobs.data?.[0];
  const account = useApi(() => api<ImageAccount>('/images/account'));
  const a = account.data;
  /** The server refused for want of a Cloudflare account, whatever the page thought. */
  const [refused, setRefused] = useState(false);
  const needsAccount = refused || (!!a?.required && (!a.connected || a.needsReconnect) && !a.drawnBrands.includes(p.preset.brandId));
  const failure = job?.error ? explain(job.error) : null;

  const start = async () => {
    setBusy(true);
    try {
      await api(`/projects/${p.id}/render`, { method: 'POST' });
      toast('success', 'Render started. It stops at image review for you.');
      onChange();
      jobs.reload(true);
    } catch (e) {
      // The start box itself asks for the account, so no second message pops up.
      if (explain(e).kind === 'image_account') setRefused(true);
      else toast('error', errText(e), { error: e, retry: start });
    } finally {
      setBusy(false);
    }
  };

  return { jobs, job, account: a, needsAccount, failure, start, busy };
}

/* ------------------------------ Pictures ------------------------------ */

/** The scene pictures: their state, their links, and making or accepting them. */
export function usePictures(p: Project, onChange: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const hasFiles = ['IMAGES_REVIEW', 'RENDERING', 'READY', 'PUBLISHED'].includes(p.status);
  const media = useApi(() => (hasFiles ? api<ProjectMedia>(`/projects/${p.id}/media`) : Promise.resolve(null)), [p.id, p.status]);
  const m = media.data;
  const byIndex = new Map((m?.scenes ?? []).map((x) => [x.index, x]));
  const working = (m?.scenes ?? []).some((x) => x.regenerating);
  useInterval(() => media.reload(true), 3000, working);

  const accept = async () => {
    setBusy(true);
    try {
      await api(`/projects/${p.id}/accept-images`, { method: 'POST' });
      toast('success', 'Images accepted. The video is being finished.');
      onChange();
    } catch (e) {
      toast('error', errText(e), { error: e });
    } finally {
      setBusy(false);
    }
  };

  /** True once the new picture is being made. */
  const regen = async (scene: Scene, prompt?: string) => {
    try {
      await api(`/projects/${p.id}/scenes/${scene.index}/regen-image`, { method: 'POST', body: prompt ? { prompt } : {} });
      toast('info', `Making a new picture for scene ${scene.index}.`);
      media.reload(true);
      if (prompt) onChange();
      return true;
    } catch (e) {
      toast('error', errText(e), { error: e });
      return false;
    }
  };

  const src = (index: number, width?: number) => (m ? mediaUrl(p.id, `scene/${index}`, m.token, { w: width, v: byIndex.get(index)?.version ?? undefined }) : '');

  return { media, m, byIndex, working, busy, accept, regen, src };
}

export function PromptDialog({ scene, onClose, onSave }: { scene: Scene; onClose: () => void; onSave: (prompt: string) => Promise<void> }) {
  const [text, setText] = useState(scene.imagePrompt);
  const [busy, setBusy] = useState(false);
  const tooShort = text.trim().length < 5;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (tooShort) return;
    setBusy(true);
    await onSave(text.trim());
    setBusy(false);
  };
  return (
    <Dialog title={`New picture for scene ${scene.index}`} onClose={onClose} onSubmit={submit}>
      <p className="small">{scene.narration}</p>
      <div style={{ marginTop: 16 }}>
        <Field label="What the picture shows" hint="subject and action only; the style is added for you" error={tooShort ? 'Describe the picture in a few words.' : undefined}>
          <textarea className="textarea" rows={4} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <Button type="submit" variant="primary" busy={busy} disabled={tooShort}>
          Make picture
        </Button>
      </div>
    </Dialog>
  );
}
