import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, apiUpload, mediaUrl, narratorSampleUrl } from '../api/client';
import type { Narration, Narrator, Project, Scene, VoiceMode } from '../api/types';
import { Spinner } from './States';
import { useApi } from '../hooks/useApi';
import { useInterval } from '../hooks/useInterval';
import { MIC_BLOCKED, useRecorder } from '../hooks/useRecorder';
import { useToast } from '../context/ToastContext';
import { Button } from './Bits';
import { Icon } from './Icon';
import { friendlyText } from '../api/problems';

const MODES: { key: VoiceMode; label: string }[] = [
  { key: 'COMPUTER', label: 'Computer voice' },
  { key: 'CLONE', label: 'My cloned voice' },
  { key: 'RECORDING', label: 'My own recording' },
];

/** Plain words for a toast or a form: limits and server trouble never show as code. */
const errText = (e: unknown) => friendlyText(e);
const seconds = (s: number | null) => (s == null ? '' : `${s.toFixed(1)} s`);

/** A link for the <audio> tag. The media token stands in for the login header. */
function useMediaToken(projectId: string) {
  const media = useApi(() => api<{ token: string }>(`/projects/${projectId}/media`), [projectId]);
  return media.data?.token ?? null;
}

/**
 * Who reads this video: the style's computer voice, a copy of the user's own voice, or the user's
 * own recordings. Recorded and made audio is shown per scene, to listen to.
 */
