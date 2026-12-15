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

export interface User {
  id: string;
  email: string;
  followupWaitDays: number;
  maxFollowups: number;
  createdAt: string;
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
