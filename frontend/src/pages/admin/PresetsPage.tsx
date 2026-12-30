import { useRef, useState } from 'react';
import { api, apiUpload, mediaUrl, narratorSampleUrl } from '../../api/client';
import type { Aspect, Preset, Project, ProjectMedia, StyleOptions, VideoFormat } from '../../api/types';
import { FORMAT_LABELS, besideName } from '../../api/types';
import { useApi } from '../../hooks/useApi';
import { useInterval } from '../../hooks/useInterval';
import { useToast } from '../../context/ToastContext';
import { ErrorState, Loading } from '../../components/States';
import { Button, ConfirmDialog, Dialog, Field, PageHead, formatDate } from '../../components/Bits';
import { PresetPoster } from '../../components/Poster';
import { Icon } from '../../components/Icon';
import { friendlyText } from '../../api/problems';

/** Plain words for a toast or a form: limits and server trouble never show as code. */
const errText = (e: unknown) => friendlyText(e);
/** ancient-history reads as "Ancient history". */
const baseName = (id: string) => id.charAt(0).toUpperCase() + id.slice(1).replace(/-/g, ' ');

/** The styles creators choose from. A style is added switched off, tried with a short test video, then switched on. */
export function PresetsPage() {
  const toast = useToast();
  const { data, error, loading, reload } = useApi(() => api<Preset[]>('/presets'));
  const options = useApi(() => api<StyleOptions>('/presets/options'));
  const [editing, setEditing] = useState<Preset | 'new' | null>(null);
  const [removing, setRemoving] = useState<Preset | null>(null);
  const [testing, setTesting] = useState<Preset | null>(null);
  const [busy, setBusy] = useState(false);
  const voiceName = (id: string) => options.data?.voices.find((v) => v.id === id)?.name ?? id;

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await api(`/presets/${removing.id}`, { method: 'DELETE' });
      toast('success', 'Style deleted.');
      reload(true);
    } catch (e) {
      toast('error', errText(e), { error: e });
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  };
  const turn = async (p: Preset, isActive: boolean) => {
    try {
      await api(`/presets/${p.id}`, { method: 'PATCH', body: { isActive } });
      toast('success', isActive ? `Creators can pick ${p.name} now.` : `${p.name} is hidden from creators.`);
      reload(true);
    } catch (e) {
      toast('error', errText(e), { error: e });
    }
  };

  return (
    <>
      <PageHead
        title="Styles"
        sub="The styles creators can choose. Add one, make a test video with it, then switch it on."
        actions={
          <button className="btn btn-primary" onClick={() => setEditing('new')}>
            <Icon name="plus" size={16} /> New style
          </button>
        }
      />
      {error && <ErrorState error={error} onRetry={() => reload()} />}
      {options.error && <ErrorState error={options.error} onRetry={() => options.reload()} />}
      {loading && !data && <Loading />}
      <ul className="style-cards">
        {data?.map((p) => (
          <li key={p.id} className="owner-card style-card">
            <div className={`style-card-art ${p.isActive ? '' : 'is-off'}`}>
              <PresetPoster preset={p} />
            </div>
            <div className="style-card-body">
              <h2>{p.name}</h2>
              <p className="cell-sub">
                {besideName(p, `${p.defaultMinutes} min`, voiceName(p.voiceId))}
              </p>
              <p className="cell-sub">{p.description}</p>
              <div className="style-card-foot">
                <label className="toggle">
                  <input type="checkbox" checked={p.isActive} onChange={(e) => turn(p, e.target.checked)} aria-label={`Creators can pick ${p.name}`} />
                  {p.isActive ? 'On' : 'Off'}
                </label>
                <span className="row nowrap" style={{ gap: 2 }}>
                  <button className="btn btn-sm btn-ghost" onClick={() => setTesting(p)} aria-label={`Test ${p.name}`}>
                    <Icon name="play" size={14} /> Test
                  </button>
                  <button className="icon-btn" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>
                    <Icon name="edit" size={16} />
                  </button>
                  <button className="icon-btn danger" onClick={() => setRemoving(p)} aria-label={`Delete ${p.name}`}>
                    <Icon name="trash" size={16} />
                  </button>
                </span>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {editing && options.data && (
        <StyleDialog
          preset={editing === 'new' ? null : editing}
          options={options.data}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            reload(true);
          }}
        />
      )}
      {testing && <TestDialog preset={testing} onClose={() => setTesting(null)} />}
      {removing && (
        <ConfirmDialog
          title={`Delete ${removing.name}?`}
          text="A style that videos already use cannot be deleted. Switch it off instead."
          busy={busy}
          onConfirm={remove}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
}

/** Makes a picture at most 1280 px wide, so the page of styles stays quick to open. */
async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('no picture'))), 'image/jpeg', 0.86));
}

