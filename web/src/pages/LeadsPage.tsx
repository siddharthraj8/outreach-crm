import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, createLead, exportLeadsCsv, listLeads } from '../api/client';
import { CsvImportPanel } from '../components/CsvImportPanel';
import { LEAD_STAGES, STAGE_LABELS, type Lead, type LeadStage } from '../types/crm';

const PAGE_LIMIT = 25;

function formatLeadName(lead: Lead): string {
  const fullName = [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim();
  return fullName.length > 0 ? fullName : 'View Lead';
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
  const [showAddLead, setShowAddLead] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [newEmail, setNewEmail] = useState('');
  const [newFirstName, setNewFirstName] = useState('');
  const [newLastName, setNewLastName] = useState('');
  const [newCompany, setNewCompany] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [creatingLead, setCreatingLead] = useState(false);
  const [exporting, setExporting] = useState(false);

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
          if (err instanceof ApiError || err instanceof Error) {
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

  async function handleCreateLead(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreatingLead(true);
    setError(null);
    try {
      await createLead({
        email: newEmail,
        firstName: newFirstName.trim() || null,
        lastName: newLastName.trim() || null,
        company: newCompany.trim() || null,
        title: newTitle.trim() || null,
        source: 'manual',
      });
      setNewEmail('');
      setNewFirstName('');
      setNewLastName('');
      setNewCompany('');
      setNewTitle('');
      setShowAddLead(false);
      setCurrentCursor(null);
      setPreviousCursors([]);
      setReloadKey((prev) => prev + 1);
    } catch (err) {
      if (err instanceof ApiError || err instanceof Error) {
        setError(err.message);
      } else {
        setError('Failed to create lead');
      }
    } finally {
      setCreatingLead(false);
    }
  }

  async function handleExportCsv() {
    setExporting(true);
    setError(null);
    try {
      const csv = await exportLeadsCsv({
        q: debouncedQuery,
        stage: stageFilter || undefined,
      });
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'leads.csv';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
    } catch (err) {
      if (err instanceof ApiError || err instanceof Error) {
        setError(err.message);
      } else {
        setError('Failed to export leads');
      }
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1>Leads</h1>
          <p className="muted-text">Search, filter, import, and manage your outbound contacts.</p>
        </div>
        <div className="button-group">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowAddLead((prev) => !prev)}
          >
            {showAddLead ? 'Cancel' : 'Add Lead'}
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={exporting}
            onClick={() => void handleExportCsv()}
          >
            {exporting ? 'Exporting...' : 'Export CSV'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setShowImport((prev) => !prev)}
          >
            {showImport ? 'Hide CSV Import' : 'Import CSV'}
          </button>
        </div>
      </div>

      {showAddLead && (
        <section className="card stack-md" aria-label="Add Lead">
          <h2>Add Lead</h2>
          <form onSubmit={(event) => void handleCreateLead(event)} className="stack-md">
            <div className="two-col-grid">
              <label className="field">
                <span>Email</span>
                <input
                  type="email"
                  required
                  value={newEmail}
                  onChange={(event) => setNewEmail(event.target.value)}
                  placeholder="lead@company.com"
                />
              </label>
              <label className="field">
                <span>Company</span>
                <input
                  type="text"
                  value={newCompany}
                  onChange={(event) => setNewCompany(event.target.value)}
                />
              </label>
              <label className="field">
                <span>First Name</span>
                <input
                  type="text"
                  value={newFirstName}
                  onChange={(event) => setNewFirstName(event.target.value)}
                />
              </label>
              <label className="field">
                <span>Last Name</span>
                <input
                  type="text"
                  value={newLastName}
                  onChange={(event) => setNewLastName(event.target.value)}
                />
              </label>
              <label className="field">
                <span>Title</span>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(event) => setNewTitle(event.target.value)}
                />
              </label>
            </div>
            <div>
              <button type="submit" className="btn btn-primary" disabled={creatingLead}>
                {creatingLead ? 'Creating...' : 'Create Lead'}
              </button>
            </div>
          </form>
        </section>
      )}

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
                    <td>
                      <Link to={`/leads/${lead.id}`} className="lead-link">
                        {formatLeadName(lead)}
                      </Link>
                    </td>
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
