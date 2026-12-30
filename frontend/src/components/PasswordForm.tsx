import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api/client';
import { friendlyText } from '../api/problems';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Button, Field } from './Bits';

/** Changes the signed-in person's own password. */
export function PasswordForm() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!f.current) er.current = 'Enter your current password.';
    if (f.next.length < 8 || !/[A-Za-z]/.test(f.next) || !/\d/.test(f.next)) er.next = 'Use at least 8 characters with a letter and a number.';
    if (f.again !== f.next) er.again = 'Passwords do not match.';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    try {
      await api('/auth/password', { method: 'POST', body: { current: f.current, next: f.next } });
      toast('success', 'Password changed. Log in with the new one.');
      await logout().catch(() => undefined);
      navigate('/login');
    } catch (err) {
      setErrors({ current: friendlyText(err) });
      setBusy(false);
    }
  };

  return (
    <section className="voice-block">
      <div className="voice-block-head">
        <h2>Your password</h2>
      </div>
      <form className="voice-key-form" onSubmit={save} noValidate>
        <Field label="Current password" error={errors.current}>
          <input className="input" type="password" autoComplete="current-password" value={f.current} onChange={set('current')} />
        </Field>
        <Field label="New password" hint="8+ characters, a letter and a number" error={errors.next}>
          <input className="input" type="password" autoComplete="new-password" value={f.next} onChange={set('next')} />
        </Field>
        <Field label="New password again" error={errors.again}>
          <input className="input" type="password" autoComplete="new-password" value={f.again} onChange={set('again')} />
        </Field>
        <div className="voice-key-actions">
          <Button type="submit" variant="primary" busy={busy}>
            Change password
          </Button>
        </div>
      </form>
      <p className="fineprint">You are logged out everywhere after changing it.</p>
    </section>
  );
}
