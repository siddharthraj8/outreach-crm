import argon2 from 'argon2';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { LeadStage } from '../lib/leadStage.js';
import { createDbClient, type DbClient } from './client.js';
import { runMigrations } from './migrate.js';

export const DEMO_EMAIL = 'demo@outreachcrm.dev';
export const DEMO_PASSWORD = 'DemoPass123!';

interface SeedLeadSpec {
  email: string;
  firstName: string;
  lastName: string;
  company: string;
  title: string;
  source: string;
  stage: LeadStage;
  daysAgo: number;
  templateKey?: 'intro' | 'bump' | 'referral';
  messageDaysAgo?: number;
  replyText?: string;
  noteText?: string;
}

const DEMO_LEADS: readonly SeedLeadSpec[] = [
  {
    email: 'elena.rodriguez@vortexai.io',
    firstName: 'Elena',
    lastName: 'Rodriguez',
    company: 'Vortex AI',
    title: 'VP of Engineering',
    source: 'seed',
    stage: 'new',
    daysAgo: 1,
    noteText: 'Hiring 4 backend engineers according to careers page.',
  },
  {
    email: 'marcus.chen@latticeflow.com',
    firstName: 'Marcus',
    lastName: 'Chen',
    company: 'LatticeFlow',
    title: 'Head of Growth',
    source: 'seed',
    stage: 'new',
    daysAgo: 1,
  },
  {
    email: 'priya.nair@cloudpulse.dev',
    firstName: 'Priya',
    lastName: 'Nair',
    company: 'CloudPulse',
    title: 'CTO',
    source: 'seed',
    stage: 'contacted',
    daysAgo: 6,
    templateKey: 'intro',
    messageDaysAgo: 5,
  },
  {
    email: 'david.kim@finchpay.com',
    firstName: 'David',
    lastName: 'Kim',
    company: 'FinchPay',
    title: 'Director of Sales Ops',
    source: 'seed',
    stage: 'contacted',
    daysAgo: 2,
    templateKey: 'referral',
    messageDaysAgo: 1,
  },
  {
    email: 'sophia.patel@northstarlabs.co',
    firstName: 'Sophia',
    lastName: 'Patel',
    company: 'Northstar Labs',
    title: 'Founder',
    source: 'seed',
    stage: 'replied',
    daysAgo: 7,
    templateKey: 'intro',
    messageDaysAgo: 6,
    replyText: 'Looks relevant — can you send over pricing or availability next week?',
  },
  {
    email: 'liam.oconnor@harborhq.com',
    firstName: 'Liam',
    lastName: 'OConnor',
    company: 'HarborHQ',
    title: 'COO',
    source: 'seed',
    stage: 'meeting_booked',
    daysAgo: 10,
    templateKey: 'intro',
    messageDaysAgo: 9,
    replyText: 'Let us book 20 minutes Tuesday at 2pm.',
    noteText: 'Booked discovery call for Tuesday 2pm.',
  },
  {
    email: 'hannah.brooks@metriccraft.io',
    firstName: 'Hannah',
    lastName: 'Brooks',
    company: 'MetricCraft',
    title: 'Head of Revenue',
    source: 'seed',
    stage: 'meeting_booked',
    daysAgo: 8,
    templateKey: 'referral',
    messageDaysAgo: 7,
    replyText: 'Interested, sending calendar invite.',
  },
  {
    email: 'noah.wilson@quietstack.com',
    firstName: 'Noah',
    lastName: 'Wilson',
    company: 'QuietStack',
    title: 'Engineering Manager',
    source: 'seed',
    stage: 'not_interested',
    daysAgo: 9,
    templateKey: 'bump',
    messageDaysAgo: 8,
    noteText: 'Not evaluating new tooling until Q3.',
  },
];

function daysBefore(now: Date, days: number): Date {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
}

