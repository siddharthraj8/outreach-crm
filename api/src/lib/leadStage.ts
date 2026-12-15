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
