import { useState } from 'react';
import { api } from '../../api/client';
import type { AppSettings } from '../../api/types';
import { friendlyText } from '../../api/problems';
import { useApi } from '../../hooks/useApi';
import { useToast } from '../../context/ToastContext';
import { ErrorState, Loading } from '../../components/States';
import { Button, Field, PageHead } from '../../components/Bits';
import { PasswordForm } from '../../components/PasswordForm';

/** Settings of the product itself. A change works at once, without touching code or restarting. */
export function SettingsPage() {
  const { data, error, reload, setData } = useApi(() => api<AppSettings>('/admin/settings'));
  if (error) return <ErrorState error={error} onRetry={() => reload()} />;
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="Settings" sub="These work for everyone as soon as you save them." />
      <ProductSettings settings={data} onSaved={setData} />
      <PasswordForm />
    </>
  );
}

function ProductSettings({ settings: s, onSaved }: { settings: AppSettings; onSaved: (s: AppSettings) => void }) {
  const toast = useToast();
  const [message, setMessage] = useState(s.announcement);
  const [busy, setBusy] = useState<string | null>(null);

  const save = async (key: string, body: Record<string, unknown>, ok: string) => {
    setBusy(key);
    try {
      onSaved(await api<AppSettings>('/admin/settings', { method: 'PATCH', body }));
      toast('success', ok);
    } catch (e) {
      toast('error', friendlyText(e), { error: e });
    } finally {
      setBusy(null);
    }
  };
  const say = (text: string) => save('message', { announcement: text }, text ? 'Announcement is showing.' : 'Announcement removed.');

  return (
    <>
      <section className="voice-block">
        <div className="voice-block-head">
          <h2>Sign-ups</h2>
        </div>
        <label className="toggle">
          <input
            type="checkbox"
            checked={s.signupsOpen}
            disabled={busy === 'signups'}
            onChange={(e) => save('signups', { signupsOpen: e.target.checked }, e.target.checked ? 'Sign-ups are open.' : 'Sign-ups are closed.')}
          />
          {s.signupsOpen ? 'New people can create an account' : 'Closed. People who have an account can still log in'}
        </label>
      </section>

      <section className="voice-block">
        <div className="voice-block-head">
          <h2>Announcement</h2>
          {s.announcement && <span className="status status-PUBLISHED">Showing</span>}
        </div>
        <form
          className="voice-key-form"
          onSubmit={(e) => {
            e.preventDefault();
            void say(message.trim());
          }}
        >
          <Field label="Message" hint="shown to every creator at the top of the app">
            <textarea className="textarea" rows={2} maxLength={300} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="New this week: the Storybook style." />
          </Field>
          <div className="voice-key-actions">
            <Button type="submit" variant="primary" busy={busy === 'message'} disabled={message.trim() === s.announcement}>
              Save
            </Button>
            {s.announcement && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setMessage('');
                  void say('');
                }}
              >
                Remove
              </button>
            )}
          </div>
        </form>
      </section>
    </>
  );
}
