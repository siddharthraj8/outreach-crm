import { useCallback, useEffect, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, changeLeadStage, listLeads } from '../api/client';
import { LEAD_STAGES, STAGE_LABELS, type Lead, type LeadStage } from '../types/crm';

function formatCardName(lead: Lead): string {
  const fullName = [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim();
  return fullName.length > 0 ? fullName : lead.email;
}

export function KanbanBoardPage() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draggedLeadId, setDraggedLeadId] = useState<string | null>(null);
  const [dropTargetStage, setDropTargetStage] = useState<LeadStage | null>(null);

  const loadBoard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const stagePages = await Promise.all(
        LEAD_STAGES.map((stage) => listLeads({ stage, limit: 100 })),
      );
      setLeads(stagePages.flatMap((page) => page.leads));
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Failed to load pipeline board');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBoard();
  }, [loadBoard]);

  function handleDragStart(event: DragEvent<HTMLElement>, leadId: string) {
    setDraggedLeadId(leadId);
    event.dataTransfer.setData('text/plain', leadId);
    event.dataTransfer.effectAllowed = 'move';
  }

  function handleDragEnd() {
    setDraggedLeadId(null);
    setDropTargetStage(null);
  }

  function handleDragOver(event: DragEvent<HTMLElement>, stage: LeadStage) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dropTargetStage !== stage) {
      setDropTargetStage(stage);
    }
  }

  async function handleDrop(event: DragEvent<HTMLElement>, targetStage: LeadStage) {
    event.preventDefault();
    setDropTargetStage(null);

    const leadId = draggedLeadId || event.dataTransfer.getData('text/plain');
    setDraggedLeadId(null);
    if (!leadId) {
      return;
    }

    const originalLead = leads.find((item) => item.id === leadId);
    if (!originalLead || originalLead.stage === targetStage) {
      return;
    }

    setError(null);
    setLeads((prev) =>
      prev.map((item) =>
        item.id === leadId
          ? { ...item, stage: targetStage, stageChangedAt: new Date().toISOString() }
          : item,
      ),
    );

    try {
      const result = await changeLeadStage(leadId, targetStage);
      setLeads((prev) => prev.map((item) => (item.id === leadId ? result.lead : item)));
    } catch (err) {
      setLeads((prev) => prev.map((item) => (item.id === leadId ? originalLead : item)));
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('Could not move lead to selected stage');
      }
    }
  }

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1>Pipeline Board</h1>
          <p className="muted-text">Drag leads across stages. Invalid transitions automatically roll back.</p>
        </div>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={loading}
          onClick={() => void loadBoard()}
        >
          Refresh
        </button>
      </div>

      {error && (
        <div className="alert alert-error alert-dismissible" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="btn-close"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
          >
            ×
          </button>
        </div>
      )}

      {loading ? (
        <p className="muted-text">Loading pipeline...</p>
      ) : (
        <div className="kanban-board">
          {LEAD_STAGES.map((stage) => {
            const stageLeads = leads.filter((lead) => lead.stage === stage);
            const isDropTarget = dropTargetStage === stage;

            return (
              <section
                key={stage}
                data-testid={`kanban-column-${stage}`}
                aria-label={STAGE_LABELS[stage]}
                className={isDropTarget ? 'kanban-column kanban-column-active' : 'kanban-column'}
                onDragOver={(event) => handleDragOver(event, stage)}
                onDragLeave={() => {
                  if (dropTargetStage === stage) {
                    setDropTargetStage(null);
                  }
                }}
                onDrop={(event) => void handleDrop(event, stage)}
              >
                <header className="kanban-column-header">
                  <h2>{STAGE_LABELS[stage]}</h2>
                  <span className="count-pill">{stageLeads.length}</span>
                </header>

                <div className="kanban-cards">
                  {stageLeads.length === 0 ? (
                    <div className="kanban-empty">Drop lead here</div>
                  ) : (
                    stageLeads.map((lead) => (
                      <article
                        key={lead.id}
                        draggable
                        data-testid={`lead-card-${lead.id}`}
                        className={
                          draggedLeadId === lead.id
                            ? 'kanban-card kanban-card-dragging'
                            : 'kanban-card'
                        }
                        onDragStart={(event) => handleDragStart(event, lead.id)}
                        onDragEnd={handleDragEnd}
                      >
                        <Link to={`/leads/${lead.id}`} className="kanban-card-title lead-link">
                          {formatCardName(lead)}
                        </Link>
                        <div className="kanban-card-email">{lead.email}</div>
                        {lead.company && <div className="kanban-card-meta">{lead.company}</div>}
                      </article>
                    ))
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
