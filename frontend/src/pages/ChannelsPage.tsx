import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, ApiError } from '../api/client';
import type { Channel } from '../api/types';
import { useApi } from '../hooks/useApi';
import { useToast } from '../context/ToastContext';
import { ErrorState, EmptyState, Loading } from '../components/States';
import { Button, ConfirmDialog, PageHead, formatDate, isDemoChannel } from '../components/Bits';
import { Icon } from '../components/Icon';

/** What went wrong at Google, by the code the backend sends back. */
const CONNECT_ERRORS: Record<string, string> = {
  access_denied: 'Google sign-in was cancelled, or this account is not on the test user list yet.',
  expired: 'That sign-in took too long. Press Connect YouTube again.',
  wrong_browser: 'Finish the sign-in in the same browser you started it in.',
  missing_permission: 'Vidzzora needs both YouTube permissions. Connect again and tick both boxes.',
  no_channel: 'That Google account has no YouTube channel. Create one on YouTube, then connect again.',
  bad_keys: 'YouTube connections are not set up on this site yet. Please ask the site admin.',
  api_off: 'YouTube connections are not set up on this site yet. Please ask the site admin.',
  google_failed: 'Google did not finish the sign-in. Try again in a minute.',
};

export function ChannelsPage() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const { data, error, loading, reload } = useApi(() => api<Channel[]>('/channels'));
  const [connecting, setConnecting] = useState(false);
  const [removing, setRemoving] = useState<Channel | null>(null);
  const [busy, setBusy] = useState(false);

  // Google sends the browser back here with ?connected=1 or ?error=...
  useEffect(() => {
    if (params.get('connected')) toast('success', 'YouTube channel connected.');
    const problem = params.get('error');
    if (problem) toast('error', CONNECT_ERRORS[problem] ?? 'The channel could not be connected. Try again.');
    if (params.get('connected') || params.get('error')) setParams({}, { replace: true });
  }, [params, setParams, toast]);

  const connect = async () => {
    setConnecting(true);
    try {
      const { url } = await api<{ url: string }>('/channels/youtube/connect');
      window.location.assign(url);
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : 'Could not start Google sign-in.');
      setConnecting(false);
    }
  };

  const setLimit = async (c: Channel, dailyUploadLimit: number) => {
    try {
      await api(`/channels/${c.id}`, { method: 'PATCH', body: { dailyUploadLimit } });
      reload(true);
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : 'Could not save.');
    }
  };

  const disconnect = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await api(`/channels/${removing.id}`, { method: 'DELETE' });
      toast('success', `${removing.title} disconnected.`);
      setRemoving(null);
      reload(true);
    } catch (e) {
      toast('error', e instanceof ApiError ? e.message : 'Could not disconnect.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHead
        art="spring"
        title="Channels"
        sub="Where your finished videos get posted."
        actions={
          data?.length ? (
            <Button variant="primary" busy={connecting} onClick={connect}>
              <Icon name="plus" size={16} /> Connect YouTube
            </Button>
          ) : undefined
        }
      />
      {error && <ErrorState error={error} onRetry={() => reload()} />}
      {loading && !data && <Loading />}
      {data && data.length === 0 && (
        <EmptyState
          title="No channels yet"
          text="Connect a YouTube channel and Vidzzora can post finished videos to it for you."
          action={
            <Button variant="primary" busy={connecting} onClick={connect}>
              Connect YouTube
            </Button>
          }
        />
      )}
      {data && data.length > 0 && (
        <ul className="chans">
          {data.map((c) => (
            <li key={c.id} className="chan spot lit">
              <span className="chan-mark" aria-hidden="true">
                <Icon name="channel" size={20} />
              </span>
              <div className="chan-main">
                <h2 className="t-title truncate">{c.title}</h2>
                <p className="mono dim truncate">{c.externalId}</p>
              </div>
              <div className="chan-fact">
                {isDemoChannel(c) ? (
                  <span className="status" title="A sample channel. Uploads to it are pretend and never reach YouTube.">
                    Test only
                  </span>
                ) : c.needsReconnect ? (
                  <>
                    <span className="status status-FAILED">Sign-in expired</span>
                    <button className="link" onClick={connect} disabled={connecting}>
                      Reconnect
                    </button>
                  </>
                ) : (
                  <span className="status status-PUBLISHED">Connected</span>
                )}
                <span>since {formatDate(c.connectedAt, false)}</span>
              </div>
              <label className="chan-limit">
                <span>Uploads a day, at most</span>
                <select className="select chip is-set" value={c.dailyUploadLimit} onChange={(e) => setLimit(c, Number(e.target.value))}>
                  {[1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn btn-ghost btn-sm text-danger" onClick={() => setRemoving(c)}>
                Disconnect
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="fineprint">
        You sign in with Google to give Vidzzora upload access to your own channel. Disconnecting also cancels that access at Google.
      </p>
      {removing && (
        <ConfirmDialog
          title={`Disconnect ${removing.title}?`}
          text="Scheduled uploads to this channel will be removed too."
          confirmLabel="Disconnect"
          busy={busy}
          onConfirm={disconnect}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
}
