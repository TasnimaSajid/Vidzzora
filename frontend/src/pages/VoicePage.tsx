import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, apiBlob, apiUpload } from '../api/client';
import type { ClonedVoice } from '../api/types';
import { useApi } from '../hooks/useApi';
import { MIC_BLOCKED, useRecorder } from '../hooks/useRecorder';
import { useToast } from '../context/ToastContext';
import { ErrorState, Loading } from '../components/States';
import { Button, ConfirmDialog, Field, PageHead, formatDate } from '../components/Bits';
import { Icon } from '../components/Icon';
import { friendlyText } from '../api/problems';

const MAX_MB = 60;

/** About 25 seconds aloud. It says what the recording is for, so the recording itself carries the consent. */
const PASSAGE =
  'This is my own voice, and I agree that Vidzzora makes a copy of it to read my videos. I am speaking the way I would tell a friend a good story. ' +
  'Some parts are calm and slow. Others are a little faster, because something is about to happen! And now and then, I stop to ask a question. What would you have done?';

/** The user's own voice, copied from one recording by Vidzzora itself. */
export function VoicePage() {
  const toast = useToast();
  const voice = useApi(() => api<ClonedVoice>('/voice/clone'));
  const v = voice.data;
  const [again, setAgain] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);

  if (voice.loading && !v) return <Loading />;
  if (voice.error) return <ErrorState error={voice.error} onRetry={() => voice.reload()} />;

  const remove = async () => {
    setBusy(true);
    try {
      await api('/voice/clone', { method: 'DELETE' });
      toast('success', 'Your voice is deleted.');
      setAgain(false);
      voice.reload(true);
    } catch (e) {
      toast('error', friendlyText(e), { error: e });
    } finally {
      setBusy(false);
      setRemoving(false);
    }
  };

  return (
    <>
      <PageHead art="night" title="Voice" sub="Record yourself once, and your videos can be read in your own voice." />

      {v?.ready && (
        <section className="voice-block">
          <div className="voice-block-head">
            <h2>{v.name}</h2>
            <span className="status status-PUBLISHED">Ready</span>
          </div>
          <div className="voice-key">
            <VoiceSample />
            {!again && (
              <button className="btn btn-ghost btn-sm" onClick={() => setAgain(true)}>
                Record again
              </button>
            )}
            <button className="btn btn-ghost btn-sm text-danger" onClick={() => setRemoving(true)}>
              Delete my voice
            </button>
          </div>
          <p className="fineprint">
            Copied from {Math.round(v.seconds ?? 0)} seconds of speech.
            {v.consentedAt && ` You confirmed that it is your own voice on ${formatDate(v.consentedAt, false)}.`} To use it, pick "My cloned voice" in the Narration panel of a video's
            script.
          </p>
        </section>
      )}

      {(!v?.ready || again) && (
        <CloneForm
          replacing={Boolean(v?.ready)}
          onCancel={() => setAgain(false)}
          onDone={() => {
            setAgain(false);
            voice.reload(true);
          }}
        />
      )}

      {removing && (
        <ConfirmDialog
          title="Delete your voice?"
          text="Your recording is deleted from Vidzzora. Narration already made for your videos is kept, but no new narration can be read in your voice."
          confirmLabel="Delete my voice"
          busy={busy}
          onConfirm={remove}
          onClose={() => setRemoving(false)}
        />
      )}
    </>
  );
}

/** Plays a sentence in the user's voice, which the server makes on the spot. */
function VoiceSample() {
  const toast = useToast();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const make = async () => {
    setBusy(true);
    try {
      setUrl(URL.createObjectURL(await apiBlob('/voice/clone/sample')));
    } catch (e) {
      toast('error', friendlyText(e), { error: e });
    } finally {
      setBusy(false);
    }
  };

  return url ? (
    <audio controls autoPlay src={url} className="narr-audio" aria-label="A sentence in your voice" />
  ) : (
    <Button size="sm" busy={busy} onClick={make}>
      <Icon name="play" size={14} /> {busy ? 'Making a sample' : 'Hear my voice'}
    </Button>
  );
}

