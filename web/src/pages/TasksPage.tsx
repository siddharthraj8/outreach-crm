import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, listOpenTasks, updateTaskStatus } from '../api/client';
import { STAGE_LABELS, type OpenTaskItem } from '../types/crm';

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError || err instanceof Error) {
    return err.message;
  }
  return fallback;
}

export function TasksPage() {
  const [tasks, setTasks] = useState<OpenTaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listOpenTasks();
      setTasks(res.tasks);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load tasks'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  async function handleStatus(taskId: string, status: 'done' | 'dismissed') {
    setBusyTaskId(taskId);
    setError(null);
    try {
      await updateTaskStatus(taskId, status);
      setTasks((prev) => prev.filter((item) => item.id !== taskId));
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to update task'));
    } finally {
      setBusyTaskId(null);
    }
  }

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1>Follow-up Tasks</h1>
          <p className="muted-text">
            Due follow-ups generated automatically for contacted leads awaiting replies.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={loading}
          onClick={() => void loadTasks()}
        >
          Refresh Tasks
        </button>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      <section className="card">
        {loading ? (
          <p className="muted-text">Checking due follow-ups...</p>
        ) : tasks.length === 0 ? (
          <p className="muted-text">No follow-up tasks due right now.</p>
        ) : (
          <ul className="task-list">
            {tasks.map((task) => {
              const name =
                [task.lead.firstName, task.lead.lastName].filter(Boolean).join(' ').trim() ||
                task.lead.email;

              return (
                <li key={task.id} className="task-row">
                  <div className="stack-xs">
                    <div className="title-with-badge">
                      <Link to={`/leads/${task.leadId}`} className="lead-link">
                        <strong>{name}</strong>
                      </Link>
                      <span className={`badge badge-stage-${task.lead.stage}`}>
                        {STAGE_LABELS[task.lead.stage]}
                      </span>
                    </div>
                    <div className="muted-text">
                      {task.lead.email}
                      {task.lead.company ? ` · ${task.lead.company}` : ''} · Due{' '}
                      {new Date(task.dueAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="button-group">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={busyTaskId === task.id}
                      onClick={() => void handleStatus(task.id, 'done')}
                    >
                      Mark Done
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      disabled={busyTaskId === task.id}
                      onClick={() => void handleStatus(task.id, 'dismissed')}
                    >
                      Dismiss
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
