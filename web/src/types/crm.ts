export const LEAD_STAGES = [
  'new',
  'contacted',
  'replied',
  'meeting_booked',
  'not_interested',
] as const;

export type LeadStage = (typeof LEAD_STAGES)[number];

export const STAGE_LABELS: Record<LeadStage, string> = {
  new: 'New',
  contacted: 'Contacted',
  replied: 'Replied',
  meeting_booked: 'Meeting Booked',
  not_interested: 'Not Interested',
};

export const ALLOWED_STAGE_TRANSITIONS: Record<LeadStage, readonly LeadStage[]> = {
  new: ['contacted', 'not_interested'],
  contacted: ['replied', 'not_interested'],
  replied: ['meeting_booked', 'not_interested'],
  meeting_booked: ['not_interested'],
  not_interested: [],
};

export interface User {
  id: string;
  email: string;
  followupWaitDays: number;
  maxFollowups: number;
  createdAt: string;
}

export interface UserSettings {
  followupWaitDays: number;
  maxFollowups: number;
}

export interface Lead {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  title: string | null;
  linkedinUrl: string | null;
  source: string | null;
  stage: LeadStage;
  stageChangedAt: string;
  createdAt: string;
}

export interface LeadListResponse {
  leads: Lead[];
  nextCursor: string | null;
}

export type LeadEventKind = 'stage_change' | 'message_sent' | 'reply_received' | 'note';

export interface LeadEvent {
  id: string;
  leadId: string;
  kind: LeadEventKind;
  fromStage: LeadStage | null;
  toStage: LeadStage | null;
  templateId: string | null;
  body: string | null;
  createdAt: string;
}

export interface Template {
  id: string;
  name: string;
  subject: string | null;
  body: string;
  createdAt: string;
}

export interface RenderedTemplatePreview {
  templateId: string;
  leadId: string;
  subject: string | null;
  body: string;
}

export type TaskStatus = 'open' | 'done' | 'dismissed';

export interface OpenTaskItem {
  id: string;
  leadId: string;
  dueAt: string;
  status: TaskStatus;
  dedupeKey: string;
  createdAt: string;
  lead: {
    email: string;
    firstName: string | null;
    lastName: string | null;
    company: string | null;
    stage: LeadStage;
  };
}

export interface Suppression {
  email: string;
  reason: string | null;
  createdAt: string;
}

export interface StageFunnelCounts {
  new: number;
  contacted: number;
  replied: number;
  meeting_booked: number;
  not_interested: number;
}

export interface TemplateAnalyticsRow {
  templateId: string | null;
  templateName: string | null;
  sentLeads: number;
  repliedLeads: number;
  meetingBookedLeads: number;
  replyRate: number;
  meetingRate: number;
}

export interface AnalyticsSummary {
  funnel: StageFunnelCounts;
  totalLeads: number;
  sentLeads: number;
  repliedLeads: number;
  meetingBookedLeads: number;
  replyRate: number;
  meetingRate: number;
  byTemplate: TemplateAnalyticsRow[];
}

export type ImportRowStatus =
  | 'imported'
  | 'invalid'
  | 'duplicate_in_file'
  | 'duplicate_existing'
  | 'suppressed';

export interface ImportRowReport {
  rowNumber: number;
  email: string | null;
  status: ImportRowStatus;
  reason: string | null;
  leadId: string | null;
}

export interface ImportLeadsReport {
  summary: {
    totalRows: number;
    imported: number;
    invalid: number;
    duplicateInFile: number;
    duplicateExisting: number;
    suppressed: number;
  };
  rows: ImportRowReport[];
}

export interface AuthResponse {
  token: string;
  user: User;
}
