# Outreach CRM (Lite): SPEC

Rename this file to `SPEC.md` in the new repo root. It is the source of truth. Read it at the start of every session. If the code and this file disagree, stop and ask before changing either.

## 1. Overview

A lightweight CRM for outbound sales work. A user imports lead lists, moves leads through a pipeline, renders templated outreach, gets reminded when to follow up, and sees what is working in a dashboard.

This is the simplified version of the full design. It keeps every feature (import and export, pipeline with Kanban, event timeline, templates, follow-up tasks, suppression list, analytics) and removes the moving parts that cost the most time: no scheduler or cron job, no separate cadence rules table, no lead scoring, no automatic email sending.

Sending is logged manually: the user copies the rendered message (or opens it through a mailto link), sends it from their own mailbox, then clicks "mark sent".

## 2. Stack

- TypeScript (strict mode) on Node.js
- Hono (or Express)
- PostgreSQL, raw SQL via the `postgres` library, no ORM
- Zod for validation
- Vitest for tests
- Docker Compose for local Postgres
- React + TypeScript + Vite
- Deployment: managed Postgres (Neon or Supabase), API on any Node host, frontend on Vercel

## 3. Core rules (never violate)

1. Every query is scoped by `user_id`. A user can never read or modify another user's data. Other users' records return 404.
2. A lead is unique per user by normalized email (lowercased, trimmed).
3. Stage changes and touchpoints are immutable rows in `lead_events`. `leads.stage` is a cached value that must always equal the latest stage event.
4. Each CSV import runs in one database transaction and returns a per-row report. Re-importing the same file creates nothing new.
5. A suppressed email is never imported, never moved to contacted, and never gets follow-up tasks.
6. Template rendering fails loudly when a variable is missing.
7. Follow-up tasks are created by a deterministic function and are idempotent: running it twice creates no duplicates.

## 4. Working agreement for the agent

- Build one module at a time, in order. Do not start the next module or add features that were not requested.
- For each module: explain the plan and key decisions in under 15 lines, wait for approval, implement with tests, run the tests, summarize how to verify.
- Write code without comments. Use clear naming instead.
- Ask before deviating from this spec.
- After each module, explain in plain language the concepts an interviewer would ask about.

## 5. Project structure

```
outreach-crm/
  SPEC.md
  README.md
  docker-compose.yml
  api/
    src/
      config/
      db/
        migrations/
        client.ts
        migrate.ts
      middleware/
      routes/
      services/
      lib/
      app.ts
      server.ts
    tests/
  web/
    src/
```

## 6. Data model

```sql
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  followup_wait_days int NOT NULL DEFAULT 3 CHECK (followup_wait_days > 0),
  max_followups int NOT NULL DEFAULT 3 CHECK (max_followups > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  email text NOT NULL,
  first_name text,
  last_name text,
  company text,
  title text,
  linkedin_url text,
  source text,
  stage text NOT NULL DEFAULT 'new'
    CHECK (stage IN ('new', 'contacted', 'replied', 'meeting_booked', 'not_interested')),
  stage_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, email)
);

CREATE TABLE lead_events (
  id bigserial PRIMARY KEY,
  lead_id uuid NOT NULL REFERENCES leads(id),
  user_id uuid NOT NULL REFERENCES users(id),
  kind text NOT NULL CHECK (kind IN ('stage_change', 'message_sent', 'reply_received', 'note')),
  from_stage text,
  to_stage text,
  template_id uuid,
  body text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  name text NOT NULL,
  subject text,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  lead_id uuid NOT NULL REFERENCES leads(id),
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dismissed')),
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, dedupe_key)
);

CREATE TABLE suppressions (
  user_id uuid NOT NULL REFERENCES users(id),
  email text NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, email)
);

CREATE INDEX leads_user_stage_idx ON leads (user_id, stage);
CREATE INDEX leads_user_created_idx ON leads (user_id, created_at DESC, id DESC);
CREATE INDEX events_lead_idx ON lead_events (lead_id, created_at DESC);
CREATE INDEX events_user_kind_idx ON lead_events (user_id, kind, created_at);
CREATE INDEX tasks_user_due_idx ON tasks (user_id, status, due_at);
```

Notes:
- Follow-up settings live on the user row, which replaces a separate cadence rules table.
- Allowed stage transitions: new to contacted, contacted to replied, replied to meeting_booked, and any stage to not_interested. Any other move is rejected with 422.
- Email normalization: lowercase and trim. Reject malformed addresses.

## 7. Template variables

Supported variables: `{{first_name}}`, `{{last_name}}`, `{{company}}`, `{{title}}`. Rendering against a lead where a used variable is empty returns a validation error naming the missing variables. Saving a template with an unknown variable is rejected.

## 8. API

All routes except `/health`, `/auth/register`, and `/auth/login` require authentication.

