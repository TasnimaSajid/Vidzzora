import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useSpotlight } from '../hooks/useSpotlight';
import { api, ApiError } from '../api/client';
import { FORMAT_LABELS } from '../api/types';
import { Logo } from '../components/Logo';
import { Icon } from '../components/Icon';
import { Button, Field } from '../components/Bits';

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** A sentence typed on the landing page rides along as ?topic= and is waiting in the new video form after sign-in. */
function useTopic() {
  const [params] = useSearchParams();
  const topic = (params.get('topic') ?? '').trim().slice(0, 300);
  // A format card on the landing page sends its format along the same way.
  const asked = params.get('format') ?? '';
  const format = Object.hasOwn(FORMAT_LABELS, asked) ? asked : '';
  const carried = new URLSearchParams();
  if (topic) carried.set('topic', topic);
  if (format) carried.set('format', format);
  const forNew = carried.toString();
  // The landing page's main button asks for the new video form after sign-in, with nothing typed yet.
  const start = params.get('start') === 'video';
  if (start) carried.set('start', 'video');
  const query = carried.toString() ? `?${carried}` : '';
  return { topic, query, next: forNew ? `/projects/new?${forNew}` : start ? '/projects/new' : null };
}

/** The form on one side; on the other, one quiet picture. */
export function AuthFrame({ children }: { children: ReactNode }) {
  const { theme, toggle } = useTheme();
  useSpotlight();
  return (
    <div className="auth">
      <div className="auth-side">
        <div className="auth-top">
          <Link to="/" className="top-logo" aria-label="Vidzzora home">
            <Logo size={20} />
          </Link>
          <button className="icon-btn" onClick={toggle} aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`}>
            <Icon name={theme === 'light' ? 'moon' : 'sun'} size={18} />
          </button>
        </div>
        <main className="auth-form">{children}</main>
      </div>
      <div className="auth-picture spot">
        <img src="/art/auth.jpg" alt="" />
        <i className="spot-light" aria-hidden="true" />
      </div>
    </div>
  );
}

function TopicNote({ topic }: { topic: string }) {
  if (!topic) return null;
  return (
    <p className="auth-topic">
      Your topic
      <strong>“{topic}”</strong>
    </p>
  );
}

/** After signing up, until the link in the email is opened. */
function CheckInbox({ email, onBack }: { email: string; onBack: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const resend = async () => {
    setBusy(true);
    try {
      await api('/auth/confirm-email/resend', { method: 'POST', body: { email } });
      setNote('A new link is on its way.');
    } catch (err) {
      setNote(err instanceof ApiError ? err.message : 'The email could not be sent.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthFrame>
      <h1>Confirm your email</h1>
      <p>We sent a link to {email}. Open it, then log in. Look in your spam folder if you do not see it.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void resend();
        }}
      >
        {note && (
          <div className="note" role="status">
            <div>{note}</div>
          </div>
        )}
        <Button type="submit" size="lg" className="btn-block" busy={busy}>
          Send the link again
        </Button>
      </form>
      <p className="auth-alt">
        <button type="button" className="link" onClick={onBack}>
          Back to log in
        </button>
      </p>
    </AuthFrame>
  );
}

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { topic, query, next } = useTopic();
  const [typed, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState('');

  if (user) return <Navigate to={next ?? '/dashboard'} replace />;
  if (unconfirmed) return <CheckInbox email={unconfirmed} onBack={() => setUnconfirmed('')} />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found: typeof errors = {};
    // A phone's keyboard often leaves a space after a filled-in address; that is not a wrong address.
    const email = typed.trim();
    if (!EMAIL.test(email)) found.email = 'Enter a valid email address.';
    if (!password) found.password = 'Enter your password.';
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await login(email, password);
      navigate(next ?? (location.state as { from?: string } | null)?.from ?? '/dashboard', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && (err.details as { code?: string } | undefined)?.code === 'EMAIL_NOT_CONFIRMED') setUnconfirmed(email);
      else setErrors({ form: err instanceof ApiError ? err.message : 'Could not log in.' });
    } finally {
      setBusy(false);
    }
  };

  const fill = (e: string, p: string) => {
    setEmail(e);
    setPassword(p);
  };

  return (
    <AuthFrame>
      <h1>Log in</h1>
      <p>Use the email and password of your account.</p>
      <TopicNote topic={topic} />
      <form onSubmit={submit} noValidate>
        {errors.form && (
          <div className="note note-error" role="alert">
            <div>{errors.form}</div>
          </div>
        )}
        <Field label="Email" error={errors.email}>
          <input className="input" type="email" autoComplete="email" placeholder="you@example.com" value={typed} onChange={(e) => { setEmail(e.target.value); if (errors.email) setErrors({ ...errors, email: undefined }); }} aria-invalid={Boolean(errors.email)} />
        </Field>
        <Field label="Password" error={errors.password}>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            placeholder="Your password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (errors.password) setErrors({ ...errors, password: undefined });
            }}
            aria-invalid={Boolean(errors.password)}
          />
        </Field>
        <Button type="submit" variant="primary" size="lg" className="btn-block" busy={busy}>
          Log in
        </Button>
      </form>
      <p className="auth-alt">
        New to Vidzzora?{' '}
        <Link to={`/register${query}`} className="link">
          Create an account
        </Link>
      </p>
      <p className="auth-alt">
        <Link to="/forgot-password" className="link">
          Forgot your password?
        </Link>
      </p>
      {/* Only while developing: these accounts and passwords are public. */}
      {import.meta.env.DEV && <div className="auth-starters">
        Try a sample account
        {/* No Admin sample here: admin access is for the admin account only (its login is in the README). */}
        <div>
          <button type="button" className="btn btn-sm" onClick={() => fill('sara@vidzzora.local', 'Creator@12345')}>
            Creator (Sara)
          </button>
          <button type="button" className="btn btn-sm" onClick={() => fill('omar@vidzzora.local', 'Creator@12345')}>
            Creator (Omar)
          </button>
        </div>
      </div>}
    </AuthFrame>
  );
}

export function RegisterPage() {
  const { user, register } = useAuth();
  const navigate = useNavigate();
  const { topic, query, next } = useTopic();
  const [open, setOpen] = useState(true);
  useEffect(() => {
    api<{ signupsOpen: boolean }>('/settings')
      .then((s) => setOpen(s.signupsOpen))
      .catch(() => undefined);
  }, []);
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [sentTo, setSentTo] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={next ?? '/dashboard'} replace />;
  if (sentTo) return <CheckInbox email={sentTo} onBack={() => navigate(`/login${query}`)} />;
  // Typing in a field clears that field's message, so an old complaint does not sit under a corrected answer.
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setForm({ ...form, [k]: e.target.value });
    if (errors[k]) {
      const rest = { ...errors };
      delete rest[k];
      setErrors(rest);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (form.name.trim().length < 2) found.name = 'Name needs at least 2 characters.';
    const email = form.email.trim();
    if (!EMAIL.test(email)) found.email = 'Enter a valid email address.';
    if (form.password.length < 8 || !/[A-Za-z]/.test(form.password) || !/\d/.test(form.password)) {
      found.password = 'Use at least 8 characters with a letter and a number.';
    }
    if (!form.confirm) found.confirm = 'Type the password again.';
    else if (form.confirm !== form.password) found.confirm = 'Passwords do not match.';
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      if (await register(form.name, email, form.password)) navigate(next ?? '/dashboard', { replace: true });
      else setSentTo(email);
    } catch (err) {
      const msg = err instanceof ApiError ? [err.message, ...err.fieldErrors].join(' ') : 'Could not create the account.';
      setErrors({ form: msg });
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <AuthFrame>
        <h1>Sign-ups are closed</h1>
        <p>Vidzzora is not taking new accounts right now. Please come back later.</p>
        <p className="auth-alt">
          Already have an account?{' '}
          <Link to={`/login${query}`} className="link">
            Log in
          </Link>
        </p>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame>
      <h1>Create your account</h1>
      <p>You need an account to make and publish videos.</p>
      <TopicNote topic={topic} />
      <form onSubmit={submit} noValidate>
        {errors.form && (
          <div className="note note-error" role="alert">
            <div>{errors.form}</div>
          </div>
        )}
        <Field label="Name" error={errors.name}>
          <input className="input" autoComplete="name" value={form.name} onChange={set('name')} aria-invalid={Boolean(errors.name)} />
        </Field>
        <Field label="Email" error={errors.email}>
          <input className="input" type="email" autoComplete="email" value={form.email} onChange={set('email')} aria-invalid={Boolean(errors.email)} />
        </Field>
        <Field label="Password" hint="8+ characters, a letter and a number" error={errors.password}>
          <input className="input" type="password" autoComplete="new-password" value={form.password} onChange={set('password')} aria-invalid={Boolean(errors.password)} />
        </Field>
        <Field label="Confirm password" error={errors.confirm}>
          <input className="input" type="password" autoComplete="new-password" value={form.confirm} onChange={set('confirm')} aria-invalid={Boolean(errors.confirm)} />
        </Field>
        <Button type="submit" variant="primary" size="lg" className="btn-block" busy={busy}>
          Create account
        </Button>
      </form>
      <p className="auth-alt">
        Already have an account?{' '}
        <Link to={`/login${query}`} className="link">
          Log in
        </Link>
      </p>
      <p className="auth-alt">
        By creating an account you accept the{' '}
        <Link to="/terms" className="link">
          terms
        </Link>{' '}
        and the{' '}
        <Link to="/privacy" className="link">
          privacy policy
        </Link>
        .
      </p>
    </AuthFrame>
  );
}
