import { useEffect, useState } from 'react';
import { ApiError, listLeads } from '../api/client';
import { CsvImportPanel } from '../components/CsvImportPanel';
import { LEAD_STAGES, STAGE_LABELS, type Lead, type LeadStage } from '../types/crm';

const PAGE_LIMIT = 25;

function formatLeadName(lead: Lead): string {
  const fullName = [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim();
  return fullName.length > 0 ? fullName : '—';
}

export function LeadsPage() {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<LeadStage | ''>('');
  const [currentCursor, setCurrentCursor] = useState<string | null>(null);
  const [previousCursors, setPreviousCursors] = useState<(string | null)[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput);
      setCurrentCursor(null);
      setPreviousCursors([]);
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [searchInput]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    listLeads({
      q: debouncedQuery,
      stage: stageFilter || undefined,
      cursor: currentCursor,
      limit: PAGE_LIMIT,
    })
      .then((response) => {
        if (!cancelled) {
          setLeads(response.leads);
          setNextCursor(response.nextCursor);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          if (err instanceof ApiError) {
            setError(err.message);
          } else if (err instanceof Error) {
            setError(err.message);
          } else {
            setError('Failed to load leads');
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
  }, [debouncedQuery, stageFilter, currentCursor, reloadKey]);

  function handleStageChange(nextStage: LeadStage | '') {
    setStageFilter(nextStage);
    setCurrentCursor(null);
    setPreviousCursors([]);
  }

  function handleNextPage() {
    if (!nextCursor) {
      return;
    }
    setPreviousCursors((prev) => [...prev, currentCursor]);
    setCurrentCursor(nextCursor);
  }

  function handlePrevPage() {
    if (previousCursors.length === 0) {
      return;
    }
    const prevCursor = previousCursors[previousCursors.length - 1] ?? null;
    setPreviousCursors((prev) => prev.slice(0, -1));
    setCurrentCursor(prevCursor);
  }

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1>Leads</h1>
          <p className="muted-text">Search, filter, import, and manage your outbound contacts.</p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setShowImport((prev) => !prev)}
        >
          {showImport ? 'Hide CSV Import' : 'Import CSV'}
        </button>
      </div>

      {showImport && (
        <CsvImportPanel
          onImported={() => {
            setCurrentCursor(null);
            setPreviousCursors([]);
            setReloadKey((prev) => prev + 1);
          }}
        />
      )}

      <section className="card stack-md">
        <div className="filters-bar">
          <input
            type="search"
            className="search-input"
            aria-label="Search leads"
            placeholder="Search by name, email, or company..."
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          <select
            aria-label="Filter by stage"
            value={stageFilter}
            onChange={(event) => handleStageChange(event.target.value as LeadStage | '')}
          >
            <option value="">All stages</option>
            {LEAD_STAGES.map((stage) => (
              <option key={stage} value={stage}>
                {STAGE_LABELS[stage]}
              </option>
            ))}
          </select>
        </div>

        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}

        {loading ? (
          <p className="muted-text">Loading leads...</p>
        ) : leads.length === 0 ? (
          <p className="muted-text">No leads match your current filters.</p>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Company</th>
                  <th>Title</th>
                  <th>Stage</th>
                  <th>Added</th>
                </tr>
              </thead>
              <tbody>
                {leads.map((lead) => (
                  <tr key={lead.id}>
                    <td>{formatLeadName(lead)}</td>
                    <td>{lead.email}</td>
                    <td>{lead.company ?? '—'}</td>
                    <td>{lead.title ?? '—'}</td>
                    <td>
                      <span className={`badge badge-stage-${lead.stage}`}>
                        {STAGE_LABELS[lead.stage]}
                      </span>
                    </td>
                    <td>{new Date(lead.createdAt).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="pagination-bar">
          <span className="muted-text">Page {previousCursors.length + 1}</span>
          <div className="pagination-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={previousCursors.length === 0 || loading}
              onClick={handlePrevPage}
            >
              Previous
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!nextCursor || loading}
              onClick={handleNextPage}
            >
              Next
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
