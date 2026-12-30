import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, apiUpload, mediaUrl } from '../api/client';
import type { Channel, Project, ProjectMedia, Publication, Schedule, Visibility } from '../api/types';
import { useApi } from '../hooks/useApi';
import { useInterval } from '../hooks/useInterval';
import { useToast } from '../context/ToastContext';
import { Loading, Spinner } from './States';
import { Button, Field, formatDate, isDemoChannel } from './Bits';
import { Icon } from './Icon';
import { friendlyText } from '../api/problems';

/** Plain words for a toast or a form: limits and server trouble never show as code. */
const errText = (e: unknown) => friendlyText(e);
const THUMBNAILS = [1, 2, 3];

interface Draft {
  youtubeTitle: string;
  description: string;
  tags: string;
  thumbnailText: string;
  thumbnail: number;
}

const savedDetails = (p: Project): Draft => ({
  youtubeTitle: p.youtubeTitle || p.title.slice(0, 100),
  description: p.description,
  tags: p.tags.join(', '),
  thumbnailText: p.thumbnailText,
  thumbnail: Number(p.thumbnailPath?.match(/thumbnail_(\d)\.png$/)?.[1] ?? 1),
});

/** The title, description with timeline, tags and thumbnail a finished video goes to YouTube with. Written for the owner, who can change it all. */
export function YouTubeDetails({ project: p, media, onChange }: { project: Project; media: ProjectMedia | null; onChange: () => void }) {
  const toast = useToast();
  const writing = p.detailsState === 'writing';
  const saved = savedDetails(p);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const d = draft ?? saved;
  const set = (change: Partial<Draft>) => setDraft({ ...d, ...change });
  useInterval(onChange, 2500, writing);

  const write = async () => {
    try {
      await api(`/projects/${p.id}/youtube-details`, { method: 'POST' });
      setDraft(null);
      onChange();
    } catch (e) {
      toast('error', errText(e), { error: e });
    }
  };

  // A video made before the writer existed gets its details the first time it is opened.
  const asked = useRef('');
  useEffect(() => {
    if (p.detailsState !== '' || asked.current === p.id) return;
    asked.current = p.id;
    void write();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.id, p.detailsState]);

  // Say so when the writer was asked again but could not be reached: the old details are kept.
  const before = useRef<string | null>(null);
  useEffect(() => {
    const now = `${p.youtubeTitle}\n${p.description}\n${p.thumbnailText}`;
    if (writing) before.current ??= now;
    else {
      if (before.current === now && p.youtubeTitle) toast('error', 'The writer is busy, so nothing was changed. Try again in a minute.');
      before.current = null;
    }
  }, [writing, p.youtubeTitle, p.description, p.thumbnailText, toast]);

  // The user's own picture on a thumbnail, for any kind of video. It replaces the picture of the
  // thumbnail that is picked, keeps the words on top, and uses up none of their pictures.
  const [ownNow, setOwnNow] = useState<number[] | null>(null);
  const own = ownNow ?? media?.ownThumbnails ?? [];
  const [picturing, setPicturing] = useState(false);
  const [stamp, setStamp] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const ownPicture = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = '';
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return toast('error', 'Use a JPEG, PNG or WebP picture.');
    if (file.size > 10 * 1024 * 1024) return toast('error', 'That picture is over 10 MB. Use a smaller one.');
    const n = d.thumbnail;
    setPicturing(true);
    try {
      const form = new FormData();
      form.append('picture', file);
      await apiUpload(`/projects/${p.id}/youtube-details/thumbnail/${n}`, form, 'PUT');
      setOwnNow([...own.filter((x) => x !== n), n]);
      setStamp(Date.now());
      toast('success', `Thumbnail ${n} now uses your picture.`);
      onChange();
    } catch (e) {
      toast('error', errText(e), { error: e });
    } finally {
      setPicturing(false);
    }
  };
  const madePicture = async () => {
    const n = d.thumbnail;
    setPicturing(true);
    try {
      await api(`/projects/${p.id}/youtube-details/thumbnail/${n}`, { method: 'DELETE' });
      setOwnNow(own.filter((x) => x !== n));
      setStamp(Date.now());
      onChange();
    } catch (e) {
      toast('error', errText(e), { error: e });
    } finally {
      setPicturing(false);
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const tags = d.tags.split(',').map((t) => t.trim().replace(/^#/, '')).filter(Boolean);
      await api(`/projects/${p.id}/youtube-details`, { method: 'PATCH', body: { ...d, tags } });
      setDraft(null);
      toast('success', 'Saved.');
      onChange();
    } catch (err) {
      toast('error', errText(err), { error: err });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="video-details yt" onSubmit={save} noValidate>
      <div className="yt-head">
        <h3>YouTube details</h3>
        {!writing && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={write}>
            Write again
          </button>
        )}
      </div>
      {writing ? (
        <div className="note" role="status">
          <Spinner label="Writing" />
          <div>Writing the title, description, timeline and thumbnail words. This takes up to a minute.</div>
        </div>
      ) : (
        <div className="stack">
          {p.detailsState === 'basic' && (
            <div className="note">
              <div>The writer was busy, so these are simple details from your script. Press Write again in a minute for better ones.</div>
            </div>
          )}
          <Field label="Title" hint={`${d.youtubeTitle.length} of 100`}>
            <input className="input" maxLength={100} value={d.youtubeTitle} onChange={(e) => set({ youtubeTitle: e.target.value })} />
          </Field>
          <Field label="Description" hint="the timeline becomes chapters on YouTube">
            <textarea className="textarea" rows={12} maxLength={5000} value={d.description} onChange={(e) => set({ description: e.target.value })} />
          </Field>
          <Field label="Tags" hint="separated by commas">
            <input className="input" value={d.tags} onChange={(e) => set({ tags: e.target.value })} />
          </Field>
          {media?.hasThumbnail && (
            <>
              <fieldset className="yt-thumbs">
                <legend>Thumbnail</legend>
                {THUMBNAILS.map((n) => (
                  <label key={n} className="yt-thumb">
                    <input type="radio" name="thumbnail" checked={d.thumbnail === n} onChange={() => set({ thumbnail: n })} />
                    <img src={mediaUrl(p.id, `thumbnail/${n}`, media.token, { v: `${p.updatedAt}-${stamp}` })} alt={own.includes(n) ? `Thumbnail ${n}, your own picture` : `Thumbnail ${n}`} loading="lazy" />
                    {own.includes(n) && <span className="yt-thumb-own">Yours</span>}
                  </label>
                ))}
              </fieldset>
              <div className="yt-own">
                <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void ownPicture(e.target.files?.[0])} />
                <Button type="button" size="sm" busy={picturing} onClick={() => fileRef.current?.click()}>
                  <Icon name="upload" size={14} /> Use your own picture
                </Button>
                {own.includes(d.thumbnail) && (
                  <button type="button" className="btn btn-ghost btn-sm" disabled={picturing} onClick={madePicture}>
                    Use the made picture again
                  </button>
                )}
                <p className="tiny dim">Your picture replaces thumbnail {d.thumbnail} and keeps the words on top. JPEG, PNG or WebP. Wide pictures fit best.</p>
              </div>
              <Field label="Words on the thumbnail" hint="2 to 4 work best">
                <input className="input" maxLength={40} value={d.thumbnailText} onChange={(e) => set({ thumbnailText: e.target.value })} />
              </Field>
            </>
          )}
          <div className="yt-actions">
            <Button type="submit" variant={draft ? 'primary' : undefined} busy={busy} disabled={!draft || !d.youtubeTitle.trim()}>
              Save details
            </Button>
            {media?.hasVideo && (
              <a className="btn btn-ghost" href={mediaUrl(p.id, 'captions', media.token)}>
                <Icon name="download" size={14} /> Captions file
              </a>
            )}
          </div>
        </div>
      )}
    </form>
  );
}

