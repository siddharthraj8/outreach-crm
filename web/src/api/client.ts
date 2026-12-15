import type {
  AnalyticsSummary,
  AuthResponse,
  ImportLeadsReport,
  Lead,
  LeadEvent,
  LeadListResponse,
  LeadStage,
  OpenTaskItem,
  RenderedTemplatePreview,
  Suppression,
  TaskStatus,
  Template,
  UserSettings,
} from '../types/crm';

const API_BASE_URL =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? '/api';

const TOKEN_STORAGE_KEY = 'outreach_crm_token';
const USER_STORAGE_KEY = 'outreach_crm_user_email';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function getStoredSession(): { token: string; email: string } | null {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY);
  const email = localStorage.getItem(USER_STORAGE_KEY);
  if (!token || !email) {
    return null;
  }
  return { token, email };
}

export function storeSession(token: string, email: string): void {
  localStorage.setItem(TOKEN_STORAGE_KEY, token);
  localStorage.setItem(USER_STORAGE_KEY, email);
}

export function clearStoredSession(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(USER_STORAGE_KEY);
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  formData?: FormData;
  auth?: boolean;
}

async function rawFetch(path: string, options: RequestOptions = {}): Promise<Response> {
  const headers = new Headers();
  const requireAuth = options.auth ?? true;

  if (requireAuth) {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  let requestBody: BodyInit | undefined;
  if (options.formData) {
    requestBody = options.formData;
  } else if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    requestBody = JSON.stringify(options.body);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: requestBody,
  });

  if (!response.ok) {
    if (response.status === 401 && requireAuth && unauthorizedHandler) {
      unauthorizedHandler();
    }

    const text = await response.text();
    let parsed: unknown = null;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        parsed = null;
      }
    }

    const errorPayload =
      typeof parsed === 'object' &&
      parsed !== null &&
      'error' in parsed &&
      typeof (parsed as { error?: unknown }).error === 'object' &&
      (parsed as { error?: unknown }).error !== null
        ? (parsed as { error: { code?: unknown; message?: unknown; requestId?: unknown } }).error
        : null;

    const code = typeof errorPayload?.code === 'string' ? errorPayload.code : 'REQUEST_FAILED';
    const message =
      typeof errorPayload?.message === 'string'
        ? errorPayload.message
        : `Request failed with status ${response.status}`;
    const requestId =
      typeof errorPayload?.requestId === 'string' ? errorPayload.requestId : undefined;

    throw new ApiError(response.status, code, message, requestId);
  }

  return response;
}

async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const response = await rawFetch(path, options);
  const text = await response.text();
  if (text.length === 0) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

export async function login(email: string, password: string): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/auth/login', {
    method: 'POST',
    body: { email, password },
    auth: false,
  });
}

export async function register(email: string, password: string): Promise<AuthResponse> {
  return apiRequest<AuthResponse>('/auth/register', {
    method: 'POST',
    body: { email, password },
    auth: false,
  });
}

export async function verifySession(): Promise<void> {
  await apiRequest('/settings');
}

export async function getSettings(): Promise<UserSettings> {
  return apiRequest<UserSettings>('/settings');
}

export async function updateSettings(input: Partial<UserSettings>): Promise<UserSettings> {
  return apiRequest<UserSettings>('/settings', {
    method: 'PATCH',
    body: input,
  });
}

export async function listLeads(params: {
  q?: string;
  stage?: LeadStage;
  cursor?: string | null;
  limit?: number;
}): Promise<LeadListResponse> {
  const search = new URLSearchParams();
  if (params.q && params.q.trim().length > 0) {
    search.set('q', params.q.trim());
  }
  if (params.stage) {
    search.set('stage', params.stage);
  }
  if (params.cursor) {
    search.set('cursor', params.cursor);
  }
  if (params.limit) {
    search.set('limit', String(params.limit));
  }
  const query = search.toString();
  return apiRequest<LeadListResponse>(query ? `/leads?${query}` : '/leads');
}

export async function createLead(input: {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  company?: string | null;
  title?: string | null;
  linkedinUrl?: string | null;
  source?: string | null;
}): Promise<{ lead: Lead }> {
  return apiRequest<{ lead: Lead }>('/leads', {
    method: 'POST',
    body: input,
  });
}

export async function getLead(leadId: string): Promise<{ lead: Lead }> {
  return apiRequest<{ lead: Lead }>(`/leads/${leadId}`);
}