export async function seedDemoData(
  sql: DbClient,
): Promise<{ userId: string; email: string; leadsInserted: number }> {
  const passwordHash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });
  const now = new Date();

  return sql.begin(async (tx) => {
    const [insertedUser] = await tx<{ id: string }[]>`
      INSERT INTO users (email, password_hash, followup_wait_days, max_followups)
      VALUES (${DEMO_EMAIL}, ${passwordHash}, 3, 3)
      ON CONFLICT (email) DO NOTHING
      RETURNING id
    `;

    let userId = insertedUser?.id;
    if (!userId) {
      const [existingUser] = await tx<{ id: string }[]>`
        SELECT id FROM users WHERE email = ${DEMO_EMAIL}
      `;
      if (!existingUser) {
        throw new Error('Failed to resolve demo user');
      }
      userId = existingUser.id;
    }

    await tx`
      INSERT INTO templates (user_id, name, subject, body)
      VALUES
        (
          ${userId},
          'Cold Intro',
          'Quick question for {{first_name}} at {{company}}',
          'Hi {{first_name}}, saw your work as {{title}} at {{company}}. Open to a brief 15-minute chat next week?'
        ),
        (
          ${userId},
          'Follow-Up Bump',
          'Re: {{company}} outreach',
          'Hi {{first_name}}, floating this back up in case my first note got buried. Happy to share a 2-minute walkthrough tailored to {{company}}.'
        ),
        (
          ${userId},
          'Referral Note',
          '{{company}} outbound workflow',
          'Hi {{first_name}} {{last_name}}, reaching out to leaders in {{title}} roles at teams like {{company}} — worth connecting?'
        )
      ON CONFLICT (user_id, name) DO NOTHING
    `;

    const templateRows = await tx<{ id: string; name: string }[]>`
      SELECT id, name FROM templates WHERE user_id = ${userId}
    `;
    const templateIds = new Map(templateRows.map((row) => [row.name, row.id]));
    const templateLookup = {
      intro: templateIds.get('Cold Intro') ?? null,
      bump: templateIds.get('Follow-Up Bump') ?? null,
      referral: templateIds.get('Referral Note') ?? null,
    };

    await tx`
      INSERT INTO suppressions (user_id, email, reason)
      VALUES (${userId}, 'unsubscribe@example.com', 'Opted out during prior campaign')
      ON CONFLICT (user_id, email) DO NOTHING
    `;

    let leadsInserted = 0;

    for (const item of DEMO_LEADS) {
      const createdAt = daysBefore(now, item.daysAgo);
      const stageChangedAt = daysBefore(now, Math.max(0, item.daysAgo - 1));

      const [insertedLead] = await tx<{ id: string }[]>`
        INSERT INTO leads (
          user_id,
          email,
          first_name,
          last_name,
          company,
          title,
          source,
          stage,
          stage_changed_at,
          created_at
        )
        VALUES (
          ${userId},
          ${item.email},
          ${item.firstName},
          ${item.lastName},
          ${item.company},
          ${item.title},
          ${item.source},
          ${item.stage},
          ${stageChangedAt},
          ${createdAt}
        )
        ON CONFLICT (user_id, email) DO NOTHING
        RETURNING id
      `;

      if (!insertedLead) {
        continue;
      }
      leadsInserted += 1;
      const leadId = insertedLead.id;

      await tx`
        INSERT INTO lead_events (lead_id, user_id, kind, from_stage, to_stage, created_at)
        VALUES (${leadId}, ${userId}, 'stage_change', NULL, 'new', ${createdAt})
      `;

      if (item.stage !== 'new') {
        const contactedAt = daysBefore(now, item.messageDaysAgo ?? item.daysAgo);
        await tx`
          INSERT INTO lead_events (lead_id, user_id, kind, from_stage, to_stage, created_at)
          VALUES (${leadId}, ${userId}, 'stage_change', 'new', 'contacted', ${contactedAt})
        `;

        const templateId = item.templateKey ? templateLookup[item.templateKey] : null;
        await tx`
          INSERT INTO lead_events (lead_id, user_id, kind, template_id, body, created_at)
          VALUES (
            ${leadId},
            ${userId},
            'message_sent',
            ${templateId},
            ${`Initial outreach sent to ${item.firstName} at ${item.company}.`},
            ${contactedAt}
          )
        `;
      }

      if (item.stage === 'replied' || item.stage === 'meeting_booked') {
        const repliedAt = daysBefore(now, Math.max(1, (item.messageDaysAgo ?? 2) - 1));
        await tx`
          INSERT INTO lead_events (lead_id, user_id, kind, body, created_at)
          VALUES (
            ${leadId},
            ${userId},
            'reply_received',
            ${item.replyText ?? 'Interested in learning more.'},
            ${repliedAt}
          )
        `;
        await tx`
          INSERT INTO lead_events (lead_id, user_id, kind, from_stage, to_stage, created_at)
          VALUES (${leadId}, ${userId}, 'stage_change', 'contacted', 'replied', ${repliedAt})
        `;
      }

      if (item.stage === 'meeting_booked') {
        const bookedAt = daysBefore(now, Math.max(0, (item.messageDaysAgo ?? 2) - 2));
        await tx`
          INSERT INTO lead_events (lead_id, user_id, kind, from_stage, to_stage, created_at)
          VALUES (${leadId}, ${userId}, 'stage_change', 'replied', 'meeting_booked', ${bookedAt})
        `;
      }

      if (item.stage === 'not_interested') {
        await tx`
          INSERT INTO lead_events (lead_id, user_id, kind, from_stage, to_stage, created_at)
          VALUES (${leadId}, ${userId}, 'stage_change', 'contacted', 'not_interested', ${stageChangedAt})
        `;
      }

      if (item.noteText) {
        await tx`
          INSERT INTO lead_events (lead_id, user_id, kind, body, created_at)
          VALUES (${leadId}, ${userId}, 'note', ${item.noteText}, ${stageChangedAt})
        `;
      }
    }

    return {
      userId,
      email: DEMO_EMAIL,
      leadsInserted,
    };
  });
}

async function runCli(): Promise<void> {
  const { env } = await import('../config/env.js');
  const sql = createDbClient(env.DATABASE_URL);
  try {
    await runMigrations(sql);
    const result = await seedDemoData(sql);
    process.stdout.write(JSON.stringify({ event: 'seed_complete', ...result }) + '\n');
  } finally {
    await sql.end();
  }
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isEntrypoint) {
  runCli().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(JSON.stringify({ event: 'seed_failed', message }) + '\n');
    process.exitCode = 1;
  });
}
