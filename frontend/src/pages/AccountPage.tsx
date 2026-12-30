import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api } from '../api/client';
import { friendlyText } from '../api/problems';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { Button, Dialog, Field, PageHead } from '../components/Bits';
import '../styles/legal.css';
import { PasswordForm } from '../components/PasswordForm';

/** A creator's own account: the password, and the way out. */
export function AccountPage() {
  const { user } = useAuth();
  const [deleting, setDeleting] = useState(false);
  return (
    <>
      <PageHead title="Account" sub={user?.email} />
      <PasswordForm />
      <section className="voice-block leave">
        <div className="voice-block-head">
          <h2>Delete your account</h2>
        </div>
        <p>
          This removes your videos, scripts, recordings, schedules, saved keys and connected channels from Vidzzora. Videos already on YouTube stay on your
          channel. It cannot be undone.
        </p>
        <div className="voice-key-actions">
          <button type="button" className="btn btn-danger" onClick={() => setDeleting(true)}>
            Delete my account
          </button>
        </div>
        <p className="fineprint">
          What Vidzzora keeps and why is in the <Link to="/privacy" className="link">privacy policy</Link>.
        </p>
      </section>
      {deleting && <DeleteDialog onClose={() => setDeleting(false)} />}
    </>
  );
}

function DeleteDialog({ onClose }: { onClose: () => void }) {
  const { endSession } = useAuth();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const remove = async (e: FormEvent) => {
    e.preventDefault();
    if (!password) return setError('Enter your password.');
    setBusy(true);
    try {
      await api('/account/delete', { method: 'POST', body: { password } });
      toast('success', 'Your account was deleted.');
      endSession(); // the app then shows the login page
    } catch (err) {
      setError(friendlyText(err));
      setBusy(false);
    }
  };

  return (
    <Dialog title="Delete your account?" onClose={onClose} onSubmit={remove}>
      <p>Everything you made in Vidzzora is deleted for good. Download the videos you want to keep first.</p>
      <br />
      <Field label="Your password" error={error}>
        <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <Button type="submit" variant="danger-solid" busy={busy}>
          Delete my account
        </Button>
      </div>
    </Dialog>
  );
}
