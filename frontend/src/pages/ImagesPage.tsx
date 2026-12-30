import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { setWelcomed } from '../api/welcome';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';
import type { ImageAccount } from '../api/types';
import { useApi } from '../hooks/useApi';
import { useToast } from '../context/ToastContext';
import { ErrorState, Loading } from '../components/States';
import { Button, ConfirmDialog, Field, PageHead } from '../components/Bits';
import { Icon } from '../components/Icon';
import '../styles/cloudflare.css';
import { friendlyText } from '../api/problems';

/** Plain words for a toast or a form: limits and server trouble never show as code. */
const errText = (e: unknown) => friendlyText(e);

const SIGN_UP = 'https://dash.cloudflare.com/sign-up/workers-and-pages';
const WORKERS_AI = 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai';

/**
 * Whose Cloudflare account makes the user's pictures. Creators connect their own free
 * account before their first video, so each has its whole daily allowance. Admins may use the app's own.
 */
export function ImagesPage() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  /** Where the user was going when they were sent here, to take them back once they are done. */
  const from = useLocation().state as { from?: string; welcome?: boolean } | null;
  const goOn = () => {
    if (user) setWelcomed(user.id);
    if (from?.from) navigate(from.from, { replace: true });
  };
  const account = useApi(() => api<ImageAccount>('/images/account'));
  const reload = account.reload;
  const a = account.data;
  const [accountId, setAccountId] = useState('');
  const [token, setToken] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [changing, setChanging] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // Cloudflare sends the browser back here with ?code=...&state=... or ?error=...
  const handled = useRef(false);
  useEffect(() => {
    const code = params.get('code');
    const state = params.get('state');
    const error = params.get('error');
    if (handled.current || (!error && !(code && state))) return;
    handled.current = true; // a code works once, and effects can run twice
    setParams({}, { replace: true });
    if (error) {
      toast('error', error === 'access_denied' ? 'Cloudflare login cancelled.' : `Cloudflare login did not finish (${error}).`);
      return;
    }
    setBusy('login');
    api('/images/account/login', { method: 'POST', body: { code, state } })
      .then(() => {
        toast('success', 'Cloudflare connected. Your next video uses your own allowance.');
        reload(true);
      })
      .catch((e) => toast('error', errText(e), { error: e }))
      .finally(() => setBusy(null));
  }, [params, setParams, toast, reload]);

  const login = async () => {
    setBusy('login');
    try {
      const { url } = await api<{ url: string }>('/images/account/login');
      window.location.assign(url);
    } catch (e) {
      toast('error', errText(e), { error: e });
      setBusy(null);
    }
  };

  const saveToken = async (e: FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!/^[0-9a-f]{32}$/.test(accountId.trim())) er.accountId = 'The account ID is 32 letters and digits. Copy it from the Workers AI page.';
    if (token.trim().length < 20) er.token = 'Paste the whole token.';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy('token');
    try {
      await api('/images/account/token', { method: 'PUT', body: { accountId: accountId.trim(), token: token.trim() } });
      toast('success', 'Cloudflare connected. Your next video uses your own allowance.');
      setAccountId('');
      setToken('');
      setChanging(false);
      reload(true);
      goOn();
    } catch (e) {
      toast('error', errText(e), { error: e });
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    setBusy('remove');
    try {
      await api('/images/account', { method: 'DELETE' });
      toast('success', 'Cloudflare disconnected.');
      setRemoving(false);
      reload(true);
    } catch (e) {
      toast('error', errText(e), { error: e });
    } finally {
      setBusy(null);
    }
  };

  if (account.loading && !a) return <Loading />;
  if (account.error) return <ErrorState error={account.error} onRetry={() => account.reload()} />;
  if (!a) return null;

  const showForms = !a.connected || a.needsReconnect || changing;
  return (
    <>
      <PageHead art="summer" title={from?.welcome ? 'Welcome to Vidzzora' : 'Images'} sub={from?.welcome ? 'One step before your first video. It takes a few minutes, once.' : "The account that makes your videos' pictures."} />

      <section className="voice-block">
        <div className="voice-block-head">
          <h2>Cloudflare account</h2>
          {a.connected && !a.needsReconnect && <span className="status status-PUBLISHED">Connected</span>}
          {a.needsReconnect && <span className="status status-FAILED">Log in again</span>}
        </div>

        {a.connected ? (
          <>
            <div className="voice-key">
              <span>{a.accountName}</span>
              {!changing && !a.needsReconnect && (
                <button className="btn btn-ghost btn-sm" onClick={() => setChanging(true)}>
                  Change account
                </button>
              )}
              <button className="btn btn-ghost btn-sm text-danger" onClick={() => setRemoving(true)}>
                Disconnect
              </button>
            </div>
            {a.needsReconnect && <p style={{ marginBottom: 16 }}>Cloudflare ended this login. Connect it again below.</p>}
          </>
        ) : (
          <p style={{ marginBottom: 16 }}>
            {a.required
              ? "Connect your own free account to make videos. It gives you about 95 pictures a day that nobody else can use up."
              : "As an admin you can use the app's own Cloudflare account, or connect yours here. Creators must connect their own."}
          </p>
        )}

        {showForms && (
          <>
            {a.loginAvailable && (
              <div className="voice-key-actions">
                <Button variant="primary" busy={busy === 'login'} onClick={login}>
                  Log in with Cloudflare
                </Button>
              </div>
            )}
            {a.loginAvailable && <p className="cf-or">Or connect with a token, in three steps:</p>}
            <form onSubmit={saveToken} noValidate>
              <ol className="cf-steps">
                <li>
                  <h3>Create a free Cloudflare account</h3>
                  <p>Skip this if you already have one.</p>
                  <a className="btn btn-sm" href={SIGN_UP} target="_blank" rel="noreferrer">
                    Open Cloudflare <Icon name="external" size={14} />
                  </a>
                </li>
                <li>
                  <h3>Get your token and account ID</h3>
                  <p>
                    On the Workers AI page, choose <strong>Use REST API</strong>. Then choose <strong>Create a Workers AI API Token</strong>,{' '}
                    <strong>Create API Token</strong> and <strong>Copy API Token</strong>. Your account ID is on the same page.
                  </p>
                  <a className="btn btn-sm" href={WORKERS_AI} target="_blank" rel="noreferrer">
                    Open Workers AI <Icon name="external" size={14} />
                  </a>
                </li>
                <li>
                  <h3>Paste them here</h3>
                  <div className="voice-key-form">
                    <Field label="API token" error={errors.token}>
                      <input className="input mono" type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} />
                    </Field>
                    <Field label="Account ID" hint="32 letters and digits" error={errors.accountId}>
                      <input className="input mono" autoComplete="off" spellCheck={false} value={accountId} onChange={(e) => setAccountId(e.target.value)} />
                    </Field>
                    <div className="voice-key-actions">
                      <Button type="submit" variant={a.loginAvailable ? undefined : 'primary'} busy={busy === 'token'}>
                        Connect Cloudflare
                      </Button>
                      {from?.welcome && !a.connected && (
                        <button type="button" className="btn btn-ghost" onClick={goOn}>
                          Do this later
                        </button>
                      )}
                      {changing && (
                        <button type="button" className="btn btn-ghost" onClick={() => setChanging(false)}>
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              </ol>
            </form>
          </>
        )}

        <p className="fineprint">
          {!a.connected && a.required ? 'That is enough' : "Cloudflare's free plan makes about 95 pictures a day, enough"} for one 10-minute video, and starts again at 00:00 UTC. On a paid Cloudflare plan,
          pictures past the free amount are billed to your account. Your login is stored encrypted and is only used to make your pictures.
        </p>
      </section>

      {removing && (
        <ConfirmDialog
          title="Disconnect Cloudflare?"
          text={
            a.required
              ? 'Your saved login is deleted here. You need to connect an account again before your next video. Pictures already made are kept.'
              : "Your saved login is deleted here, and your next pictures use the app's own account. Pictures already made are kept."
          }
          confirmLabel="Disconnect"
          busy={busy === 'remove'}
          onConfirm={disconnect}
          onClose={() => setRemoving(false)}
        />
      )}
    </>
  );
}
