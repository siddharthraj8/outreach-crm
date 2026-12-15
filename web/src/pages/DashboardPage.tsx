import { useEffect, useState } from 'react';
import { ApiError, getAnalytics } from '../api/client';
import { LEAD_STAGES, STAGE_LABELS, type AnalyticsSummary } from '../types/crm';

function formatPercent(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

export function DashboardPage() {
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getAnalytics()
      .then((data) => {
        if (!cancelled) {
          setAnalytics(data);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          if (err instanceof ApiError || err instanceof Error) {
            setError(err.message);
          } else {
            setError('Failed to load analytics');
          }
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

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1>Analytics Dashboard</h1>
          <p className="muted-text">Pipeline funnel, outreach conversion rates, and template performance.</p>
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {loading || !analytics ? (
        <p className="muted-text">Loading analytics...</p>
      ) : (
        <div className="stack-lg">
          <div className="kpi-grid">
            <div className="card kpi-card">
              <span className="muted-text">Total Leads</span>
              <strong className="kpi-value">{analytics.totalLeads}</strong>
            </div>
            <div className="card kpi-card">
              <span className="muted-text">Leads Contacted</span>
              <strong className="kpi-value">{analytics.sentLeads}</strong>
            </div>
            <div className="card kpi-card">
              <span className="muted-text">Reply Rate</span>
              <strong className="kpi-value">{formatPercent(analytics.replyRate)}</strong>
              <span className="muted-text">{analytics.repliedLeads} replied</span>
            </div>
            <div className="card kpi-card">
              <span className="muted-text">Meeting Rate</span>
              <strong className="kpi-value">{formatPercent(analytics.meetingRate)}</strong>
              <span className="muted-text">{analytics.meetingBookedLeads} booked</span>
            </div>
          </div>

          <section className="card stack-md" aria-label="Pipeline Funnel">
            <h2>Pipeline Funnel</h2>
            <div className="funnel-list">
              {LEAD_STAGES.map((stage) => {
                const count = analytics.funnel[stage];
                const widthPct =
                  analytics.totalLeads > 0 ? Math.round((count / analytics.totalLeads) * 100) : 0;

                return (
                  <div key={stage} className="funnel-row">
                    <div className="funnel-label">
                      <span>{STAGE_LABELS[stage]}</span>
                      <strong>{count}</strong>
                    </div>
                    <div className="funnel-track">
                      <div
                        className={`funnel-fill funnel-fill-${stage}`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="card stack-md" aria-label="Performance by Template">
            <h2>By First-Touch Template</h2>
            {analytics.byTemplate.length === 0 ? (
              <p className="muted-text">No outbound messages logged yet.</p>
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Template</th>
                      <th>Sent Leads</th>
                      <th>Replied</th>
                      <th>Meetings</th>
                      <th>Reply Rate</th>
                      <th>Meeting Rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analytics.byTemplate.map((row) => (
                      <tr key={row.templateId ?? 'untemplated'}>
                        <td>{row.templateName ?? 'Custom (No Template)'}</td>
                        <td>{row.sentLeads}</td>
                        <td>{row.repliedLeads}</td>
                        <td>{row.meetingBookedLeads}</td>
                        <td>{formatPercent(row.replyRate)}</td>
                        <td>{formatPercent(row.meetingRate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
