import { z } from 'zod';

export const LEAD_STAGES = [
  'new',
  'contacted',
  'replied',
  'meeting_booked',
  'not_interested',
] as const;

export type LeadStage = (typeof LEAD_STAGES)[number];

export const leadStageSchema = z.enum(LEAD_STAGES);

export const ALLOWED_STAGE_TRANSITIONS: Record<LeadStage, readonly LeadStage[]> = {
  new: ['contacted', 'not_interested'],
  contacted: ['replied', 'not_interested'],
  replied: ['meeting_booked', 'not_interested'],
  meeting_booked: ['not_interested'],
  not_interested: [],
};

export function isAllowedStageTransition(from: LeadStage, to: LeadStage): boolean {
  return ALLOWED_STAGE_TRANSITIONS[from].includes(to);
}
