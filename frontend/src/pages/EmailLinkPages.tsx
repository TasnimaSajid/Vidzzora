import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../api/client';
import { friendlyText } from '../api/problems';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Button, Field } from '../components/Bits';
import { AuthFrame, EMAIL } from './AuthPages';

const BackToLogin = () => (
  <p className="auth-alt">
    <Link to="/login" className="link">
      Back to log in
    </Link>
  </p>
);

const FormError = ({ text }: { text: string }) =>
  text ? (
    <div className="note note-error" role="alert">
      <div>{text}</div>
    </div>
  ) : null;

/** The token stands after "#" in the emailed link. It is taken out of the address bar, so it does not stay in the history. */
function useLinkToken() {
  const [token] = useState(() => window.location.hash.slice(1));
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
  }, []);
  return token;
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!EMAIL.test(email)) return setError('Enter a valid email address.');
    setError('');
    setBusy(true);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: { email } });
      setSent(true);
    } catch (err) {
      setError(friendlyText(err));
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <AuthFrame>
        <h1>Check your email</h1>
        <p>
          If {email} has a Vidzzora account, a link to set a new password is on its way. It works for one hour. Look in your spam folder if you do not see it.
        </p>
        <BackToLogin />
      </AuthFrame>
    );
  }
  return (
    <AuthFrame>
      <h1>Forgot your password?</h1>
      <p>Enter your email and we will send you a link to set a new one.</p>
      <form onSubmit={submit} noValidate>
        <Field label="Email" error={error}>
          <input className="input" type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={Boolean(error)} />
        </Field>
        <Button type="submit" variant="primary" size="lg" className="btn-block" busy={busy}>
          Send the link
        </Button>
      </form>
      <BackToLogin />
    </AuthFrame>
  );
}

export function ResetPasswordPage() {
  const token = useLinkToken();
  const { endSession } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [form, setForm] = useState({ password: '', again: '' });
  const [errors, setErrors] = useState<{ password?: string; again?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const found: typeof errors = {};
    if (form.password.length < 8 || !/[A-Za-z]/.test(form.password) || !/\d/.test(form.password)) found.password = 'Use at least 8 characters with a letter and a number.';
    if (form.again !== form.password) found.again = 'Passwords do not match.';
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await api('/auth/reset-password', { method: 'POST', body: { token, password: form.password } });
      endSession();
      toast('success', 'Password changed. Log in with the new one.');
      navigate('/login', { replace: true });
    } catch (err) {
      setErrors({ form: friendlyText(err) });
      setBusy(false);
    }
  };

  if (!token) return <BadLink />;
  return (
    <AuthFrame>
      <h1>Set a new password</h1>
      <p>You will be logged out everywhere else.</p>
      <form onSubmit={submit} noValidate>
        <FormError text={errors.form ?? ''} />
        <Field label="New password" hint="8+ characters, a letter and a number" error={errors.password}>
          <input className="input" type="password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} aria-invalid={Boolean(errors.password)} />
        </Field>
        <Field label="New password again" error={errors.again}>
          <input className="input" type="password" autoComplete="new-password" value={form.again} onChange={(e) => setForm({ ...form, again: e.target.value })} aria-invalid={Boolean(errors.again)} />
        </Field>
        <Button type="submit" variant="primary" size="lg" className="btn-block" busy={busy}>
          Save password
        </Button>
      </form>
      <p className="auth-alt">
        <Link to="/forgot-password" className="link">
          Send a new link
        </Link>
      </p>
    </AuthFrame>
  );
}

export function ConfirmEmailPage() {
  const token = useLinkToken();
  const [state, setState] = useState<'busy' | 'done' | 'bad'>('busy');
  useEffect(() => {
    api('/auth/confirm-email', { method: 'POST', body: { token } }).then(
      () => setState('done'),
      () => setState('bad'),
    );
  }, [token]);
  if (state === 'bad') return <BadLink confirm />;
  return (
    <AuthFrame>
      <h1>{state === 'done' ? 'Email confirmed' : 'Confirming your email…'}</h1>
      {state === 'done' && (
        <>
          <p>Your account is ready.</p>
          <form>
            <Link to="/login" className="btn btn-primary btn-lg btn-block">
              Log in
            </Link>
          </form>
        </>
      )}
    </AuthFrame>
  );
}

function BadLink({ confirm }: { confirm?: boolean }) {
  return (
    <AuthFrame>
      <h1>This link no longer works</h1>
      <p>{confirm ? 'It has expired or was cut off. Log in, and you can ask for a new one.' : 'It has expired, was already used or was cut off.'}</p>
      <p className="auth-alt">
        <Link to={confirm ? '/login' : '/forgot-password'} className="link">
          {confirm ? 'Log in' : 'Send a new link'}
        </Link>
      </p>
    </AuthFrame>
  );
}
