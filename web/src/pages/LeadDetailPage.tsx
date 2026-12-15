import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ApiError,
  changeLeadStage,
  getLead,
  listLeadEvents,
  listTemplates,
  logLeadEvent,
  previewTemplate,
  updateLead,
} from '../api/client';
import { buildMailtoHref, copyToClipboard } from '../lib/mailto';
import {
  ALLOWED_STAGE_TRANSITIONS,
  STAGE_LABELS,
  type Lead,
  type LeadEvent,
  type LeadEventKind,
  type LeadStage,
  type Template,
} from '../types/crm';

const EVENT_LABELS: Record<LeadEventKind, string> = {
  stage_change: 'Stage Change',
  message_sent: 'Message Sent',
  reply_received: 'Reply Received',
  note: 'Note',
};

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError || err instanceof Error) {
    return err.message;
  }
  return fallback;
}

export function LeadDetailPage() {
  const { id } = useParams<{ id: string }>();

  const [lead, setLead] = useState<Lead | null>(null);
  const [events, setEvents] = useState<LeadEvent[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [company, setCompany] = useState('');
  const [title, setTitle] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [source, setSource] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [renderedSubject, setRenderedSubject] = useState<string | null>(null);
  const [messageBody, setMessageBody] = useState('');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [sendingMessage, setSendingMessage] = useState(false);

  const [replyBody, setReplyBody] = useState('');
  const [loggingReply, setLoggingReply] = useState(false);

  const [noteBody, setNoteBody] = useState('');
  const [addingNote, setAddingNote] = useState(false);

  const loadData = useCallback(async () => {
    if (!id) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [leadRes, eventsRes, templatesRes] = await Promise.all([
        getLead(id),
        listLeadEvents(id),
        listTemplates(),
      ]);
      setLead(leadRes.lead);
      setEvents(eventsRes.events);
      setTemplates(templatesRes.templates);

      setFirstName(leadRes.lead.firstName ?? '');
      setLastName(leadRes.lead.lastName ?? '');
      setCompany(leadRes.lead.company ?? '');
      setTitle(leadRes.lead.title ?? '');
      setLinkedinUrl(leadRes.lead.linkedinUrl ?? '');
      setSource(leadRes.lead.source ?? '');
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to load lead details'));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!id || !selectedTemplateId) {
      setPreviewError(null);
      return;
    }
    let cancelled = false;
    setPreviewError(null);
    previewTemplate(selectedTemplateId, id)
      .then((rendered) => {
        if (!cancelled) {
          setRenderedSubject(rendered.subject);
          setMessageBody(rendered.body);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setRenderedSubject(null);
          setPreviewError(getErrorMessage(err, 'Could not render template'));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [id, selectedTemplateId, lead?.firstName, lead?.lastName, lead?.company, lead?.title]);

  async function handleSaveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lead) {
      return;
    }
    setSavingProfile(true);
    setError(null);
    setActionMessage(null);
    try {
      const res = await updateLead(lead.id, {
        firstName: firstName.trim() || null,
        lastName: lastName.trim() || null,
        company: company.trim() || null,
        title: title.trim() || null,
        linkedinUrl: linkedinUrl.trim() || null,
        source: source.trim() || null,
      });
      setLead(res.lead);
      setActionMessage('Lead details updated.');
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to update lead'));
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleStageMove(targetStage: LeadStage) {
    if (!lead) {
      return;
    }
    setError(null);
    setActionMessage(null);
    try {
      const res = await changeLeadStage(lead.id, targetStage);
      setLead(res.lead);
      const updatedEvents = await listLeadEvents(lead.id);
      setEvents(updatedEvents.events);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to change lead stage'));
    }
  }

  async function handleMarkSent() {
    if (!lead) {
      return;
    }
    setSendingMessage(true);
    setError(null);
    setActionMessage(null);
    try {
      if (lead.stage === 'new') {
        await changeLeadStage(lead.id, 'contacted');
      }
      const res = await logLeadEvent(lead.id, {
        kind: 'message_sent',
        templateId: selectedTemplateId || null,
        body: messageBody.trim() || null,
      });
      setLead(res.lead);
      const updatedEvents = await listLeadEvents(lead.id);
      setEvents(updatedEvents.events);
      setActionMessage('Outreach marked as sent.');
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to mark message sent'));
    } finally {
      setSendingMessage(false);
    }
  }

  async function handleLogReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lead) {
      return;
    }
    setLoggingReply(true);
    setError(null);
    setActionMessage(null);
    try {
      const res = await logLeadEvent(lead.id, {
        kind: 'reply_received',
        body: replyBody.trim() || null,
      });
      setLead(res.lead);
      setReplyBody('');
      const updatedEvents = await listLeadEvents(lead.id);
      setEvents(updatedEvents.events);
      setActionMessage('Reply logged.');
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to log reply'));
    } finally {
      setLoggingReply(false);
    }
  }

  async function handleAddNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lead) {
      return;
    }
    setAddingNote(true);
    setError(null);
    setActionMessage(null);
    try {
      await logLeadEvent(lead.id, {
        kind: 'note',
        body: noteBody,
      });
      setNoteBody('');
      const updatedEvents = await listLeadEvents(lead.id);
      setEvents(updatedEvents.events);
    } catch (err) {
      setError(getErrorMessage(err, 'Failed to add note'));
    } finally {
      setAddingNote(false);
    }
  }

  async function handleCopy(text: string, label: string) {
    const ok = await copyToClipboard(text);
    setCopiedLabel(ok ? label : 'Copy unavailable');
    window.setTimeout(() => setCopiedLabel(null), 2000);
  }

  if (loading) {
    return <p className="muted-text">Loading lead...</p>;
  }

  if (!lead) {
    return (
      <div className="stack-md">
        {error && (
          <div className="alert alert-error" role="alert">
            {error}
          </div>
        )}
        <Link to="/leads" className="btn btn-secondary">
          Back to Leads
        </Link>
      </div>
    );
  }

  const displayName =
    [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim() || lead.email;
  const nextStages = ALLOWED_STAGE_TRANSITIONS[lead.stage];
  const mailtoHref = buildMailtoHref(lead.email, renderedSubject, messageBody);

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div className="stack-xs">
          <Link to="/leads" className="back-link">
            ← All Leads
          </Link>
          <div className="title-with-badge">
            <h1>{displayName}</h1>
            <span className={`badge badge-stage-${lead.stage}`}>
              {STAGE_LABELS[lead.stage]}
            </span>
          </div>
          <p className="muted-text">
            {lead.email}
            {lead.company ? ` · ${lead.company}` : ''}
          </p>
        </div>

        <div className="button-group">
          {nextStages.map((stage) => (
            <button
              key={stage}
              type="button"
              className={
                stage === 'not_interested' ? 'btn btn-danger btn-sm' : 'btn btn-secondary btn-sm'
              }
              onClick={() => void handleStageMove(stage)}
            >
              Move to {STAGE_LABELS[stage]}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}

      {actionMessage && (
        <div className="alert alert-success" role="status">
          {actionMessage}
        </div>
      )}

      <div className="detail-grid">
        <div className="stack-lg">
          <section className="card stack-md">
            <h2>Send Outreach</h2>
            <label className="field">
              <span>Template (optional)</span>
              <select
                aria-label="Outreach template"
                value={selectedTemplateId}
                onChange={(event) => {
                  setSelectedTemplateId(event.target.value);
                  if (!event.target.value) {
                    setRenderedSubject(null);
                  }
                }}
              >
                <option value="">Custom message</option>
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name}
                  </option>
                ))}
              </select>
            </label>

            {previewError && (
              <div className="alert alert-error" role="alert">
                {previewError}
              </div>
            )}

            {renderedSubject !== null && (
              <div className="field">
                <span>Rendered Subject</span>
                <div className="preview-box">{renderedSubject}</div>
              </div>
            )}

            <label className="field">
              <span>Message Body</span>
              <textarea
                rows={5}
                value={messageBody}
                onChange={(event) => setMessageBody(event.target.value)}
                placeholder="Write or render your outreach message..."
              />
            </label>

            <div className="button-group">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!messageBody}
                onClick={() =>
                  void handleCopy(
                    renderedSubject ? `${renderedSubject}\n\n${messageBody}` : messageBody,
                    'Copied message!',
                  )
                }
              >
                Copy Message
              </button>
              <a
                href={mailtoHref}
                className="btn btn-secondary btn-sm"
                aria-label="Open in email client"
              >
                Open Mailto
              </a>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={sendingMessage || lead.stage === 'not_interested'}
                onClick={() => void handleMarkSent()}
              >
                {sendingMessage ? 'Saving...' : 'Mark Sent'}
              </button>
              {copiedLabel && <span className="muted-text">{copiedLabel}</span>}
            </div>
          </section>

          <section className="card stack-md">
            <h2>Log Reply</h2>
            <form onSubmit={(event) => void handleLogReply(event)} className="stack-md">
              <label className="field">
                <span>Reply Summary / Text</span>
                <textarea
                  rows={3}
                  value={replyBody}
                  onChange={(event) => setReplyBody(event.target.value)}
                  placeholder="Optional summary of prospect's reply..."
                />
              </label>
              <div>
                <button type="submit" className="btn btn-primary btn-sm" disabled={loggingReply}>
                  {loggingReply ? 'Logging...' : 'Log Reply'}
                </button>
              </div>
            </form>
          </section>

          <section className="card stack-md">
            <h2>Lead Profile</h2>
            <form onSubmit={(event) => void handleSaveProfile(event)} className="stack-md">
              <div className="two-col-grid">
                <label className="field">
                  <span>First Name</span>
                  <input
                    type="text"
                    value={firstName}
                    onChange={(event) => setFirstName(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Last Name</span>
                  <input
                    type="text"
                    value={lastName}
                    onChange={(event) => setLastName(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Company</span>
                  <input
                    type="text"
                    value={company}
                    onChange={(event) => setCompany(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Title</span>
                  <input
                    type="text"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>LinkedIn URL</span>
                  <input
                    type="text"
                    value={linkedinUrl}
                    onChange={(event) => setLinkedinUrl(event.target.value)}
                  />
                </label>
                <label className="field">
                  <span>Source</span>
                  <input
                    type="text"
                    value={source}
                    onChange={(event) => setSource(event.target.value)}
                  />
                </label>
              </div>
              <div>
                <button type="submit" className="btn btn-secondary btn-sm" disabled={savingProfile}>
                  {savingProfile ? 'Saving...' : 'Save Profile'}
                </button>
              </div>
            </form>
          </section>
        </div>

        <div className="stack-lg">
          <section className="card stack-md">
            <h2>Add Note</h2>
            <form onSubmit={(event) => void handleAddNote(event)} className="stack-md">
              <textarea
                rows={3}
                required
                aria-label="Note body"
                value={noteBody}
                onChange={(event) => setNoteBody(event.target.value)}
                placeholder="Add context from research or calls..."
              />
              <div>
                <button type="submit" className="btn btn-secondary btn-sm" disabled={addingNote}>
                  {addingNote ? 'Adding...' : 'Add Note'}
                </button>
              </div>
            </form>
          </section>

          <section className="card stack-md" aria-label="Event Timeline">
            <h2>Timeline</h2>
            {events.length === 0 ? (
              <p className="muted-text">No events recorded yet.</p>
            ) : (
              <ul className="timeline-list">
                {events.map((item) => (
                  <li key={item.id} className="timeline-item">
                    <div className="timeline-meta">
                      <span className="badge">{EVENT_LABELS[item.kind]}</span>
                      <span className="muted-text">
                        {new Date(item.createdAt).toLocaleString()}
                      </span>
                    </div>
                    {item.kind === 'stage_change' && item.toStage && (
                      <div className="timeline-body">
                        {item.fromStage
                          ? `${STAGE_LABELS[item.fromStage]} → ${STAGE_LABELS[item.toStage]}`
                          : `Created in ${STAGE_LABELS[item.toStage]}`}
                      </div>
                    )}
                    {item.body && <div className="timeline-body">{item.body}</div>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
