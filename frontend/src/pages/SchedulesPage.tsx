import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api/client';
import type { Channel, ImageAccount, Preset, Project, Schedule, Visibility } from '../api/types';
import { useApi } from '../hooks/useApi';
import { useToast } from '../context/ToastContext';
import { ErrorState, EmptyState, Loading } from '../components/States';
import { Button, ConfirmDialog, Dialog, Field, PageHead, formatDate } from '../components/Bits';
import { VisibilityChoice } from '../components/YouTubePost';
import { Icon } from '../components/Icon';
import { friendlyText } from '../api/problems';

const TIMEZONES = ['UTC', 'Asia/Karachi', 'Asia/Dubai', 'Asia/Kolkata', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney'];
/** Plain words for a toast or a form: limits and server trouble never show as code. */
const errText = (e: unknown) => friendlyText(e);
const two = (n: number) => String(n).padStart(2, '0');
/** A pasted topic often has its own "1. " in front. The list already numbers them. */
const bare = (topic: string) => topic.replace(/^\d{1,3}[.)]\s+/, '');

export function SchedulesPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const list = useApi(() => api<Schedule[]>('/schedules'));
  const [editing, setEditing] = useState<Schedule | 'new' | null>(null);
  const [removing, setRemoving] = useState<Schedule | null>(null);
  const [making, setMaking] = useState<Schedule | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const toggle = async (s: Schedule) => {
    setBusy(s.id);
    try {
      await api(`/schedules/${s.id}`, { method: 'PATCH', body: { isActive: !s.isActive } });
      list.reload(true);
    } catch (e) {
      toast('error', errText(e), { error: e });
    } finally {
      setBusy(null);
    }
  };

  const runNow = async (s: Schedule) => {
    setBusy(`run-${s.id}`);
    try {
      const p = await api<Project>(`/schedules/${s.id}/run-now`, { method: 'POST' });
      toast('success', 'Started. The video is made by itself.');
      navigate(`/projects/${p.id}`);
    } catch (e) {
      toast('error', errText(e), { error: e });
      setBusy(null);
    }
  };

  const runAll = async () => {
    if (!making) return;
    setBusy('all');
    try {
      const { started } = await api<{ started: number }>(`/schedules/${making.id}/run-all`, { method: 'POST' });
      toast('success', started === 1 ? 'Started 1 video.' : `Started ${started} videos. They are made one after another.`);
      setMaking(null);
      list.reload(true);
    } catch (e) {
      toast('error', errText(e), { error: e });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!removing) return;
    setBusy('del');
    try {
      await api(`/schedules/${removing.id}`, { method: 'DELETE' });
      toast('success', 'Schedule deleted.');
      setRemoving(null);
      list.reload(true);
    } catch (e) {
      toast('error', errText(e), { error: e });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <PageHead
        art="autumn"
        title="Schedules"
        sub="A daily series of one video type. Each video is made the day before it posts."
        actions={
          list.data?.length ? (
            <button className="btn btn-primary" onClick={() => setEditing('new')}>
              <Icon name="plus" size={16} /> New schedule
            </button>
          ) : undefined
        }
      />
      {list.error && <ErrorState error={list.error} onRetry={() => list.reload()} />}
      {list.loading && !list.data && <Loading />}
      {list.data && list.data.length === 0 && (
        <EmptyState
          title="No schedules"
          text="Pick a video type, list your topics and choose a posting time."
          action={
            <button className="btn btn-primary" onClick={() => setEditing('new')}>
              New schedule
            </button>
          }
        />
      )}
      <div className="series-list">
        {list.data?.map((s) => {
          const left = s.topics.length - s.nextTopic;
          return (
            <section key={s.id} className={`series ${s.isActive ? '' : 'is-off'}`} aria-label={s.name}>
              <div className="series-time">
                <span className="mono">{s.timeOfDay}</span>
                <span title={s.timezone}>{s.timezone.split('/').pop()!.replace(/_/g, ' ')} time</span>
                <span>every day</span>
              </div>
              <div className="series-main">
                <div className="series-head">
                  <h2>{s.name}</h2>
                  <label className="toggle">
                    <input type="checkbox" checked={s.isActive} disabled={busy === s.id} onChange={() => toggle(s)} />
                    {s.isActive ? 'Running' : 'Paused'}
                  </label>
                </div>
                <p className="series-meta">
                  {s.channel?.title} · {s.preset?.name}, {s.targetMinutes ?? s.preset?.defaultMinutes} min · {s.autoPost ? `posts by itself as ${s.visibility}` : 'asks you before posting'} · {s.lastRunAt ? `last ran ${formatDate(s.lastRunAt)}` : 'not run yet'} · {left} of {s.topics.length} topics left
                </p>
                <ol className="queue">
                  {s.topics.map((t, i) => (
                    <li key={i} className={`spot lit ${i < s.nextTopic ? 'is-made' : i === s.nextTopic ? 'is-next' : ''}`}>
                      <span className="mono">{two(i + 1)}</span>
                      <span className="queue-topic">{bare(t)}</span>
                      {i === s.nextTopic && <span className="queue-tag">Next</span>}
                      {i < s.nextTopic && (
                        <span className="queue-tag">
                          <Icon name="check" size={13} /> Started
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
                <div className="series-actions">
                  <Button size="sm" busy={busy === `run-${s.id}`} disabled={s.nextTopic >= s.topics.length} onClick={() => runNow(s)}>
                    <Icon name="sparkle" size={14} /> Make the next video now
                  </Button>
                  {left > 1 && (
                    <button className="btn btn-sm" onClick={() => setMaking(s)}>
                      Make all {left} now
                    </button>
                  )}
                  <button className="btn btn-sm btn-ghost" onClick={() => setEditing(s)}>
                    <Icon name="edit" size={14} /> Edit
                  </button>
                  <button className="btn btn-sm btn-ghost text-danger" onClick={() => setRemoving(s)}>
                    <Icon name="trash" size={14} /> Delete
                  </button>
                </div>
              </div>
            </section>
          );
        })}
      </div>
      {editing && (
        <ScheduleDialog
          schedule={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.reload(true);
          }}
        />
      )}
      {making && (
        <Dialog title={`Make ${making.topics.length - making.nextTopic} videos now?`} onClose={() => setMaking(null)}>
          <p>
            Vidzzora makes them one after another, as many today as your daily picture allowance covers, and carries on the next day by itself. Each video still gets its own posting day
            {making.autoPost ? ' and posts by itself.' : ' and waits for your approval.'}
          </p>
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={() => setMaking(null)}>
              Cancel
            </button>
            <Button variant="primary" busy={busy === 'all'} onClick={runAll}>
              Make them now
            </Button>
          </div>
        </Dialog>
      )}
      {removing && <ConfirmDialog title={`Delete ${removing.name}?`} text="Projects it already made stay." busy={busy === 'del'} onConfirm={remove} onClose={() => setRemoving(null)} />}
    </>
  );
}

function ScheduleDialog({ schedule, onClose, onSaved }: { schedule: Schedule | null; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const channels = useApi(() => api<Channel[]>('/channels'));
  const presets = useApi(() => api<Preset[]>('/presets'));
  const [f, setF] = useState({
    name: schedule?.name ?? '',
    channelId: schedule?.channelId ?? '',
    presetId: schedule?.presetId ?? '',
    timeOfDay: schedule?.timeOfDay ?? '18:00',
    timezone: schedule?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC',
    targetMinutes: String(schedule?.targetMinutes ?? ''),
    topics: schedule?.topics.join('\n') ?? '',
  });
  const [visibility, setVisibility] = useState<Visibility>(schedule?.visibility ?? 'private');
  const [autoPost, setAutoPost] = useState(schedule?.autoPost ?? true);
  const account = useApi(() => api<ImageAccount>('/images/account'));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const topics = f.topics
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean);
  const preset = presets.data?.find((p) => p.id === f.presetId);
  const a = account.data;
  const needsAccount = Boolean(preset && a?.required && (!a.connected || a.needsReconnect) && !a.drawnBrands.includes(preset.brandId));
  const zones = TIMEZONES.includes(f.timezone) ? TIMEZONES : [f.timezone, ...TIMEZONES];

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (f.name.trim().length < 2) er.name = 'Name the series.';
    if (!f.channelId) er.channelId = 'Pick a channel.';
    if (!f.presetId) er.presetId = 'Pick a video type.';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(f.timeOfDay)) er.timeOfDay = 'Use HH:mm.';
    const minutes = f.targetMinutes ? Number(f.targetMinutes) : null;
    if (minutes !== null && !(minutes >= 0.5 && minutes <= 30)) er.targetMinutes = 'Length must be between 0.5 and 30 minutes.';
    if (topics.length === 0) er.topics = 'Add at least one topic.';
    if (topics.some((t) => t.length < 5)) er.topics = 'Each topic needs at least 5 characters.';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    const body = { name: f.name.trim(), channelId: f.channelId, presetId: f.presetId, timeOfDay: f.timeOfDay, timezone: f.timezone, topics, targetMinutes: minutes, visibility, autoPost };
    try {
      if (schedule) await api(`/schedules/${schedule.id}`, { method: 'PATCH', body });
      else await api('/schedules', { method: 'POST', body });
      toast('success', schedule ? 'Schedule saved.' : 'Schedule created.');
      onSaved();
    } catch (err) {
      setErrors({ form: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  if (channels.data && channels.data.length === 0) {
    return (
      <Dialog title="Connect a channel first" onClose={onClose}>
        <p>A schedule posts to a YouTube channel, so connect one first.</p>
        <div className="dialog-actions">
          <button className="btn" onClick={onClose}>
            Close
          </button>
          <Link to="/channels" className="btn btn-primary">
            Go to Channels
          </Link>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={schedule ? 'Edit schedule' : 'New daily schedule'} onClose={onClose} onSubmit={save} wide>
      {errors.form && (
        <div className="note note-error" role="alert">
          <div>{errors.form}</div>
        </div>
      )}
      {channels.loading || presets.loading ? (
        <Loading />
      ) : (
        <div className="form-grid">
          <Field label="Series name" error={errors.name} className="full">
            <input className="input" value={f.name} onChange={set('name')} maxLength={80} autoFocus placeholder="Daily code tip" />
          </Field>
          <Field label="Channel" error={errors.channelId}>
            <select className="select" value={f.channelId} onChange={set('channelId')}>
              <option value="">Choose</option>
              {channels.data?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Video type" hint="the same for every video" error={errors.presetId}>
            <select className="select" value={f.presetId} onChange={set('presetId')}>
              <option value="">Choose</option>
              {presets.data?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Posts every day at" hint="made the day before" error={errors.timeOfDay}>
            <input className="input" type="time" value={f.timeOfDay} onChange={set('timeOfDay')} />
          </Field>
          <Field label="Time zone">
            <select className="select" value={f.timezone} onChange={set('timezone')}>
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Length in minutes" hint={preset ? `usually ${preset.defaultMinutes}` : undefined} error={errors.targetMinutes} className="full">
            <input
              className="input"
              type="number"
              min={0.5}
              max={30}
              step={0.25}
              value={f.targetMinutes}
              onChange={set('targetMinutes')}
              placeholder={preset ? String(preset.defaultMinutes) : 'The usual length of the video type'}
            />
          </Field>
          <Field label="Topics" hint={`one per line · ${topics.length} topic${topics.length === 1 ? '' : 's'}`} error={errors.topics} className="full">
            <textarea className="textarea" rows={6} value={f.topics} onChange={set('topics')} placeholder={'How a for loop really works\nWhat a hash map is'} />
          </Field>
          <fieldset className="yt-choice full">
            <legend>When a video is made</legend>
            <label>
              <input type="radio" name="autopost" checked={autoPost} onChange={() => setAutoPost(true)} />
              <span>Post it by itself</span>
            </label>
            <label>
              <input type="radio" name="autopost" checked={!autoPost} onChange={() => setAutoPost(false)} />
              <span>Ask me first</span>
            </label>
            <p className="tiny dim">{autoPost ? 'It goes to your channel at the posting time without a review.' : 'It is posted only after you watch and approve it.'}</p>
          </fieldset>
          <div className="full">
            <VisibilityChoice value={visibility} onChange={setVisibility} />
          </div>
          {needsAccount && (
            <div className="note note-warn full">
              <div>
                This video type needs your free Cloudflare account for its pictures. Its videos wait until you{' '}
                <Link to="/images" className="link">
                  connect it
                </Link>
                .
              </div>
            </div>
          )}
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <Button type="submit" variant="primary" busy={busy}>
          {schedule ? 'Save' : 'Create schedule'}
        </Button>
      </div>
    </Dialog>
  );
}