function StyleDialog({ preset, options, onClose, onSaved }: { preset: Preset | null; options: StyleOptions; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  // A new style that was saved but whose cover failed is changed on the next try, not added twice.
  const [saved, setSaved] = useState<Preset | null>(preset);
  const [f, setF] = useState({
    name: preset?.name ?? '',
    format: (preset?.format ?? 'STORY') as VideoFormat,
    aspect: (preset?.aspect ?? 'LANDSCAPE') as Aspect,
    brandId: preset?.brandId ?? options.bases[0]?.id ?? '',
    description: preset?.description ?? '',
    voiceId: preset?.voiceId ?? 'am_michael',
    imageStyle: preset?.imageStyle ?? '',
    defaultMinutes: String(preset?.defaultMinutes ?? 8),
  });
  const [cover, setCover] = useState<Blob | null>(null);
  const [coverSrc, setCoverSrc] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const sample = useRef<HTMLAudioElement>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const base = options.bases.find((b) => b.id === f.brandId);
  const voices = options.voices.some((v) => v.id === f.voiceId) ? options.voices : [{ id: f.voiceId, name: f.voiceId, description: '' }, ...options.voices];

  const pickCover = async (file: File | undefined) => {
    if (!file) return;
    try {
      const small = await shrink(file);
      setCover(small);
      setCoverSrc(URL.createObjectURL(small));
      setErrors({ ...errors, cover: '' });
    } catch {
      setErrors({ ...errors, cover: 'That picture could not be read. Use a JPG, PNG or WebP.' });
    }
  };
  const listen = () => {
    const a = sample.current;
    if (!a) return;
    a.src = narratorSampleUrl(f.voiceId);
    a.play().catch(() => toast('error', 'The sample could not be played. Is the video engine running?'));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    const m = Number(f.defaultMinutes);
    if (f.name.trim().length < 2) er.name = 'At least 2 characters.';
    if (!f.brandId) er.brandId = 'Pick a base style.';
    if (!(m >= 0.5 && m <= 30)) er.defaultMinutes = 'Between 0.5 and 30.';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    const body = { ...f, name: f.name.trim(), defaultMinutes: m };
    try {
      const p = saved
        ? await api<Preset>(`/presets/${saved.id}`, { method: 'PATCH', body })
        : await api<Preset>('/presets', { method: 'POST', body: { ...body, isActive: false } });
      setSaved(p);
      if (cover) {
        const form = new FormData();
        form.append('cover', cover, 'cover.jpg');
        await apiUpload(`/presets/${p.id}/cover`, form, 'PUT');
      }
      toast('success', preset ? 'Style saved.' : 'Style added, switched off. Test it, then switch it on.');
      onSaved();
    } catch (err) {
      setErrors({ form: errText(err) });
    } finally {
      setBusy(false);
    }
  };
  const dropCover = async () => {
    if (!preset) return;
    setBusy(true);
    try {
      await api(`/presets/${preset.id}/cover`, { method: 'DELETE' });
      onSaved();
    } catch (err) {
      setErrors({ form: errText(err) });
      setBusy(false);
    }
  };

  return (
    <Dialog title={preset ? `Edit ${preset.name}` : 'New style'} onClose={onClose} onSubmit={save} wide>
      {errors.form && (
        <div className="note note-error" role="alert">
          <div>{errors.form}</div>
        </div>
      )}
      <div className="form-grid">
        <Field label="Name" error={errors.name}>
          <input className="input" value={f.name} onChange={set('name')} maxLength={80} autoFocus />
        </Field>
        <Field label="Base style" hint="sets the music, captions and picture rules" error={errors.brandId}>
          <select className="select" value={f.brandId} onChange={set('brandId')} title={base?.description}>
            {!base && f.brandId && <option value={f.brandId}>{baseName(f.brandId)}</option>}
            {options.bases.map((b) => (
              <option key={b.id} value={b.id}>
                {baseName(b.id)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Kind of video">
          <select className="select" value={f.format} onChange={set('format')}>
            {(Object.keys(FORMAT_LABELS) as VideoFormat[]).map((x) => (
              <option key={x} value={x}>
                {FORMAT_LABELS[x]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Shape">
          <select className="select" value={f.aspect} onChange={set('aspect')}>
            <option value="LANDSCAPE">16:9 wide</option>
            <option value="PORTRAIT">9:16 upright</option>
          </select>
        </Field>
        <Field label="Voice">
          <span className="price-pair">
            <select className="select" value={f.voiceId} onChange={set('voiceId')}>
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                  {v.description && ` · ${v.description}`}
                </option>
              ))}
            </select>
            <button type="button" className="icon-btn" onClick={listen} aria-label="Listen to this voice">
              <Icon name="play" size={16} />
            </button>
          </span>
        </Field>
        <Field label="Usual length (min)" error={errors.defaultMinutes}>
          <input className="input" type="number" step={0.25} value={f.defaultMinutes} onChange={set('defaultMinutes')} />
        </Field>
        <Field label="Description" hint="creators read this" className="full">
          <input className="input" value={f.description} onChange={set('description')} maxLength={500} />
        </Field>
        <Field label="How the pictures look" hint="a short description in words, added to every picture" className="full">
          <textarea
            className="textarea"
            value={f.imageStyle}
            onChange={set('imageStyle')}
            maxLength={500}
            placeholder="watercolour painting, soft pastel colours, white paper texture"
          />
        </Field>
        <div className="full cover-pick">
          {coverSrc ? <img src={coverSrc} alt="The new cover" /> : preset && <PresetPoster preset={preset} />}
          <div>
            <Field label="Cover picture" hint="JPG, PNG or WebP" error={errors.cover}>
              <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => pickCover(e.target.files?.[0])} />
            </Field>
            {preset && preset.coverVersion > 0 && !cover && (
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={dropCover}>
                Remove uploaded cover
              </button>
            )}
          </div>
        </div>
      </div>
      <audio ref={sample} hidden />
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <Button type="submit" variant="primary" busy={busy}>
          Save style
        </Button>
      </div>
    </Dialog>
  );
}

const STEP: Partial<Record<Project['status'], string>> = {
  DRAFT: 'Writing the script',
  SCRIPTED: 'Checking the script',
  APPROVED: 'Starting the video',
  RENDERING: 'Making the video',
  IMAGES_REVIEW: 'Making the video',
};

/** Makes one short video with a style, start to finish, so the admin sees the result before creators do. */
function TestDialog({ preset, onClose }: { preset: Preset; onClose: () => void }) {
  const toast = useToast();
  const tests = useApi(() => api<Project[]>('/admin/style-tests'));
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const mine = tests.data?.filter((t) => t.presetId === preset.id) ?? [];
  const running = mine.some((t) => t.autoState === 'running');
  useInterval(() => tests.reload(true), 4000, running);

  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    if (topic.trim().length < 3) return toast('error', 'Type what the test video is about.');
    setBusy(true);
    try {
      await api('/admin/style-tests', { method: 'POST', body: { presetId: preset.id, topic: topic.trim() } });
      setTopic('');
      await tests.reload(true);
    } catch (err) {
      toast('error', errText(err), { error: err });
    } finally {
      setBusy(false);
    }
  };
  const drop = async (t: Project) => {
    try {
      await api(`/projects/${t.id}`, { method: 'DELETE' });
      tests.reload(true);
    } catch (err) {
      toast('error', errText(err), { error: err });
    }
  };

  return (
    <Dialog title={`Test ${preset.name}`} onClose={onClose} onSubmit={start} wide>
      <p className="cell-sub">Makes one half-minute video. Creators don't see it. It uses a few pictures of your shared Cloudflare allowance and takes some minutes, and you can close this window meanwhile.</p>
      <div className="test-start">
        <Field label="What is the video about?">
          <input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={300} placeholder="A fox finds a lantern in the snow" />
        </Field>
        <Button type="submit" variant="primary" busy={busy} disabled={running}>
          Make a test
        </Button>
      </div>
      {tests.error && <ErrorState error={tests.error} onRetry={() => tests.reload()} />}
      <ul className="tests">
        {mine.map((t) => (
          <li key={t.id}>
            <div className="test-head">
              <div>
                <strong>{t.title}</strong>
                <div className="cell-sub">
                  {t.status === 'READY'
                    ? `Finished · ${formatDate(t.updatedAt)}`
                    : t.autoState === 'stopped'
                      ? `Stopped: ${t.autoNote ?? 'it could not be made.'}`
                      : t.autoNextAt && t.autoNote
                        ? `${t.autoNote} Trying again ${formatDate(t.autoNextAt)}.`
                        : `${STEP[t.status] ?? 'Working'}…`}
                </div>
              </div>
              {t.status !== 'RENDERING' && (
                <button type="button" className="icon-btn danger" onClick={() => drop(t)} aria-label={`Delete the test ${t.title}`}>
                  <Icon name="trash" size={16} />
                </button>
              )}
            </div>
            {t.status === 'READY' && <TestVideo project={t} />}
          </li>
        ))}
      </ul>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}

function TestVideo({ project: t }: { project: Project }) {
  const media = useApi(() => api<ProjectMedia>(`/projects/${t.id}/media`), [t.id]);
  if (media.error) return <p className="cell-sub">The video could not be loaded.</p>;
  if (!media.data) return null;
  if (!media.data.hasVideo) return <p className="cell-sub">There is no video file for this test.</p>;
  return <video controls preload="metadata" src={mediaUrl(t.id, 'video', media.data.token)} />;
}