const VISIBILITY: { value: Visibility; label: string; hint: string }[] = [
  { value: 'private', label: 'Private', hint: 'Only you can watch it.' },
  { value: 'unlisted', label: 'Unlisted', hint: 'Anyone with the link can watch it.' },
  { value: 'public', label: 'Public', hint: 'Everyone can find and watch it.' },
];

export function VisibilityChoice({ value, onChange }: { value: Visibility; onChange: (v: Visibility) => void }) {
  return (
    <fieldset className="yt-choice">
      <legend>Who can watch</legend>
      {VISIBILITY.map((v) => (
        <label key={v.value}>
          <input type="radio" name="visibility" checked={value === v.value} onChange={() => onChange(v.value)} />
          <span>{v.label}</span>
        </label>
      ))}
      <p className="tiny dim">{VISIBILITY.find((v) => v.value === value)!.hint}</p>
    </fieldset>
  );
}

/** A schedule's finished video: nothing is posted until its owner has watched it and approved it. */
export function ReviewPanel({ project: p, onChange }: { project: Project; onChange: () => void }) {
  const toast = useToast();
  const schedule = useApi(() => api<Schedule>(`/schedules/${p.scheduleId}`), [p.scheduleId]);
  const [picked, setVisibility] = useState<Visibility | null>(null);
  const visibility = picked ?? schedule.data?.visibility ?? 'private';
  const [busy, setBusy] = useState<'yes' | 'no' | null>(null);
  const [error, setError] = useState('');
  const onTime = p.postAt && +new Date(p.postAt) > Date.now();

  const answer = async (approve: boolean) => {
    setBusy(approve ? 'yes' : 'no');
    setError('');
    try {
      const pub = await api<Publication | null>(`/projects/${p.id}/post-review`, { method: 'POST', body: approve ? { approve, visibility } : { approve } });
      if (pub) toast('success', `Approved. It posts ${formatDate(pub.scheduledFor)}.`);
      onChange();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <aside className="panel" aria-labelledby="review-h">
      <h2 id="review-h">Approve this video</h2>
      <div className="stack">
        {error && (
          <div className="note note-error" role="alert">
            <div>{error}</div>
          </div>
        )}
        <p>
          {onTime ? (
            <>
              Watch it first. Once you approve it, it posts <strong>{formatDate(p.postAt!)}</strong>. Vidzzora has to be running then.
            </>
          ) : (
            'Its posting time has passed. Once you approve it, it posts on the next free day of your schedule.'
          )}
        </p>
        <VisibilityChoice value={visibility} onChange={setVisibility} />
        <Button variant="primary" busy={busy === 'yes'} disabled={busy !== null} onClick={() => answer(true)}>
          Approve
        </Button>
        <Button variant="ghost" busy={busy === 'no'} disabled={busy !== null} onClick={() => answer(false)}>
          Choose another time or channel
        </Button>
      </div>
    </aside>
  );
}

/** Posting: now or at a chosen time, as Private, Unlisted or Public. */
export function PostPanel({ project: p, onChange }: { project: Project; onChange: () => void }) {
  const toast = useToast();
  const channels = useApi(() => api<Channel[]>('/channels'));
  const pubs = useApi(() => api<Publication[]>('/publications'), [p.status]);
  const mine = (pubs.data ?? []).filter((x) => x.projectId === p.id).sort((a, b) => +new Date(b.scheduledFor) - +new Date(a.scheduledFor));
  const pending = mine.find((x) => x.status === 'SCHEDULED' || x.status === 'UPLOADING');
  const published = mine.find((x) => x.status === 'PUBLISHED');
  const [again, setAgain] = useState(false);
  const [picked, setPicked] = useState('');
  const [mode, setMode] = useState<'now' | 'later'>('now');
  const [when, setWhen] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('private');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const real = (channels.data ?? []).filter((c) => !isDemoChannel(c) && !c.needsReconnect);
  const channelId = picked || (real.length === 1 ? real[0].id : '');
  const chosen = channels.data?.find((c) => c.id === channelId);

  // While a video is going up, follow it, then show how it ended.
  const uploading = pending && (pending.status === 'UPLOADING' || +new Date(pending.scheduledFor) <= Date.now());
  useInterval(() => pubs.reload(true), 2500, Boolean(uploading));
  const wasUploading = useRef(false);
  useEffect(() => {
    if (wasUploading.current && !uploading && pubs.data) onChange();
    wasUploading.current = Boolean(uploading);
  }, [uploading, pubs.data, onChange]);

  const post = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!channelId) return setError('Pick a channel.');
    if (mode === 'later' && when && new Date(when).getTime() < Date.now()) return setError('Pick a time in the future, or leave it empty for the next free slot.');
    setBusy(true);
    try {
      await api(`/projects/${p.id}/publications`, {
        method: 'POST',
        body: {
          channelId,
          visibility,
          ...(again ? { again: true } : {}),
          ...(mode === 'now' ? { now: true } : when ? { scheduledFor: new Date(when).toISOString() } : {}),
        },
      });
      if (mode === 'later') toast('success', 'Upload scheduled.');
      setAgain(false);
      pubs.reload(true);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const [sending, setSending] = useState(false);
  const sendThumbnail = async (id: string) => {
    setSending(true);
    try {
      const { thumbnailError } = await api<Publication>(`/publications/${id}/thumbnail`, { method: 'POST' });
      if (!thumbnailError) toast('success', 'YouTube has the thumbnail. It can take a few minutes to show.');
      pubs.reload(true);
    } catch (err) {
      toast('error', errText(err), { error: err });
    } finally {
      setSending(false);
    }
  };

  const cancel = async (id: string) => {
    try {
      await api(`/publications/${id}`, { method: 'DELETE' });
      toast('success', 'Upload cancelled.');
      pubs.reload(true);
    } catch (err) {
      toast('error', errText(err), { error: err });
    }
  };

  const shown = pending ?? (again ? undefined : published);
  const failed = !shown && mine[0]?.status === 'FAILED' ? mine[0] : undefined;
  const history = mine.filter((x) => x !== shown && x !== failed);

  return (
    <aside className="panel" aria-labelledby="post-h">
      <h2 id="post-h">Post to YouTube</h2>
      {(pubs.loading && !pubs.data) || (channels.loading && !channels.data) ? (
        <Loading />
      ) : shown ? (
        <div className="stack">
          <div className={`note ${shown.status === 'PUBLISHED' ? 'note-ok' : ''}`} role="status">
            {uploading && <Spinner label="Uploading" />}
            <div>
              {shown.status === 'PUBLISHED' ? (
                <>
                  Posted to <strong>{shown.channel?.title}</strong> as {shown.visibility}.{' '}
                  {shown.url && (
                    <a href={shown.url} target="_blank" rel="noreferrer" className="link">
                      Open on YouTube
                    </a>
                  )}
                </>
              ) : uploading ? (
                <>
                  Uploading to <strong>{shown.channel?.title}</strong> as {shown.visibility}. Keep Vidzzora running until it is done.
                </>
              ) : (
                <>
                  Booked on <strong>{shown.channel?.title}</strong> for <strong>{formatDate(shown.scheduledFor)}</strong> as {shown.visibility}. Vidzzora has to be running then.
                </>
              )}
            </div>
          </div>
          {shown.status === 'SCHEDULED' && !uploading && (
            <button className="btn btn-danger" onClick={() => cancel(shown.id)}>
              Cancel upload
            </button>
          )}
          {shown.status === 'PUBLISHED' && shown.thumbnailError && (
            <div className="note note-error" role="alert">
              <div>
                {shown.thumbnailError === 'verify' ? (
                  <>
                    YouTube did not take your thumbnail, because this channel has no verified phone number yet. Verify it at{' '}
                    <a href="https://www.youtube.com/verify" target="_blank" rel="noreferrer" className="link">
                      youtube.com/verify
                    </a>
                    , then press Send thumbnail to YouTube.
                  </>
                ) : (
                  shown.thumbnailError
                )}
              </div>
            </div>
          )}
          {shown.status === 'PUBLISHED' && p.thumbnailPath && !(shown.channel && isDemoChannel(shown.channel)) && (
            <Button type="button" variant={shown.thumbnailError ? 'primary' : undefined} busy={sending} onClick={() => sendThumbnail(shown.id)}>
              Send thumbnail to YouTube
            </Button>
          )}
          {shown.status === 'PUBLISHED' && (
            <button className="btn btn-ghost" onClick={() => {
                setAgain(true);
                // Never carry "public" over from the last post.
                setVisibility('private');
              }}>
              Post it again
            </button>
          )}
        </div>
      ) : channels.data && channels.data.length === 0 ? (
        <div className="panel-empty">
          <p>Connect a YouTube channel to post this video.</p>
          <Link to="/channels" className="btn btn-primary">
            Connect YouTube
          </Link>
        </div>
      ) : (
        <form onSubmit={post} className="stack" noValidate>
          {(error || failed) && (
            <div className="note note-error" role="alert">
              <div>{error || `The last upload failed. ${failed?.error ?? ''}`}</div>
            </div>
          )}
          <Field label="Channel">
            <select className="select" value={channelId} onChange={(e) => setPicked(e.target.value)}>
              <option value="">Choose a channel</option>
              {channels.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {isDemoChannel(c) ? `${c.title.replace(/\s*\(demo\)\s*/i, '')} (test only)` : c.needsReconnect ? `${c.title} (sign-in expired)` : c.title}
                </option>
              ))}
            </select>
          </Field>
          {chosen && isDemoChannel(chosen) && (
            <div className="note">
              <div>This is a sample channel, so nothing sent to it appears on YouTube. Connect your own channel to post for real.</div>
            </div>
          )}
          <fieldset className="yt-choice">
            <legend>When</legend>
            <label>
              <input type="radio" name="when" checked={mode === 'now'} onChange={() => setMode('now')} />
              <span>Now</span>
            </label>
            <label>
              <input type="radio" name="when" checked={mode === 'later'} onChange={() => setMode('later')} />
              <span>Later</span>
            </label>
          </fieldset>
          {mode === 'later' && (
            <Field label="Date and time" hint="leave empty for the next free daily slot">
              <input className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            </Field>
          )}
          <VisibilityChoice value={visibility} onChange={setVisibility} />
          <Button type="submit" variant="primary" busy={busy} disabled={p.detailsState === 'writing'}>
            {mode === 'now' ? 'Post video' : 'Schedule video'}
          </Button>
          {again && (
            <button type="button" className="btn btn-ghost" onClick={() => setAgain(false)}>
              Back
            </button>
          )}
        </form>
      )}
      {history.length > 0 && (
        <div className="panel-history">
          <h3>History</h3>
          <ul className="rows">
            {history.map((x) => (
              <li key={x.id}>
                <span className="grow">
                  {formatDate(x.scheduledFor)} · {x.channel?.title} · {x.visibility}
                  {x.error ? ` · ${x.error}` : ''}
                </span>
                {x.url ? (
                  <a href={x.url} target="_blank" rel="noreferrer" className="link">
                    {x.status.toLowerCase()}
                  </a>
                ) : (
                  <span className="mono dim">{x.status.toLowerCase()}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </aside>
  );
}
