import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { storeSession } from '../api/client';
import { AuthProvider } from '../auth/AuthContext';
import type {
  AnalyticsSummary,
  Lead,
  LeadEvent,
  OpenTaskItem,
  Suppression,
  Template,
} from '../types/crm';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createSampleLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'alice@acme.com',
    firstName: 'Alice',
    lastName: 'Smith',
    company: 'Acme Inc',
    title: 'VP Sales',
    linkedinUrl: null,
    source: 'manual',
    stage: 'new',
    stageChangedAt: '2026-12-15T10:00:00.000Z',
    createdAt: '2026-12-15T10:00:00.000Z',
    ...overrides,
  };
}

describe('Module 9: Frontend Rest', () => {
  beforeEach(() => {
    localStorage.clear();
    storeSession('jwt-token-123', 'rep@outreach.io');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('handles Lead Detail timeline, template preview, mailto, Mark Sent, and Log Reply', async () => {
    let lead = createSampleLead();
    const template: Template = {
      id: 'tpl-1',
      name: 'Intro Email',
      subject: 'Hello {{first_name}}',
      body: 'Hi {{first_name}}, quick note about {{company}}.',
      createdAt: '2026-12-15T09:00:00.000Z',
    };
    const events: LeadEvent[] = [
      {
        id: '1',
        leadId: lead.id,
        kind: 'stage_change',
        fromStage: null,
        toStage: 'new',
        templateId: null,
        body: null,
        createdAt: '2026-12-15T10:00:00.000Z',
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url.endsWith('/settings')) {
          return jsonResponse({ followupWaitDays: 3, maxFollowups: 3 });
        }
        if (url.endsWith(`/leads/${lead.id}`) && method === 'GET') {
          return jsonResponse({ lead });
        }
        if (url.endsWith(`/leads/${lead.id}/events`) && method === 'GET') {
          return jsonResponse({ events: [...events] });
        }
        if (url.endsWith('/templates') && method === 'GET') {
          return jsonResponse({ templates: [template] });
        }
        if (url.endsWith(`/templates/${template.id}/preview`) && method === 'POST') {
          return jsonResponse({
            templateId: template.id,
            leadId: lead.id,
            subject: 'Hello Alice',
            body: 'Hi Alice, quick note about Acme Inc.',
          });
        }
        if (url.endsWith(`/leads/${lead.id}/stage`) && method === 'POST') {
          lead = { ...lead, stage: 'contacted' };
          events.unshift({
            id: '2',
            leadId: lead.id,
            kind: 'stage_change',
            fromStage: 'new',
            toStage: 'contacted',
            templateId: null,
            body: null,
            createdAt: '2026-12-15T10:05:00.000Z',
          });
          return jsonResponse({ lead, event: events[0] });
        }
        if (url.endsWith(`/leads/${lead.id}/events`) && method === 'POST') {
          const payload = JSON.parse(String(init?.body)) as {
            kind: 'message_sent' | 'reply_received' | 'note';
            body: string | null;
            templateId?: string | null;
          };
          if (payload.kind === 'message_sent') {
            events.unshift({
              id: '3',
              leadId: lead.id,
              kind: 'message_sent',
              fromStage: null,
              toStage: null,
              templateId: payload.templateId ?? null,
              body: payload.body,
              createdAt: '2026-12-15T10:06:00.000Z',
            });
            return jsonResponse({ lead, event: events[0] }, 201);
          }
          lead = { ...lead, stage: 'replied' };
          events.unshift({
            id: '4',
            leadId: lead.id,
            kind: 'reply_received',
            fromStage: null,
            toStage: null,
            templateId: null,
            body: payload.body,
            createdAt: '2026-12-15T10:10:00.000Z',
          });
          events.unshift({
            id: '5',
            leadId: lead.id,
            kind: 'stage_change',
            fromStage: 'contacted',
            toStage: 'replied',
            templateId: null,
            body: null,
            createdAt: '2026-12-15T10:11:00.000Z',
          });
          return jsonResponse({ lead, event: events[1] }, 201);
        }
        return jsonResponse({});
      }),
    );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={[`/leads/${lead.id}`]}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Alice Smith' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Outreach template'), {
      target: { value: template.id },
    });

    expect(await screen.findByText('Hello Alice')).toBeInTheDocument();
    const mailtoLink = screen.getByRole('link', { name: 'Open in email client' });
    expect(mailtoLink).toHaveAttribute(
      'href',
      'mailto:alice%40acme.com?subject=Hello%20Alice&body=Hi%20Alice%2C%20quick%20note%20about%20Acme%20Inc.',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Mark Sent' }));
    expect(await screen.findByText('Outreach marked as sent.')).toBeInTheDocument();
    expect(screen.getByText('Contacted', { selector: 'span.badge' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Reply Summary / Text'), {
      target: { value: 'Happy to chat Thursday' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Log Reply' }));

    expect(await screen.findByText('Reply logged.')).toBeInTheDocument();
    expect(screen.getByText('Replied', { selector: 'span.badge' })).toBeInTheDocument();

    const timeline = screen.getByRole('region', { name: 'Event Timeline' });
    expect(within(timeline).getByText('Happy to chat Thursday')).toBeInTheDocument();
    expect(within(timeline).getByText('Hi Alice, quick note about Acme Inc.')).toBeInTheDocument();
  });

  it('renders Template editor with live preview, Copy, mailto, and missing-variable error', async () => {
    const template: Template = {
      id: 'tpl-1',
      name: 'Intro Email',
      subject: 'Note for {{first_name}}',
      body: 'Working at {{company}}?',
      createdAt: '2026-12-15T09:00:00.000Z',
    };
    const completeLead = createSampleLead();
    const incompleteLead = createSampleLead({
      id: 'lead-2',
      email: 'missing@acme.com',
      firstName: 'Sam',
      company: null,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.endsWith('/settings')) {
          return jsonResponse({ followupWaitDays: 3, maxFollowups: 3 });
        }
        if (url.endsWith('/templates') && method === 'GET') {
          return jsonResponse({ templates: [template] });
        }
        if (url.includes('/leads?limit=100') && method === 'GET') {
          return jsonResponse({ leads: [completeLead, incompleteLead], nextCursor: null });
        }
        if (url.endsWith(`/templates/${template.id}/preview`) && method === 'POST') {
          const body = JSON.parse(String(init?.body)) as { leadId: string };
          if (body.leadId === incompleteLead.id) {
            return jsonResponse(
              {
                error: {
                  code: 'VALIDATION_ERROR',
                  message: 'Missing lead values for template variables: company',
                  requestId: 'req-2',
                },
              },
              400,
            );
          }
          return jsonResponse({
            templateId: template.id,
            leadId: completeLead.id,
            subject: 'Note for Alice',
            body: 'Working at Acme Inc?',
          });
        }
        return jsonResponse({});
      }),
    );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/templates']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    const previewBox = await screen.findByTestId('template-preview-output');
    expect(within(previewBox).getByText('Note for Alice')).toBeInTheDocument();
    expect(within(previewBox).getByText('Working at Acme Inc?')).toBeInTheDocument();
    expect(
      within(previewBox).getByRole('link', { name: 'Open rendered template in email client' }),
    ).toHaveAttribute(
      'href',
      'mailto:alice%40acme.com?subject=Note%20for%20Alice&body=Working%20at%20Acme%20Inc%3F',
    );

    fireEvent.change(screen.getByLabelText('Preview lead'), {
      target: { value: incompleteLead.id },
    });

    const previewSection = screen.getByRole('region', { name: 'Live Preview' });
    expect(
      await within(previewSection).findByText('Missing lead values for template variables: company'),
    ).toBeInTheDocument();
  });

  it('completes Tasks, manages Suppressions, updates Settings, and displays Analytics Dashboard', async () => {
    const task: OpenTaskItem = {
      id: 'task-1',
      leadId: 'lead-1',
      dueAt: '2026-12-14T10:00:00.000Z',
      status: 'open',
      dedupeKey: 'lead-1:5',
      createdAt: '2026-12-14T10:00:00.000Z',
      lead: {
        email: 'followup@acme.com',
        firstName: 'Dana',
        lastName: 'White',
        company: 'Acme',
        stage: 'contacted',
      },
    };
    const suppressions: Suppression[] = [];
    let settings = { followupWaitDays: 3, maxFollowups: 3 };
    const analytics: AnalyticsSummary = {
      funnel: {
        new: 2,
        contacted: 4,
        replied: 2,
        meeting_booked: 1,
        not_interested: 1,
      },
      totalLeads: 10,
      sentLeads: 8,
      repliedLeads: 4,
      meetingBookedLeads: 2,
      replyRate: 0.5,
      meetingRate: 0.25,
      byTemplate: [
        {
          templateId: 'tpl-1',
          templateName: 'Cold Intro',
          sentLeads: 8,
          repliedLeads: 4,
          meetingBookedLeads: 2,
          replyRate: 0.5,
          meetingRate: 0.25,
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';

        if (url.endsWith('/settings') && method === 'GET') {
          return jsonResponse(settings);
        }
        if (url.endsWith('/settings') && method === 'PATCH') {
          const patch = JSON.parse(String(init?.body)) as typeof settings;
          settings = { ...settings, ...patch };
          return jsonResponse(settings);
        }
        if (url.endsWith('/tasks') && method === 'GET') {
          return jsonResponse({ tasks: [task] });
        }
        if (url.endsWith(`/tasks/${task.id}`) && method === 'PATCH') {
          return jsonResponse({ task: { id: task.id, status: 'done' } });
        }
        if (url.endsWith('/suppressions') && method === 'GET') {
          return jsonResponse({ suppressions: [...suppressions] });
        }
        if (url.endsWith('/suppressions') && method === 'POST') {
          const body = JSON.parse(String(init?.body)) as { email: string; reason: string | null };
          const item: Suppression = {
            email: body.email.trim().toLowerCase(),
            reason: body.reason,
            createdAt: '2026-12-15T10:00:00.000Z',
          };
          suppressions.push(item);
          return jsonResponse({ suppression: item }, 201);
        }
        if (url.includes('/suppressions/') && method === 'DELETE') {
          return jsonResponse({ email: 'optout@acme.com' });
        }
        if (url.endsWith('/analytics') && method === 'GET') {
          return jsonResponse(analytics);
        }
        return jsonResponse({});
      }),
    );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/tasks']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    expect(await screen.findByText('Dana White')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mark Done' }));
    expect(await screen.findByText('No follow-up tasks due right now.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: 'Suppressions' }));
    await screen.findByText('No suppressed emails.');
    fireEvent.change(screen.getByLabelText('Suppressed email'), {
      target: { value: 'optout@acme.com' },
    });
    fireEvent.change(screen.getByLabelText('Suppression reason'), {
      target: { value: 'Requested removal' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Suppress Email' }));
    expect(await screen.findByText('optout@acme.com')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(screen.queryByText('optout@acme.com')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('link', { name: 'Settings' }));
    const waitInput = await screen.findByLabelText('Follow-up Wait Days');
    fireEvent.change(waitInput, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Settings' }));
    expect(await screen.findByText('Follow-up settings saved.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: 'Dashboard' }));
    expect(await screen.findAllByText('50.0%')).toHaveLength(2);
    expect(screen.getAllByText('25.0%')).toHaveLength(2);
    expect(screen.getByText('Cold Intro')).toBeInTheDocument();
  });
});
