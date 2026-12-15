import type { DbClient } from '../db/client.js';
import type { LeadStage } from '../lib/leadStage.js';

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

interface FunnelRow {
  stage: LeadStage;
  count: number;
}

interface OverallCountsRow {
  sent_leads: number;
  replied_leads: number;
  meeting_booked_leads: number;
}

interface TemplateCountsRow {
  template_id: string | null;
  template_name: string | null;
  sent_leads: number;
  replied_leads: number;
  meeting_booked_leads: number;
}

function computeRate(numerator: number, denominator: number): number {
  if (denominator === 0) {
    return 0;
  }
  return numerator / denominator;
}

export async function getAnalytics(sql: DbClient, userId: string): Promise<AnalyticsSummary> {
  const [funnelRows, overallRows, templateRows] = await Promise.all([
    sql<FunnelRow[]>`
      SELECT stage, count(*)::int AS count
      FROM leads
      WHERE user_id = ${userId}
      GROUP BY stage
    `,
    sql<OverallCountsRow[]>`
      WITH sent_leads AS (
        SELECT DISTINCT lead_id
        FROM lead_events
        WHERE user_id = ${userId} AND kind = 'message_sent'
      ),
      replied_leads AS (
        SELECT DISTINCT lead_id
        FROM lead_events
        WHERE user_id = ${userId} AND kind = 'reply_received'
      ),
      booked_leads AS (
        SELECT DISTINCT lead_id
        FROM lead_events
        WHERE user_id = ${userId} AND kind = 'stage_change' AND to_stage = 'meeting_booked'
      )
      SELECT
        (SELECT count(*)::int FROM sent_leads) AS sent_leads,
        (SELECT count(*)::int FROM replied_leads) AS replied_leads,
        (SELECT count(*)::int FROM booked_leads) AS meeting_booked_leads
    `,
    sql<TemplateCountsRow[]>`
      WITH first_sent AS (
        SELECT DISTINCT ON (lead_id)
          lead_id,
          template_id
        FROM lead_events
        WHERE user_id = ${userId} AND kind = 'message_sent'
        ORDER BY lead_id, created_at ASC, id ASC
      ),
      replied_leads AS (
        SELECT DISTINCT lead_id
        FROM lead_events
        WHERE user_id = ${userId} AND kind = 'reply_received'
      ),
      booked_leads AS (
        SELECT DISTINCT lead_id
        FROM lead_events
        WHERE user_id = ${userId} AND kind = 'stage_change' AND to_stage = 'meeting_booked'
      )
      SELECT
        fs.template_id,
        t.name AS template_name,
        count(*)::int AS sent_leads,
        count(rl.lead_id)::int AS replied_leads,
        count(bl.lead_id)::int AS meeting_booked_leads
      FROM first_sent fs
      LEFT JOIN templates t ON t.id = fs.template_id AND t.user_id = ${userId}
      LEFT JOIN replied_leads rl ON rl.lead_id = fs.lead_id
      LEFT JOIN booked_leads bl ON bl.lead_id = fs.lead_id
      GROUP BY fs.template_id, t.name
      ORDER BY sent_leads DESC, t.name ASC NULLS LAST
    `,
  ]);

  const funnel: StageFunnelCounts = {
    new: 0,
    contacted: 0,
    replied: 0,
    meeting_booked: 0,
    not_interested: 0,
  };

  let totalLeads = 0;
  for (const row of funnelRows) {
    funnel[row.stage] = row.count;
    totalLeads += row.count;
  }

  const overall = overallRows[0] ?? {
    sent_leads: 0,
    replied_leads: 0,
    meeting_booked_leads: 0,
  };

  const byTemplate: TemplateAnalyticsRow[] = templateRows.map((row) => ({
    templateId: row.template_id,
    templateName: row.template_name,
    sentLeads: row.sent_leads,
    repliedLeads: row.replied_leads,
    meetingBookedLeads: row.meeting_booked_leads,
    replyRate: computeRate(row.replied_leads, row.sent_leads),
    meetingRate: computeRate(row.meeting_booked_leads, row.sent_leads),
  }));

  return {
    funnel,
    totalLeads,
    sentLeads: overall.sent_leads,
    repliedLeads: overall.replied_leads,
    meetingBookedLeads: overall.meeting_booked_leads,
    replyRate: computeRate(overall.replied_leads, overall.sent_leads),
    meetingRate: computeRate(overall.meeting_booked_leads, overall.sent_leads),
    byTemplate,
  };
}