export async function updateLead(
  leadId: string,
  input: {
    email?: string;
    firstName?: string | null;
    lastName?: string | null;
    company?: string | null;
    title?: string | null;
    linkedinUrl?: string | null;
    source?: string | null;
  },
): Promise<{ lead: Lead }> {
  return apiRequest<{ lead: Lead }>(`/leads/${leadId}`, {
    method: 'PATCH',
    body: input,
  });
}

export async function importLeadsCsv(file: File): Promise<ImportLeadsReport> {
  const formData = new FormData();
  formData.append('file', file);
  return apiRequest<ImportLeadsReport>('/leads/import', {
    method: 'POST',
    formData,
  });
}

export async function exportLeadsCsv(params: {
  q?: string;
  stage?: LeadStage;
}): Promise<string> {
  const search = new URLSearchParams();
  if (params.q && params.q.trim().length > 0) {
    search.set('q', params.q.trim());
  }
  if (params.stage) {
    search.set('stage', params.stage);
  }
  const query = search.toString();
  const response = await rawFetch(query ? `/leads/export?${query}` : '/leads/export');
  return response.text();
}

export async function changeLeadStage(
  leadId: string,
  stage: LeadStage,
): Promise<{ lead: Lead; event: LeadEvent }> {
  return apiRequest<{ lead: Lead; event: LeadEvent }>(`/leads/${leadId}/stage`, {
    method: 'POST',
    body: { stage },
  });
}

export async function listLeadEvents(leadId: string): Promise<{ events: LeadEvent[] }> {
  return apiRequest<{ events: LeadEvent[] }>(`/leads/${leadId}/events`);
}

export async function logLeadEvent(
  leadId: string,
  input: {
    kind: 'message_sent' | 'reply_received' | 'note';
    body?: string | null;
    templateId?: string | null;
  },
): Promise<{ lead: Lead; event: LeadEvent }> {
  return apiRequest<{ lead: Lead; event: LeadEvent }>(`/leads/${leadId}/events`, {
    method: 'POST',
    body: input,
  });
}

export async function listTemplates(): Promise<{ templates: Template[] }> {
  return apiRequest<{ templates: Template[] }>('/templates');
}

export async function createTemplate(input: {
  name: string;
  subject?: string | null;
  body: string;
}): Promise<{ template: Template }> {
  return apiRequest<{ template: Template }>('/templates', {
    method: 'POST',
    body: input,
  });
}

export async function updateTemplate(
  templateId: string,
  input: {
    name?: string;
    subject?: string | null;
    body?: string;
  },
): Promise<{ template: Template }> {
  return apiRequest<{ template: Template }>(`/templates/${templateId}`, {
    method: 'PATCH',
    body: input,
  });
}

export async function deleteTemplate(templateId: string): Promise<{ id: string }> {
  return apiRequest<{ id: string }>(`/templates/${templateId}`, {
    method: 'DELETE',
  });
}

export async function previewTemplate(
  templateId: string,
  leadId: string,
): Promise<RenderedTemplatePreview> {
  return apiRequest<RenderedTemplatePreview>(`/templates/${templateId}/preview`, {
    method: 'POST',
    body: { leadId },
  });
}

export async function listOpenTasks(): Promise<{ tasks: OpenTaskItem[] }> {
  return apiRequest<{ tasks: OpenTaskItem[] }>('/tasks');
}

export async function updateTaskStatus(
  taskId: string,
  status: Extract<TaskStatus, 'done' | 'dismissed'>,
): Promise<{ task: { id: string; status: TaskStatus } }> {
  return apiRequest<{ task: { id: string; status: TaskStatus } }>(`/tasks/${taskId}`, {
    method: 'PATCH',
    body: { status },
  });
}

export async function listSuppressions(): Promise<{ suppressions: Suppression[] }> {
  return apiRequest<{ suppressions: Suppression[] }>('/suppressions');
}

export async function addSuppression(input: {
  email: string;
  reason?: string | null;
}): Promise<{ suppression: Suppression }> {
  return apiRequest<{ suppression: Suppression }>('/suppressions', {
    method: 'POST',
    body: input,
  });
}

export async function removeSuppression(email: string): Promise<{ email: string }> {
  return apiRequest<{ email: string }>(`/suppressions/${encodeURIComponent(email)}`, {
    method: 'DELETE',
  });
}

export async function getAnalytics(): Promise<AnalyticsSummary> {
  return apiRequest<AnalyticsSummary>('/analytics');
}