| Method | Path | Description |
| --- | --- | --- |
| GET | /health | Liveness check |
| POST | /auth/register, /auth/login | Authentication |
| GET, PATCH | /settings | Read or update follow-up wait days and max follow-ups |
| GET | /leads | Search, filter by stage, cursor pagination |
| POST | /leads | Create one lead |
| GET, PATCH | /leads/:id | Read or edit a lead |
| POST | /leads/import | Import CSV, returns per-row report |
| GET | /leads/export | Export leads as CSV |
| POST | /leads/:id/stage | Change stage (writes an event) |
| POST | /leads/:id/events | Log message sent, reply received, or a note |
| GET | /leads/:id/events | Timeline |
| GET, POST, PATCH, DELETE | /templates | Manage templates |
| POST | /templates/:id/preview | Render against a lead |
| GET | /tasks | Generates due follow-ups, then returns open tasks |
| PATCH | /tasks/:id | Mark done or dismissed |
| GET, POST, DELETE | /suppressions | Manage the do-not-contact list |
| GET | /analytics | Funnel, rates, and rates by template |

Error format: `{ "error": { "code": "...", "message": "...", "requestId": "..." } }`. Status codes: 400 validation, 401 unauthenticated, 404 not found, 409 conflict, 422 business rule violation, 429 rate limited.

## 9. Follow-up task generation (no scheduler)

Task generation runs inside `GET /tasks`, before the open tasks are returned, so no cron job is needed.

1. Find leads in stage `contacted` whose latest `message_sent` event is at least `followup_wait_days` old.
2. Skip leads that are suppressed, or that already have `max_followups` tasks.
3. Insert a task with `dedupe_key = leadId + ":" + id of the latest message_sent event`, using `ON CONFLICT DO NOTHING`.
4. Logging a new `message_sent` event produces a new dedupe key, which resets the wait clock.
5. A lead that moves out of `contacted` has its open tasks dismissed in the same transaction as the stage change.

The generation logic lives in one function that tests can call directly with a chosen "now".

## 10. Analytics definitions

- Funnel: count of leads currently in each stage.
- Reply rate: leads with at least one `reply_received` event divided by leads with at least one `message_sent` event.
- Meeting rate: leads that reached `meeting_booked` divided by leads with at least one `message_sent` event.
- By template: the same two rates grouped by the template on the lead's first `message_sent` event.

Computed with set-based SQL, never row by row in application code.

## 11. Testing requirements

- Tests run against a real Postgres test database, not mocks.
- Required scenarios:
  - User isolation: user A cannot read, edit, or import into user B's data.
  - Import: duplicates inside the file, duplicates against existing leads, suppressed emails, malformed rows, and re-importing the same file never create duplicates.
  - Stage changes: events are written, cached stage matches the latest event, invalid transitions return 422.
  - Template rendering: missing variables are reported by name.
  - Task generation (with an injected "now"): the wait period is respected, repeated calls create no duplicates, suppressed leads and leads past `max_followups` get nothing, and moving a lead out of contacted dismisses its tasks.
  - Analytics: numbers match a hand-computed fixture dataset.

## 12. Modules

Build in order. A module is done only when all of its checks pass.

### Module 0: Setup and schema
Build: `api` and `web` folders, TypeScript strict, Hono, Docker Compose Postgres, Zod-validated env config, Vitest, ESLint, `/health`, global error handler with the standard error shape, request-id logging, migration runner with all tables and indexes from section 6.
Done when: Postgres starts, the API boots, `/health` returns 200, migrations run twice without errors, and constraint tests reject invalid stages, duplicate (user, email) leads, and duplicate dedupe keys.

### Module 1: Authentication and settings
Build: register and login with argon2 and JWT, auth middleware, `GET` and `PATCH /settings`.
Done when: register, login, and protected routes work; 401 without a token; no password data in responses or logs; invalid settings are rejected.

### Module 2: Leads and suppressions
Build: lead create, read, edit, and list with text search over name, email, and company, a stage filter, and cursor pagination on `(created_at, id)`. Suppression list CRUD. Email normalization on every write.
Done when: user isolation tests pass, duplicates return 409, suppressed emails cannot be created as leads, and pagination across 100+ rows has no gaps or repeats.

### Module 3: CSV import and export
Build: `POST /leads/import` with column mapping by header name, row validation, duplicate detection inside the file and against existing leads and suppressions, one transaction, per-row report. `GET /leads/export`.
Done when: a 1,000-row file imports in a few seconds, re-importing creates nothing, every failure appears in the report with a reason, and a malformed file returns 400 with no partial writes.

### Module 4: Pipeline and events
Build: `POST /leads/:id/stage` validating transitions, writing the event and updating the cached stage in one transaction. `POST /leads/:id/events` for message sent, reply received, and notes. Timeline endpoint. Logging `reply_received` moves a contacted lead to replied.
Done when: cached stage always matches the latest stage event (add a consistency test over all leads), invalid transitions return 422, and suppressed emails cannot be moved to contacted.

