import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ApiError,
  createTemplate,
  deleteTemplate,
  listLeads,
  listTemplates,
  previewTemplate,
  updateTemplate,
} from '../api/client';
import { buildMailtoHref, copyToClipboard } from '../lib/mailto';
import type { Lead, RenderedTemplatePreview, Template } from '../types/crm';

const TEMPLATE_VARS = ['first_name', 'last_name', 'company', 'title'] as const;

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError || err instanceof Error) {
    return err.message;
  }
  return fallback;
}

export function TemplatesPage() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const [previewLeadId, setPreviewLeadId] = useState('');
  const [previewResult, setPreviewResult] = useState<RenderedTemplatePreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);

  const selectTemplate = useCallback((template: Template | null) => {
    if (!template) {
      setSelectedTemplateId(null);
      setName('');
      setSubject('');
      setBody('');
      setPreviewResult(null);
      setPreviewError(null);
      return;
    }
    setSelectedTemplateId(template.id);
    setName(template.name);
    setSubject(template.subject ?? '');
    setBody(template.body);
    setFormError(null);
    setFormSuccess(null);
  }, []);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    try {
      const [tplRes, leadsRes] = await Promise.all([
        listTemplates(),
        listLeads({ limit: 100 }),
      ]);
      setTemplates(tplRes.templates);
      setLeads(leadsRes.leads);
      const firstTemplate = tplRes.templates[0] ?? null;
      if (firstTemplate) {
        selectTemplate(firstTemplate);
      }
      const firstLead = leadsRes.leads[0];
      if (firstLead) {
        setPreviewLeadId(firstLead.id);
      }
    } catch (err) {
      setFormError(getErrorMessage(err, 'Failed to load templates'));
    } finally {
      setLoading(false);
    }
  }, [selectTemplate]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const runServerPreview = useCallback(async (templateId: string, leadId: string) => {
    if (!templateId || !leadId) {
      setPreviewResult(null);
      setPreviewError(null);
      return;
    }
    setPreviewError(null);
    try {
      const result = await previewTemplate(templateId, leadId);
      setPreviewResult(result);
    } catch (err) {
      setPreviewResult(null);
      setPreviewError(getErrorMessage(err, 'Preview failed'));
    }
  }, []);

  useEffect(() => {
    if (selectedTemplateId && previewLeadId) {
      void runServerPreview(selectedTemplateId, previewLeadId);
    } else {
      setPreviewResult(null);
      setPreviewError(null);
    }
  }, [selectedTemplateId, previewLeadId, runServerPreview]);

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setFormError(null);
    setFormSuccess(null);

    try {
      if (selectedTemplateId) {
        const res = await updateTemplate(selectedTemplateId, {
          name,
          subject: subject.trim() || null,
          body,
        });
        setTemplates((prev) =>
          prev.map((item) => (item.id === res.template.id ? res.template : item)),
        );
        setFormSuccess('Template updated.');
        if (previewLeadId) {
          await runServerPreview(res.template.id, previewLeadId);
        }
      } else {
        const res = await createTemplate({
          name,
          subject: subject.trim() || null,
          body,
        });
        setTemplates((prev) => [res.template, ...prev]);
        selectTemplate(res.template);
        setFormSuccess('Template created.');
      }
    } catch (err) {
      setFormError(getErrorMessage(err, 'Failed to save template'));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(templateId: string) {
    setFormError(null);
    setFormSuccess(null);
    try {
      await deleteTemplate(templateId);
      const remaining = templates.filter((item) => item.id !== templateId);
      setTemplates(remaining);
      if (selectedTemplateId === templateId) {
        selectTemplate(remaining[0] ?? null);
      }
    } catch (err) {
      setFormError(getErrorMessage(err, 'Failed to delete template'));
    }
  }

  async function handleCopy(text: string, label: string) {
    const ok = await copyToClipboard(text);
    setCopiedLabel(ok ? label : 'Copy unavailable');
    window.setTimeout(() => setCopiedLabel(null), 2000);
  }

  const previewLead = leads.find((lead) => lead.id === previewLeadId) ?? null;
  const mailtoHref =
    previewLead && previewResult
      ? buildMailtoHref(previewLead.email, previewResult.subject, previewResult.body)
      : null;

  return (
    <div className="stack-lg">
      <div className="page-header">
        <div>
          <h1>Templates</h1>
          <p className="muted-text">
            Create outreach templates and preview them against any lead.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => selectTemplate(null)}
        >
          New Template
        </button>
      </div>

      {loading ? (
        <p className="muted-text">Loading templates...</p>
      ) : (
        <div className="templates-layout">
          <aside className="card stack-md">
            <h2>Saved Templates</h2>
            {templates.length === 0 ? (
              <p className="muted-text">No templates yet.</p>
            ) : (
              <ul className="item-list">
                {templates.map((template) => (
                  <li
                    key={template.id}
                    className={
                      selectedTemplateId === template.id
                        ? 'item-list-row item-list-row-active'
                        : 'item-list-row'
                    }
                  >
                    <button
                      type="button"
                      className="item-select-btn"
                      onClick={() => selectTemplate(template)}
                    >
                      {template.name}
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      aria-label={`Delete ${template.name}`}
                      onClick={() => void handleDelete(template.id)}
                    >
                      Delete
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>

          <section className="card stack-md">
            <h2>{selectedTemplateId ? 'Edit Template' : 'Create Template'}</h2>

            {formError && (
              <div className="alert alert-error" role="alert">
                {formError}
              </div>
            )}
            {formSuccess && (
              <div className="alert alert-success" role="status">
                {formSuccess}
              </div>
            )}

            <div className="chip-row">
              <span className="muted-text">Variables:</span>
              {TEMPLATE_VARS.map((variable) => (
                <button
                  key={variable}
                  type="button"
                  className="chip-btn"
                  onClick={() => setBody((prev) => `${prev}${prev ? ' ' : ''}{{${variable}}}`)}
                >
                  {`{{${variable}}}`}
                </button>
              ))}
            </div>

            <form onSubmit={(event) => void handleSave(event)} className="stack-md">
              <label className="field">
                <span>Template Name</span>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Cold Intro v1"
                />
              </label>

              <label className="field">
                <span>Subject (optional)</span>
                <input
                  type="text"
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                  placeholder="Quick note for {{first_name}} at {{company}}"
                />
              </label>

              <label className="field">
                <span>Body</span>
                <textarea
                  rows={6}
                  required
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  placeholder="Hi {{first_name}}, saw you lead {{title}} at {{company}}..."
                />
              </label>

              <div className="button-group">
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving...' : selectedTemplateId ? 'Save Template' : 'Create Template'}
                </button>
              </div>
            </form>
          </section>

          <section className="card stack-md" aria-label="Live Preview">
            <h2>Live Preview</h2>

            <label className="field">
              <span>Preview Lead</span>
              <select
                aria-label="Preview lead"
                value={previewLeadId}
                onChange={(event) => setPreviewLeadId(event.target.value)}
              >
                <option value="">Select a lead...</option>
                {leads.map((lead) => (
                  <option key={lead.id} value={lead.id}>
                    {[lead.firstName, lead.lastName].filter(Boolean).join(' ') || lead.email} (
                    {lead.email})
                  </option>
                ))}
              </select>
            </label>

            {!selectedTemplateId ? (
              <p className="muted-text">Save this template to preview rendering against a lead.</p>
            ) : !previewLeadId ? (
              <p className="muted-text">Add or import a lead to preview rendered outreach.</p>
            ) : previewError ? (
              <div className="alert alert-error" role="alert">
                {previewError}
              </div>
            ) : previewResult ? (
              <div className="stack-md" data-testid="template-preview-output">
                {previewResult.subject !== null && (
                  <div className="field">
                    <span>Subject</span>
                    <div className="preview-box">{previewResult.subject}</div>
                  </div>
                )}
                <div className="field">
                  <span>Body</span>
                  <div className="preview-box preview-box-body">{previewResult.body}</div>
                </div>
                <div className="button-group">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      void handleCopy(
                        previewResult.subject
                          ? `${previewResult.subject}\n\n${previewResult.body}`
                          : previewResult.body,
                        'Copied!',
                      )
                    }
                  >
                    Copy Message
                  </button>
                  {mailtoHref && (
                    <a
                      href={mailtoHref}
                      className="btn btn-primary btn-sm"
                      aria-label="Open rendered template in email client"
                    >
                      Open Mailto
                    </a>
                  )}
                  {copiedLabel && <span className="muted-text">{copiedLabel}</span>}
                </div>
              </div>
            ) : null}
          </section>
        </div>
      )}
    </div>
  );
}
