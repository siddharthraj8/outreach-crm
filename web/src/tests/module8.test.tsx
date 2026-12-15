import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { storeSession } from '../api/client';
import { AuthProvider } from '../auth/AuthContext';
import type { ImportLeadsReport, Lead } from '../types/crm';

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
    source: 'csv',
    stage: 'new',
    stageChangedAt: '2026-12-15T10:00:00.000Z',
    createdAt: '2026-12-15T10:00:00.000Z',
    ...overrides,
  };
}

describe('Module 8: Frontend Core', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('logs in and displays the leads list with search, stage filter, and cursor pagination', async () => {
    const lead1 = createSampleLead();
    const lead2 = createSampleLead({
      id: '22222222-2222-4222-8222-222222222222',
      email: 'bob@beta.io',
      firstName: 'Bob',
      lastName: 'Jones',
      company: 'Beta Corp',
      stage: 'contacted',
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/auth/login')) {
        return jsonResponse({
          token: 'jwt-token-123',
          user: {
            id: 'user-1',
            email: 'rep@outreach.io',
            followupWaitDays: 3,
            maxFollowups: 3,
            createdAt: '2026-12-15T10:00:00.000Z',
          },
        });
      }
      if (url.endsWith('/settings')) {
        return jsonResponse({ followupWaitDays: 3, maxFollowups: 3 });
      }
      if (url.includes('cursor=cursor-page-2')) {
        return jsonResponse({ leads: [lead2], nextCursor: null });
      }
      if (url.includes('stage=contacted')) {
        return jsonResponse({ leads: [lead2], nextCursor: null });
      }
      if (url.includes('q=alice')) {
        return jsonResponse({ leads: [lead1], nextCursor: null });
      }
      return jsonResponse({ leads: [lead1], nextCursor: 'cursor-page-2' });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/login']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'rep@outreach.io' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Password123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('alice@acme.com')).toBeInTheDocument();
    expect(screen.getByText('rep@outreach.io')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('bob@beta.io')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await screen.findByText('alice@acme.com')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by stage'), { target: { value: 'contacted' } });
    expect(await screen.findByText('bob@beta.io')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by stage'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Search leads'), { target: { value: 'alice' } });
    expect(await screen.findByText('alice@acme.com')).toBeInTheDocument();
  });

  it('uploads a CSV file and displays the per-row import report', async () => {
    storeSession('jwt-token-123', 'rep@outreach.io');
    const importedLead = createSampleLead();
    const report: ImportLeadsReport = {
      summary: {
        totalRows: 2,
        imported: 1,
        invalid: 0,
        duplicateInFile: 0,
        duplicateExisting: 0,
        suppressed: 1,
      },
      rows: [
        {
          rowNumber: 1,
          email: 'alice@acme.com',
          status: 'imported',
          reason: null,
          leadId: importedLead.id,
        },
        {
          rowNumber: 2,
          email: 'blocked@acme.com',
          status: 'suppressed',
          reason: 'Email is on suppression list',
          leadId: null,
        },
      ],
    };

    let importDone = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/settings')) {
          return jsonResponse({ followupWaitDays: 3, maxFollowups: 3 });
        }
        if (url.endsWith('/leads/import')) {
          importDone = true;
          return jsonResponse(report);
        }
        return jsonResponse({ leads: importDone ? [importedLead] : [], nextCursor: null });
      }),
    );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/leads']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    await screen.findByText('No leads match your current filters.');

    fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));

    const fileInput = screen.getByLabelText('CSV file');
    const csvFile = new File(['email\nalice@acme.com\nblocked@acme.com'], 'leads.csv', {
      type: 'text/csv',
    });
    fireEvent.change(fileInput, { target: { files: [csvFile] } });
    fireEvent.click(screen.getByRole('button', { name: 'Import CSV' }));

    const reportRegion = await screen.findByTestId('import-report');
    expect(within(reportRegion).getByText('Email is on suppression list')).toBeInTheDocument();
    expect(within(reportRegion).getByText('blocked@acme.com')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getAllByText('alice@acme.com', { selector: 'td' })).toHaveLength(2);
    });
  });

  it('optimistically drags a lead between Kanban stages and visibly rolls back with an error when rejected', async () => {
    storeSession('jwt-token-123', 'rep@outreach.io');
    const newLead = createSampleLead();

    let resolveStageChange: ((value: Response) => void) | undefined;
    let stageCallCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/settings')) {
          return jsonResponse({ followupWaitDays: 3, maxFollowups: 3 });
        }
        if (url.includes('/leads?stage=new')) {
          return jsonResponse({ leads: [newLead], nextCursor: null });
        }
        if (url.includes('/leads?stage=')) {
          return jsonResponse({ leads: [], nextCursor: null });
        }
        if (url.endsWith(`/leads/${newLead.id}/stage`)) {
          stageCallCount += 1;
          if (stageCallCount === 1) {
            return new Promise<Response>((resolve) => {
              resolveStageChange = resolve;
            });
          }
          return jsonResponse({ lead: { ...newLead, stage: 'contacted' } });
        }
        return jsonResponse({});
      }),
    );

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/board']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    const newCol = await screen.findByTestId('kanban-column-new');
    const repliedCol = screen.getByTestId('kanban-column-replied');
    const contactedCol = screen.getByTestId('kanban-column-contacted');
    const card = await within(newCol).findByTestId(`lead-card-${newLead.id}`);

    const dataTransfer = {
      data: {} as Record<string, string>,
      setData(type: string, val: string) {
        this.data[type] = val;
      },
      getData(type: string) {
        return this.data[type] ?? '';
      },
      effectAllowed: 'move',
      dropEffect: 'move',
    };

    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.dragOver(repliedCol, { dataTransfer });
    fireEvent.drop(repliedCol, { dataTransfer });

    expect(within(repliedCol).getByTestId(`lead-card-${newLead.id}`)).toBeInTheDocument();
    expect(within(newCol).queryByTestId(`lead-card-${newLead.id}`)).not.toBeInTheDocument();

    if (resolveStageChange) {
      resolveStageChange(
        jsonResponse(
          {
            error: {
              code: 'BUSINESS_RULE_VIOLATION',
              message: 'Cannot transition lead from "new" to "replied"',
              requestId: 'req-1',
            },
          },
          422,
        ),
      );
    }

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Cannot transition lead from "new" to "replied"');

    await waitFor(() => {
      expect(within(newCol).getByTestId(`lead-card-${newLead.id}`)).toBeInTheDocument();
    });
    expect(within(repliedCol).queryByTestId(`lead-card-${newLead.id}`)).not.toBeInTheDocument();

    const restoredCard = within(newCol).getByTestId(`lead-card-${newLead.id}`);
    fireEvent.dragStart(restoredCard, { dataTransfer });
    fireEvent.dragOver(contactedCol, { dataTransfer });
    fireEvent.drop(contactedCol, { dataTransfer });

    await waitFor(() => {
      expect(within(contactedCol).getByTestId(`lead-card-${newLead.id}`)).toBeInTheDocument();
    });
  });
});
