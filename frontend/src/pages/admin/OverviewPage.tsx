import { useState } from 'react';
import { api } from '../../api/client';
import type { AdminOverview, AdminUser, SystemStatus } from '../../api/types';
import { friendlyText } from '../../api/problems';
import { useApi } from '../../hooks/useApi';
import { useToast } from '../../context/ToastContext';
import { ErrorState, Loading } from '../../components/States';
import { ConfirmDialog, Count, PageHead, formatDate } from '../../components/Bits';

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The first thing the owner sees: how many people use Vidzzora, what they make and whether everything works. */
export function OverviewPage() {
  const { data: o, error, reload } = useApi(() => api<AdminOverview>('/admin/overview'));
  const status = useApi(() => api<SystemStatus>('/system/status'));
  if (error) return <ErrorState error={error} onRetry={() => reload()} />;
  if (!o) return <Loading />;
  const st = status.data;
  const parts = st
    ? [
        { name: 'Video engine', ...st.engine },
        { name: 'Script writer', ...st.script },
        { name: 'YouTube upload', ...st.youtube },
      ]
    : [];
  const most = Math.max(1, ...o.signupsByDay.map((d) => d.count));
  const signups = o.signupsByDay.reduce((n, d) => n + d.count, 0);
  const holds = o.mine.videos + o.mine.channels + o.mine.schedules > 0;

  return (
    <>
      <PageHead title="Overview" sub="How Vidzzora is doing, across every account." />
      {holds && <HandOver mine={o.mine} onDone={() => reload(true)} />}

      <dl className="stats">
        <Stat label="Creators" value={o.creators} />
        <Stat label="Made a video this month" value={o.activeThisMonth} note={o.activeThisMonth === 1 ? 'creator' : 'creators'} />
        <Stat label="Finished videos" value={o.videosMade} note={`${o.videosMadeThisMonth} this month · ${o.videosPosted} posted`} />
        <Stat label="Stopped videos" value={o.failed} />
      </dl>

      <div className="owner-cols">
        <section className="owner-card" aria-labelledby="ov-signups">
          <h2 id="ov-signups">New creators</h2>
          <p className="cell-sub">{count(signups, 'sign-up')} in the last 14 days</p>
          <div className="signups" role="img" aria-label={`${count(signups, 'sign-up')} in the last 14 days`}>
            {o.signupsByDay.map((d) => (
              <div key={d.day} title={`${formatDate(`${d.day}T12:00:00`, false)}: ${d.count}`}>
                <i style={{ height: d.count ? `${(d.count / most) * 100}%` : 2 }} className={d.count ? 'is-on' : ''} />
              </div>
            ))}
          </div>
          <div className="signups-ends cell-sub">
            <span>{formatDate(`${o.signupsByDay[0].day}T12:00:00`, false)}</span>
            <span>Today</span>
          </div>
        </section>

        <section className="owner-card" aria-labelledby="ov-services">
          <h2 id="ov-services">Services</h2>
          {status.error && <ErrorState error={status.error} onRetry={() => status.reload()} />}
          {!st && !status.error && <Loading text="Checking…" />}
          <ul className="services">
            {parts.map((x) => (
              <li key={x.name}>
                <span className={`status ${x.ok ? 'status-PUBLISHED' : 'status-FAILED'}`}>
                  {x.ok ? x.name : `${x.name}: not working`}
                </span>
                <span className="cell-sub">{x.detail}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="owner-card" aria-labelledby="ov-failed">
        <h2 id="ov-failed">Latest problems</h2>
        {o.recentFailures.length === 0 ? (
          <p className="cell-sub">No video has failed.</p>
        ) : (
          <ul className="failures">
            {o.recentFailures.map((f, i) => (
              <li key={i}>
                <span>{f.reason}</span>
                <span className="cell-sub">
                  {f.ownerEmail} · {f.style} · {formatDate(f.at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function Stat({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd>
        <Count value={value} />
        {note && <span className="cell-sub">{note}</span>}
      </dd>
    </div>
  );
}

/** Shown while the admin account still has videos or channels of its own, from before it was the owner's account. */
function HandOver({ mine, onDone }: { mine: AdminOverview['mine']; onDone: () => void }) {
  const toast = useToast();
  const users = useApi(() => api<AdminUser[]>('/admin/users', { query: { role: 'CREATOR' } }));
  const [to, setTo] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const creators = users.data?.filter((u) => u.isActive) ?? [];
  const picked = creators.find((u) => u.id === to);
  const what = [
    mine.videos && count(mine.videos, 'video'),
    mine.channels && count(mine.channels, 'channel'),
    mine.schedules && count(mine.schedules, 'schedule'),
  ]
    .filter(Boolean)
    .join(', ');

  const move = async () => {
    setBusy(true);
    try {
      await api('/admin/hand-over', { method: 'POST', body: { toUserId: to } });
      toast('success', `Moved to ${picked?.name}.`);
      onDone();
    } catch (e) {
      toast('error', friendlyText(e), { error: e });
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };

  return (
    <section className="owner-card handover" aria-labelledby="ov-hand">
      <h2 id="ov-hand">Your admin account still has {what}</h2>
      <p>
        The admin account runs Vidzzora and no longer makes videos. Move this work to a creator account to keep using it there. If you don't have one, log
        out and create it first, then come back here.
      </p>
      <div className="row">
        <select className="select" aria-label="Creator account to move it to" value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Choose a creator account</option>
          {creators.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name} ({u.email})
            </option>
          ))}
        </select>
        <button className="btn btn-primary" disabled={!to} onClick={() => setAsking(true)}>
          Move
        </button>
      </div>
      {asking && picked && (
        <ConfirmDialog
          title={`Move everything to ${picked.name}?`}
          text={`${what} will belong to ${picked.email}. Only that account can open them afterwards.`}
          confirmLabel="Move"
          busy={busy}
          onConfirm={move}
          onClose={() => setAsking(false)}
        />
      )}
    </section>
  );
}
