import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  addSuppression,
  ApiError,
  listSuppressions,
  removeSuppression,
} from '../api/client';
import type { Suppression } from '../types/crm';

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError || err instanceof Error) {
    return err.message;
  }
  return fallback;
}

export function SuppressionsPage() {
  const [suppressions, setSuppressions] = useState<Suppression[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadSuppressions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listSuppressions();
      setSuppressions(res.suppressions);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load suppression list'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSuppressions();
  }, [loadSuppressions]);

  async function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await addSuppression({
        email,
        reason: reason.trim() || null,
      });
      setSuppressions((prev) => [res.suppression, ...prev]);
      setEmail('');
      setReason('');
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to add suppression'));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRemove(targetEmail: string) {
    setError(null);
    try {
      await removeSuppression(targetEmail);
      setSuppressions((prev) => prev.filter((item) => item.email !== targetEmail));
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to remove suppression'));
    }
  }

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1>Suppression List</h1>
          <p className="muted-text">
            Do-not-contact addresses blocked from import, outreach, and follow-up tasks.
          </p>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      <section className="card stack-md">
        <h2>Add Email to Suppression List</h2>
        <form onSubmit={(event) => void handleAdd(event)} className="filters-bar">
          <input
            type="email"
            required
            className="search-input"
            aria-label="Suppressed email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="optout@company.com"
          />
          <input
            type="text"
            className="search-input"
            aria-label="Suppression reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Reason (optional)"
          />
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Adding...' : 'Suppress Email'}
          </button>
        </form>
      </section>

      <section className="card">
        {loading ? (
          <p className="muted-text">Loading suppressions...</p>
        ) : suppressions.length === 0 ? (
          <p className="muted-text">No suppressed emails.</p>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Reason</th>
                  <th>Added</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {suppressions.map((item) => (
                  <tr key={item.email}>
                    <td>{item.email}</td>
                    <td>{item.reason ?? '—'}</td>
                    <td>{new Date(item.createdAt).toLocaleDateString()}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => void handleRemove(item.email)}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
