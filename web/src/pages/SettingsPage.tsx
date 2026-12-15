import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, getSettings, updateSettings } from '../api/client';

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError || err instanceof Error) {
    return err.message;
  }
  return fallback;
}

export function SettingsPage() {
  const [followupWaitDays, setFollowupWaitDays] = useState('3');
  const [maxFollowups, setMaxFollowups] = useState('3');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSettings()
      .then((settings) => {
        if (!cancelled) {
          setFollowupWaitDays(String(settings.followupWaitDays));
          setMaxFollowups(String(settings.maxFollowups));
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(getErrorMessage(err, 'Failed to load settings'));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setSavedMessage(null);

    try {
      const updated = await updateSettings({
        followupWaitDays: Number(followupWaitDays),
        maxFollowups: Number(maxFollowups),
      });
      setFollowupWaitDays(String(updated.followupWaitDays));
      setMaxFollowups(String(updated.maxFollowups));
      setSavedMessage('Follow-up settings saved.');
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to save settings'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1>Settings</h1>
          <p className="muted-text">Configure your follow-up reminder cadence and limits.</p>
        </div>
      </div>

      <section className="card settings-card stack-md">
        {loading ? (
          <p className="muted-text">Loading settings...</p>
        ) : (
          <form onSubmit={(event) => void handleSubmit(event)} className="stack-md">
            {error && (
              <div className="alert alert-error" role="alert">
                {error}
              </div>
            )}
            {savedMessage && (
              <div className="alert alert-success" role="status">
                {savedMessage}
              </div>
            )}

            <label className="field">
              <span>Follow-up Wait Days</span>
              <input
                type="number"
                min={1}
                step={1}
                required
                value={followupWaitDays}
                onChange={(event) => setFollowupWaitDays(event.target.value)}
              />
            </label>

            <label className="field">
              <span>Max Follow-ups per Lead</span>
              <input
                type="number"
                min={1}
                step={1}
                required
                value={maxFollowups}
                onChange={(event) => setMaxFollowups(event.target.value)}
              />
            </label>

            <div>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                {saving ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
