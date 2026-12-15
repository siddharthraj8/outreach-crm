import { useState, type FormEvent } from 'react';
import { ApiError, importLeadsCsv } from '../api/client';
import type { ImportLeadsReport, ImportRowStatus } from '../types/crm';

interface CsvImportPanelProps {
  onImported: () => void;
}

const STATUS_LABELS: Record<ImportRowStatus, string> = {
  imported: 'Imported',
  invalid: 'Invalid',
  duplicate_in_file: 'Duplicate in file',
  duplicate_existing: 'Already exists',
  suppressed: 'Suppressed',
};

export function CsvImportPanel({ onImported }: CsvImportPanelProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ImportLeadsReport | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFile) {
      setError('Please select a CSV file to import.');
      return;
    }

    setUploading(true);
    setError(null);

    try {
      const result = await importLeadsCsv(selectedFile);
      setReport(result);
      if (result.summary.imported > 0) {
        onImported();
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('CSV import failed');
      }
      setReport(null);
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="card stack-md" aria-label="CSV Import">
      <div className="section-header">
        <div>
          <h2>Import Leads CSV</h2>
          <p className="muted-text">
            Upload a CSV file with an <code>email</code> column (optional: <code>first_name</code>,{' '}
            <code>last_name</code>, <code>company</code>, <code>title</code>,{' '}
            <code>linkedin_url</code>, <code>source</code>).
          </p>
        </div>
      </div>

      <form onSubmit={(event) => void handleSubmit(event)} className="import-form">
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label="CSV file"
          onChange={(event) => {
            const file = event.target.files?.[0] ?? null;
            setSelectedFile(file);
            setError(null);
          }}
        />
        <button type="submit" className="btn btn-primary" disabled={uploading || !selectedFile}>
          {uploading ? 'Importing...' : 'Import CSV'}
        </button>
      </form>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {report && (
        <div className="stack-md" data-testid="import-report">
          <div className="summary-grid">
            <div className="stat-pill">
              <span className="stat-label">Total rows</span>
              <strong className="stat-value">{report.summary.totalRows}</strong>
            </div>
            <div className="stat-pill stat-success">
              <span className="stat-label">Imported</span>
              <strong className="stat-value">{report.summary.imported}</strong>
            </div>
            <div className="stat-pill stat-warn">
              <span className="stat-label">Duplicate in file</span>
              <strong className="stat-value">{report.summary.duplicateInFile}</strong>
            </div>
            <div className="stat-pill stat-warn">
              <span className="stat-label">Already exists</span>
              <strong className="stat-value">{report.summary.duplicateExisting}</strong>
            </div>
            <div className="stat-pill stat-danger">
              <span className="stat-label">Suppressed</span>
              <strong className="stat-value">{report.summary.suppressed}</strong>
            </div>
            <div className="stat-pill stat-danger">
              <span className="stat-label">Invalid</span>
              <strong className="stat-value">{report.summary.invalid}</strong>
            </div>
          </div>

          {report.rows.length > 0 && (
            <div className="table-scroll report-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Row</th>
                    <th>Email</th>
                    <th>Status</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row) => (
                    <tr key={`${row.rowNumber}-${row.email ?? 'none'}`}>
                      <td>{row.rowNumber}</td>
                      <td>{row.email ?? '—'}</td>
                      <td>
                        <span className={`badge badge-import-${row.status}`}>
                          {STATUS_LABELS[row.status]}
                        </span>
                      </td>
                      <td>{row.reason ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