function CloneForm({ replacing, onCancel, onDone }: { replacing: boolean; onCancel: () => void; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('My voice');
  const [sample, setSample] = useState<{ blob: Blob; name: string; url: string } | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const fileInput = useRef<HTMLInputElement>(null);
  const url = sample?.url;
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const take = (blob: Blob, fileName: string) => {
    setErrors({});
    setSample({ blob, name: fileName, url: URL.createObjectURL(blob) });
  };
  const rec = useRecorder(
    (blob) => take(blob, 'my-voice.webm'),
    () => toast('error', MIC_BLOCKED),
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (name.trim().length < 2) er.name = 'Name the voice, for example "My voice".';
    if (!sample) er.sample = 'Record your voice, or choose a recording of it.';
    else if (sample.blob.size > MAX_MB * 1024 * 1024) er.sample = `The recording is larger than ${MAX_MB} MB. Half a minute of speech is enough.`;
    if (!consent) er.consent = 'Tick the box to confirm this is your own voice.';
    setErrors(er);
    if (!sample || Object.keys(er).length) return;
    const form = new FormData();
    form.append('name', name.trim());
    form.append('consent', 'true');
    form.append('sample', sample.blob, sample.name);
    setBusy(true);
    try {
      await apiUpload('/voice/clone', form, 'PUT');
      toast('success', 'Your voice is ready. Press "Hear my voice" to listen to it.');
      onDone();
    } catch (err) {
      toast('error', friendlyText(err), { error: err });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="voice-block">
      <div className="voice-block-head">
        <h2>{replacing ? 'Record your voice again' : 'Copy your own voice'}</h2>
      </div>
      <form onSubmit={submit} noValidate className="voice-clone">
        <Field label="Name" error={errors.name}>
          <input className="input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="voice-record" role="group" aria-label="Recording of your voice">
          <p>Read this aloud in a quiet room, the way you want your videos to sound:</p>
          <blockquote>{PASSAGE}</blockquote>
          <div className="voice-key">
            {rec.recording ? (
              <Button type="button" variant="danger" onClick={rec.stop}>
                <Icon name="stop" size={15} /> Stop ({rec.seconds} s)
              </Button>
            ) : (
              <Button type="button" onClick={rec.start} disabled={busy}>
                <Icon name="mic" size={15} /> {sample ? 'Record again' : 'Record'}
              </Button>
            )}
            <input ref={fileInput} type="file" accept="audio/*,video/webm" hidden onChange={(e) => e.target.files?.[0] && take(e.target.files[0], e.target.files[0].name)} />
            <button type="button" className="btn btn-ghost" disabled={rec.recording || busy} onClick={() => fileInput.current?.click()}>
              <Icon name="upload" size={15} /> Use a file instead
            </button>
          </div>
          {sample && !rec.recording && <audio controls src={sample.url} className="narr-audio" aria-label="Your recording" />}
          {errors.sample && <span className="field-error">{errors.sample}</span>}
        </div>
        <label className={`voice-check ${errors.consent ? 'has-error' : ''}`}>
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>This is my own voice, and I agree that Vidzzora stores this recording and copies my voice from it. I will not copy anyone else's voice.</span>
        </label>
        {errors.consent && <span className="field-error">{errors.consent}</span>}
        <div className="voice-key-actions">
          <Button type="submit" variant="primary" busy={busy} disabled={rec.recording}>
            Make my voice
          </Button>
          {replacing && (
            <button type="button" className="btn btn-ghost" onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
      </form>
      <p className="fineprint">
        Your recording stays on Vidzzora's own server and is used only for your videos. You can delete it here at any time. The copy speaks English. Copying someone else's voice without their
        permission is not allowed here, breaks YouTube's rules and is often against the law. Made with{' '}
        <a className="link" href="https://huggingface.co/kyutai/pocket-tts" target="_blank" rel="noreferrer">
          Pocket TTS by Kyutai
        </a>{' '}
        (<a className="link" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>).
      </p>
    </section>
  );
}