### Module 5: Templates
Build: template CRUD, variable validation on save, preview rendering with missing-variable errors.
Done when: unknown variables are rejected on save, preview names missing variables, and templates are user-scoped.

### Module 6: Follow-up tasks
Build: the section 9 generation function, `GET /tasks`, `PATCH /tasks/:id`, task dismissal on stage change.
Done when: all task tests in section 11 pass, including repeated calls with no duplicates.

### Module 7: Analytics
Build: `GET /analytics` per section 10 with set-based SQL.
Done when: results match a hand-computed fixture, and EXPLAIN on a 50,000-lead seeded dataset shows index use.

### Module 8: Frontend, core
Build: React app with login, lead list (search, stage filter, pagination), CSV import with the report displayed, and the Kanban board with drag between stages (optimistic update with rollback and an error message when the server rejects the move).
Done when: you can log in, import a file, see the report, and drag a lead between stages; a rejected move rolls back visibly.

### Module 9: Frontend, rest
Build: lead detail page with timeline and "mark sent" and "log reply" actions, template editor with live preview and copy and mailto buttons, tasks page, suppression list, settings, and a dashboard with the funnel and rates.
Done when: the whole workflow works in the browser and the app is usable on a phone-sized screen.

### Module 10: Deployment and README
Build: rate limiting on write endpoints, upload size limit on import, API Dockerfile, managed Postgres, deployed frontend and API, demo account with seeded sample leads, README.
Done when: a stranger can open the live link, log in with the demo account, and walk a lead from new to meeting booked.

## 13. README requirements

- One-paragraph description and live link with demo credentials
- A short "why I built this" section describing the manual outreach workflow it replaces, written honestly and without invented results
- Architecture diagram and schema
- Design decisions: immutable event log with cached stage, normalized email uniqueness, idempotent import and task generation, on-demand task generation instead of a scheduler, set-based analytics
- Screenshots or a short GIF of the Kanban board and dashboard
- How to run locally and run tests

## 14. Upgrades for later

- A scheduled job that generates tasks in the background
- Multiple follow-up rules per stage
- Sending email through SMTP with a daily cap, unsubscribe link, and automatic suppression on opt-out
- Lead scoring and team workspaces

## 15. Prompts

Kickoff prompt (paste once at the start of the project):

```
You are my senior full-stack engineer pair-programming with me on a project I will build step by step. I am a CS student building this for my portfolio to apply to startup internships, so the code must be industry-grade and I must understand every part of it.

Read SPEC.md in the repo root first. It is the source of truth: stack, 7 core rules, schema, API, and the module plan.

Working rules:
- Build ONE module at a time. Never start the next module or add features I did not ask for.
- For each module: (a) explain your plan and key design decisions in under 15 lines, (b) wait for my "go", (c) implement with tests, (d) run the tests, (e) summarize what was built and how I can verify it.
- Write code without comments. Use clear naming instead.
- If anything in the spec is ambiguous, or you think a rule should change, ask me before deviating.
- After each module, explain in plain language the parts an interviewer would ask about.

Confirm you understand by summarizing the project and the 7 core rules in your own words. Then wait for my first module instruction.
```

Per-module prompt (paste at the start of each session, one module per session):

```
Read SPEC.md. We are on MODULE [N]: [name].
Do exactly what section 12 describes for this module, and meet its "Done when" checks. Apply the relevant tests from section 11.
Explain your plan in under 15 lines and wait for my go. Do not touch code outside this module's scope unless a bug requires it, and tell me if so.
```

End-of-module check prompt:

```
Before we close this module:
1. Run the full test suite and show me the result.
2. List every file you created or changed.
3. Check that none of the 7 core rules in SPEC.md are violated by the code so far.
4. Explain, as if I am in an interview, how the key concept of this module works and why it was designed this way.
5. List anything left unfinished and any shortcut you took.
```

If the agent drifts:

```
Stop. Re-read SPEC.md, especially section 3 (the core rules). Tell me which rule or instruction your last change violated, revert that change, and continue from the plan we agreed on.
```

Suggested thinking level per module: low or medium for 0, 1, 2, 5, 8, 9, 10; high for 3 (import), 4 (events and cached stage), 6 (task generation), 7 (analytics SQL).

Things to verify yourself, because lighter models often get these wrong:
- Module 3: the import is one transaction, and duplicates are caught by the database (unique constraint with `ON CONFLICT`), not only in application memory.
- Module 4: the stage update and the event insert happen in the same transaction.
- Module 6: task insertion uses `ON CONFLICT DO NOTHING` on the dedupe key, and calling `GET /tasks` twice in a row creates nothing new.
- Module 7: no loops that query once per lead.

Commit after each module passes its checks, for example `feat: csv import`.