export function NarrationPanel({ project: p, isOwner, onChange }: { project: Project; isOwner: boolean; onChange: () => void }) {
  const toast = useToast();
  const scenes = [...(p.scenes ?? [])].sort((a, b) => a.index - b.index);
  const narration = useApi(() => api<Narration>(`/projects/${p.id}/narration`), [p.id, p.updatedAt, scenes.length]);
  const token = useMediaToken(p.id);
  const [busy, setBusy] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const wholeInput = useRef<HTMLInputElement>(null);
  const n = narration.data;
  const making = n?.making ?? null;
  const locked = p.status === 'RENDERING' || !isOwner || making !== null;
  // The server reads on by itself, so the page only looks how far it is.
  useInterval(() => narration.reload(true), 2000, making !== null);
  const mode = n?.mode ?? p.voiceMode ?? 'COMPUTER';

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast('success', ok);
      setVersion((v) => v + 1);
      narration.reload(true);
    } catch (e) {
      toast('error', errText(e), { error: e });
    } finally {
      setBusy(null);
    }
  };

  const setMode = (m: VoiceMode) =>
    run(`mode-${m}`, async () => {
      await api(`/projects/${p.id}/narration/mode`, { method: 'PUT', body: { mode: m } });
      onChange();
    });

  const uploadWhole = (file: File) => {
    const form = new FormData();
    form.append('audio', file);
    return run('whole', () => apiUpload(`/projects/${p.id}/narration/whole`, form), 'Recording cut into scenes. Listen to each one below.');
  };

  const stateOf = (i: number) => n?.scenes.find((s) => s.index === i);
  const todo = n?.scenes.filter((s) => s.state === 'missing' || s.state === 'stale').length ?? 0;

  return (
    <section className="narr" aria-labelledby="narr-title">
      <div className="narr-head">
        <h2 id="narr-title">Narration</h2>
        <div className="seg" role="group" aria-label="Who reads the narration">
          {MODES.map((m) => (
            <button key={m.key} type="button" aria-pressed={mode === m.key} disabled={locked || busy !== null} onClick={() => mode !== m.key && setMode(m.key)}>
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {mode === 'COMPUTER' && n && (
        <NarratorPicker
          current={n.narrator}
          styleVoice={n.styleVoice}
          locked={locked || busy !== null}
          onPick={(voiceId) =>
            run('narrator', async () => {
              await api(`/projects/${p.id}/narration/narrator`, { method: 'PUT', body: { voiceId } });
              onChange();
            })
          }
        />
      )}

      {mode === 'CLONE' && n && !n.cloneReady && (
        <div className="note note-warn">
          <div>
            Record your voice once first. <Link to="/voice">Open Voice</Link>
          </div>
        </div>
      )}

      {mode === 'CLONE' && n?.cloneReady && (
        <div className="narr-bar">
          <p className="narr-text" role="status">
            {making ? (
              `Reading in your voice: ${making.done} of ${making.total} scene${making.total === 1 ? '' : 's'} done. You can leave this page.`
            ) : (
              <>
                Read by <strong>{n.cloneName}</strong>, a copy of your own voice. <Link to="/voice">Change voice</Link>
              </>
            )}
          </p>
          <Button variant={todo ? 'primary' : undefined} size="sm" busy={busy === 'gen' || making !== null} disabled={locked || !todo} onClick={() => run('gen', () => api(`/projects/${p.id}/narration/generate`, { method: 'POST' }))}>
            <Icon name="sparkle" size={15} /> {making ? 'Reading' : todo ? `Make narration for ${todo} scene${todo === 1 ? '' : 's'}` : 'Narration is ready'}
          </Button>
        </div>
      )}

      {mode === 'CLONE' && n?.makingError && !making && (
        <div className="note note-warn">
          <div>The reading stopped: {n.makingError} The scenes already read are kept.</div>
        </div>
      )}

      {mode === 'RECORDING' && (
        <div className="narr-bar">
          <p className="narr-text">
            Record each scene below, or upload one recording of the whole script with a pause of about a second between scenes. It is cut at those pauses.
          </p>
          <input ref={wholeInput} type="file" accept="audio/*,video/webm" hidden onChange={(e) => e.target.files?.[0] && uploadWhole(e.target.files[0])} />
          <Button size="sm" busy={busy === 'whole'} disabled={locked} onClick={() => wholeInput.current?.click()}>
            <Icon name="upload" size={15} /> Upload whole script
          </Button>
        </div>
      )}

      {mode !== 'COMPUTER' && n && (
        <ol className={`narr-list ${mode === 'RECORDING' ? 'is-recording' : ''}`}>
          {scenes.map((s) => (
            <NarrationRow
              key={s.id}
              project={p}
              scene={s}
              mode={mode}
              state={stateOf(s.index)}
              src={token && stateOf(s.index)?.seconds != null ? mediaUrl(p.id, `voice/${s.index}`, token, { kind: mode === 'CLONE' ? 'clone' : 'recording', v: `${stateOf(s.index)?.seconds}-${version}` }) : null}
              locked={locked || (busy !== null && busy !== `rec-${s.index}`)}
              busy={busy}
              run={run}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

/** The free built-in narrators, each with a short sample to hear before choosing. */
function NarratorPicker({ current, styleVoice, locked, onPick }: { current: string | null; styleVoice: string | null; locked: boolean; onPick: (voiceId: string | null) => void }) {
  const narrators = useApi(() => api<Narrator[]>('/voice/narrators'));
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  useEffect(() => () => audio.current?.pause(), []);
  const chosen = current ?? styleVoice;

  const play = (id: string) => {
    audio.current?.pause();
    if (playing === id) return setPlaying(null);
    const a = new Audio(narratorSampleUrl(id));
    audio.current = a;
    setLoading(id);
    a.oncanplay = () => setLoading(null);
    a.onended = () => setPlaying(null);
    a.onerror = () => {
      setLoading(null);
      setPlaying(null);
    };
    void a.play().then(() => setPlaying(id)).catch(() => setLoading(null));
  };

  return (
    <>
      <p className="narr-text">Read by a free built-in narrator when the video renders. Press play to hear one. Your own voice, recorded or cloned, makes a channel sound least mass-produced.</p>
      <ul className="narrators" aria-label="Built-in narrators">
        {narrators.data?.map((v) => (
          <li key={v.id} className={`narrator ${chosen === v.id ? 'is-on' : ''}`}>
            <button type="button" className="btn btn-ghost btn-sm narrator-play" onClick={() => play(v.id)} aria-label={`${playing === v.id ? 'Stop' : 'Play'} ${v.name}`}>
              {loading === v.id ? <Spinner label="Loading" /> : <Icon name={playing === v.id ? 'pause' : 'play'} size={14} />}
            </button>
            <button type="button" className="narrator-pick" aria-pressed={chosen === v.id} disabled={locked} onClick={() => onPick(v.id === styleVoice ? null : v.id)}>
              <strong>
                {v.name}
                {v.id === styleVoice && <span className="hint"> · style's voice</span>}
              </strong>
              <span>{v.description}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function NarrationRow({
  project: p,
  scene: s,
  mode,
  state,
  src,
  locked,
  busy,
  run,
}: {
  project: Project;
  scene: Scene;
  mode: VoiceMode;
  state: Narration['scenes'][number] | undefined;
  src: string | null;
  locked: boolean;
  busy: string | null;
  run: (key: string, fn: () => Promise<unknown>, ok?: string) => Promise<void>;
}) {
  const toast = useToast();
  const fileInput = useRef<HTMLInputElement>(null);
  const send = (blob: Blob, name: string) => {
    const form = new FormData();
    form.append('audio', blob, name);
    return run(`rec-${s.index}`, () => apiUpload(`/projects/${p.id}/narration/${s.index}`, form, 'PUT'));
  };

  const rec = useRecorder(
    (blob) => void send(blob, `scene-${s.index}.webm`),
    () => toast('error', MIC_BLOCKED),
  );

  const label =
    !state || state.state === 'missing'
      ? 'No audio yet'
      : state.state === 'stale'
        ? 'Words or voice changed: make it again'
        : state.state === 'changed'
          ? 'Words changed since this was recorded'
          : seconds(state.seconds);

  return (
    <li className={`narr-row is-${state?.state ?? 'missing'}`}>
      <span className="narr-n mono">{String(s.index).padStart(2, '0')}</span>
      <div className="narr-main">
        <p className="clamp-2">{s.narration}</p>
        <span className="narr-state">{label}</span>
      </div>
      {src && state?.state !== 'missing' ? <audio controls preload="none" src={src} className="narr-audio" /> : <span className="narr-audio" />}
      <div className="narr-actions">
        {mode === 'RECORDING' && (
          <>
            {rec.recording ? (
              <Button size="sm" variant="danger" onClick={rec.stop}>
                <Icon name="stop" size={14} /> Stop
              </Button>
            ) : (
              <Button size="sm" busy={busy === `rec-${s.index}`} disabled={locked} onClick={rec.start} aria-label={`Record scene ${s.index}`}>
                <Icon name="mic" size={14} /> Record
              </Button>
            )}
            <input ref={fileInput} type="file" accept="audio/*,video/webm" hidden onChange={(e) => e.target.files?.[0] && send(e.target.files[0], e.target.files[0].name)} />
            <button type="button" className="icon-btn" disabled={locked || rec.recording} onClick={() => fileInput.current?.click()} aria-label={`Upload audio for scene ${s.index}`}>
              <Icon name="upload" size={14} />
            </button>
          </>
        )}
        {mode === 'CLONE' && state && state.state !== 'missing' && (
          <button
            type="button"
            className="icon-btn"
            disabled={locked}
            aria-label={`Make scene ${s.index} again`}
            title="Make this scene again"
            onClick={() => run(`gen-${s.index}`, () => api(`/projects/${p.id}/narration/generate/${s.index}`, { method: 'POST' }))}
          >
            <Icon name="refresh" size={14} />
          </button>
        )}
      </div>
    </li>
  );
}
