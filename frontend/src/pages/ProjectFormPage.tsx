import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../api/client';
import type { Preset, Project } from '../api/types';
import { FORMAT_LABELS, besideName } from '../api/types';
import { useApi } from '../hooks/useApi';
import { useToast } from '../context/ToastContext';
import { ErrorState, Loading } from '../components/States';
import { Button, Field } from '../components/Bits';
import { PresetPoster } from '../components/Poster';
import { Icon } from '../components/Icon';
import { briefFor } from '../brand/briefs';

interface FormState {
  title: string;
  topic: string;
  presetId: string;
  targetMinutes: string;
  tags: string;
  description: string;
}

/** Create a project (/projects/new) or edit one (/projects/:id/edit). A new one can arrive with its sentence already written (?topic=) or its format chosen (?format=). */
export function ProjectFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const presets = useApi(() => api<Preset[]>('/presets'));
  const existing = useApi(() => (id ? api<Project>(`/projects/${id}`) : Promise.resolve(null)), [id]);
  const [form, setForm] = useState<FormState>(() => ({
    title: '',
    topic: editing ? '' : (params.get('topic') ?? '').slice(0, 300),
    presetId: '',
    targetMinutes: '',
    tags: '',
    description: '',
  }));
  const [errors, setErrors] = useState<Partial<Record<keyof FormState | 'form', string>>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const p = existing.data;
    if (p) {
      setForm({
        title: p.title,
        topic: p.topic,
        presetId: p.presetId,
        targetMinutes: String(p.targetMinutes),
        tags: p.tags.join(', '),
        description: p.description,
      });
    }
  }, [existing.data]);

  // Arriving from a style on Home, or a format card on the landing page (its first style): it is picked, and can be changed.
  const wanted = editing ? null : params.get('format');
  const wantedStyle = editing ? null : params.get('style');
  useEffect(() => {
    const p = wantedStyle || wanted ? presets.data?.find((x) => (wantedStyle ? x.id === wantedStyle : x.format === wanted)) : undefined;
    if (p) setForm((f) => (f.presetId ? f : { ...f, presetId: p.id, targetMinutes: f.targetMinutes || String(p.defaultMinutes) }));
  }, [wanted, wantedStyle, presets.data]);

  const preset = presets.data?.find((p) => p.id === form.presetId);
  // The question, example topic, helper line and example title follow the picked style.
  const brief = briefFor(preset);
  const swap = preset?.id ?? 'none';
  const [flip, setFlip] = useState(false);
  useEffect(() => setFlip((f) => !f), [swap]);
  // A field's error goes away as soon as it is edited, so a fixed field never keeps a stale message.
  const clear = (...keys: (keyof FormState | 'form')[]) =>
    setErrors((e) => {
      if (!keys.some((k) => e[k])) return e;
      const next = { ...e };
      keys.forEach((k) => delete next[k]);
      return next;
    });
  const [lengthTouched, setLengthTouched] = useState(false);
  const set = (k: keyof FormState) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setForm({ ...form, [k]: e.target.value });
    if (k === 'targetMinutes') setLengthTouched(true);
    clear(k);
  };

  // Picking a style fills its usual length, unless the creator typed their own.
  const pickPreset = (p: Preset) => {
    setForm({ ...form, presetId: p.id, targetMinutes: lengthTouched && form.targetMinutes ? form.targetMinutes : String(p.defaultMinutes) });
    clear('presetId', ...(lengthTouched && form.targetMinutes ? [] : (['targetMinutes'] as const)));
  };

  const validate = () => {
    const e: typeof errors = {};
    if (form.title.trim().length < 3) e.title = 'Give the video a title of at least 3 characters.';
    if (form.title.length > 120) e.title = 'Keep the title under 120 characters.';
    if (form.topic.trim().length < 5) e.topic = 'Describe the topic in at least 5 characters.';
    if (!editing && !form.presetId) e.presetId = 'Pick a style for the video.';
    const m = Number(form.targetMinutes || preset?.defaultMinutes);
    if (!(m >= 0.5 && m <= 30)) e.targetMinutes = 'Length must be between 0.5 and 30 minutes.';
    return e;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const minutes = Number(form.targetMinutes || preset?.defaultMinutes);
      let saved: Project;
      if (editing) {
        saved = await api<Project>(`/projects/${id}`, {
          method: 'PATCH',
          body: {
            title: form.title.trim(),
            topic: form.topic.trim(),
            targetMinutes: minutes,
            description: form.description,
            tags: form.tags
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean),
          },
        });
        toast('success', 'Project saved.');
      } else {
        saved = await api<Project>('/projects', {
          method: 'POST',
          body: { title: form.title.trim(), topic: form.topic.trim(), presetId: form.presetId, targetMinutes: minutes },
        });
        toast('success', 'Project created. Now generate its script.');
      }
      navigate(`/projects/${saved.id}`);
    } catch (err) {
      setErrors({ form: err instanceof ApiError ? [err.message, ...err.fieldErrors].join(' ') : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  };

  if (presets.loading || existing.loading) return <Loading />;
  if (presets.error || existing.error) return <ErrorState error={presets.error ?? existing.error} />;

  const sorted = [...presets.data!].sort((a, b) => FORMAT_LABELS[a.format].localeCompare(FORMAT_LABELS[b.format]) || a.name.localeCompare(b.name));

  return (
    <form onSubmit={submit} noValidate className={`maker ${editing ? 'is-edit' : ''}`}>
      <div className="maker-brief">
        <Link to={editing ? `/projects/${id}` : '/projects'} className="back">
          <Icon name="chevron-left" size={16} /> {editing ? (existing.data?.title ?? 'Project') : 'Projects'}
        </Link>
        <h1 className="t-h1">{editing ? 'Edit details' : 'New video'}</h1>

        {errors.form && (
          <div className="note note-error" role="alert">
            <div>{errors.form}</div>
          </div>
        )}

        <div className={`brief ${errors.topic ? 'has-error' : ''}`}>
          <label htmlFor="topic">
            <span className="brief-swap" key={swap}>
              {brief.label}
            </span>
          </label>
          <textarea
            id="topic"
            value={form.topic}
            onChange={set('topic')}
            maxLength={300}
            rows={3}
            autoFocus={!editing && !form.topic}
            aria-invalid={Boolean(errors.topic)}
            aria-describedby={errors.topic ? 'topic-error' : undefined}
            placeholder={brief.placeholder}
            className={flip ? 'ph-swap-a' : 'ph-swap-b'}
          />
          <span className="brief-foot">
            {errors.topic ? (
              <span className="field-error" id="topic-error">
                {errors.topic}
              </span>
            ) : (
              <span className="brief-swap" key={swap}>
                {brief.hint}
              </span>
            )}
            <span className="mono">{form.topic.length} / 300</span>
          </span>
        </div>

        <div className="form-grid">
          <Field label="Title" error={errors.title} className="full">
            <input className="input" value={form.title} onChange={set('title')} maxLength={120} aria-invalid={Boolean(errors.title)} placeholder={brief.title} />
          </Field>
          <Field label="Length in minutes" hint={preset ? `${preset.name} default: ${preset.defaultMinutes}` : undefined} error={errors.targetMinutes} className={editing ? '' : 'full'}>
            <input
              className="input"
              type="number"
              min={0.5}
              max={30}
              step={0.25}
              value={form.targetMinutes}
              onChange={set('targetMinutes')}
              aria-invalid={Boolean(errors.targetMinutes)}
              placeholder={preset ? String(preset.defaultMinutes) : '0.5 to 30'}
            />
          </Field>
          {editing && (
            <>
              <Field label="Tags" hint="comma separated">
                <input className="input" value={form.tags} onChange={set('tags')} />
              </Field>
              <Field label="YouTube description" className="full">
                <textarea className="textarea" value={form.description} onChange={set('description')} maxLength={5000} rows={6} />
              </Field>
            </>
          )}
        </div>

        {editing && existing.data?.status === 'APPROVED' && (
          <div className="note note-warn">
            <div>Changing the topic or length sends the script back for approval.</div>
          </div>
        )}

        <div className="maker-actions">
          <Button type="submit" variant="primary" size="lg" busy={busy}>
            {editing ? 'Save changes' : 'Create project'}
          </Button>
          <button type="button" className="btn btn-ghost btn-lg" onClick={() => navigate(-1)}>
            Cancel
          </button>
        </div>
      </div>

      {!editing && (
        <fieldset className="maker-styles">
          <legend>
            Style
            {errors.presetId ? <span className="field-error">{errors.presetId}</span> : <span>Sets the way it is written, the voice and the look of the pictures.</span>}
          </legend>
          <div className="preset-grid">
            {sorted.map((p) => (
              <button type="button" key={p.id} className="preset" aria-pressed={form.presetId === p.id} onClick={() => pickPreset(p)}>
                <span className="frame">
                  <PresetPoster preset={p} />
                  <span className="preset-check" aria-hidden="true">
                    <Icon name="check" size={14} />
                  </span>
                  <span className="preset-over">
                    <span className="preset-name">{p.name}</span>
                    <span className="preset-format">
                      {besideName(p, `${p.defaultMinutes} min`)}
                    </span>
                  </span>
                </span>
              </button>
            ))}
          </div>
        </fieldset>
      )}
    </form>
  );
}
