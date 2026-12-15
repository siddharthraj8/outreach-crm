# Outreach CRM (Lite)

Outreach CRM is a lightweight, full-stack outbound sales CRM built with TypeScript, Express, raw PostgreSQL (`postgres`), and React + Vite. It lets users import lead CSVs, organize prospects on a Kanban pipeline, render templated outreach emails with copy and `mailto:` workflows, log manual touchpoints on an immutable timeline, surface due follow-up tasks without a background scheduler, enforce a per-user suppression list, and track funnel and template conversion analytics.

- **Live App:** _[Add your deployed Vercel URL here after deployment]_
- **API Health Endpoint:** _[Add your deployed API `/health` URL here after deployment]_
- **Demo Account:** `demo@outreachcrm.dev` / `DemoPass123!` (seeded via `npm run seed` in `api/`)

---

## Why I Built This

Running outbound outreach from spreadsheets and a personal inbox quickly breaks down: duplicate contacts creep into CSVs, it is hard to tell who is waiting on a follow-up versus who opted out, and tracking which message template actually gets replies usually turns into guesswork. I built Outreach CRM to replace that manual spreadsheet workflow with strict per-user data boundaries, database-enforced invariants (no duplicate emails, no suppressed contacts in outreach, validated pipeline transitions), and zero extra moving parts like SMTP servers or cron workers—you copy or open the rendered message in your own mailbox and click **Mark Sent**.

---

## Architecture & Schema

```mermaid
flowchart LR
  Browser["React + Vite Web App (Vercel)"] -->|HTTPS JSON + JWT| API["Express 5 API (Node / Docker)"]
  API -->|Raw SQL via postgres| DB[("PostgreSQL 16 (Neon / Supabase)")]
```

### Core Tables (`api/src/db/migrations/001_initial_schema.sql`)

| Table | Purpose | Key Constraints & Indexes |
| --- | --- | --- |
| `users` | Accounts and per-user cadence settings (`followup_wait_days`, `max_followups`) | `email UNIQUE`, `CHECK (> 0)` |
| `leads` | Prospect records scoped by `user_id` with cached `stage` | `UNIQUE (user_id, email)`, `leads_user_stage_idx`, `leads_user_created_idx` |
| `lead_events` | Immutable audit log (`stage_change`, `message_sent`, `reply_received`, `note`) | `events_lead_idx`, `events_user_kind_idx` |
| `templates` | Reusable outreach templates (`{{first_name}}`, `{{last_name}}`, `{{company}}`, `{{title}}`) | `UNIQUE (user_id, name)` |
| `tasks` | Follow-up reminders (`open`, `done`, `dismissed`) | `UNIQUE (user_id, dedupe_key)`, `tasks_user_due_idx` |
| `suppressions` | Do-not-contact emails blocked from import, outreach, and tasks | `PRIMARY KEY (user_id, email)` |

---

## Design Decisions

1. **Immutable event log with cached `leads.stage`:** Every stage transition writes a `stage_change` row to `lead_events` and updates `leads.stage` inside the same `FOR UPDATE` transaction. List/Kanban queries read the indexed `leads.stage` column directly without scanning events, while `lead_events` preserves full timeline history.
2. **Per-user normalized email uniqueness:** All writes trim and lowercase emails before touching Postgres, backed by `UNIQUE (user_id, email)` so concurrent requests or case differences cannot create duplicate leads for the same user.
3. **Idempotent CSV import and task generation:** CSV imports run in one transaction using `unnest` + `INSERT ... ON CONFLICT (user_id, email) DO NOTHING` and return a per-row report; follow-up task generation sets `dedupe_key = leadId + ":" + latestMessageSentId` with `ON CONFLICT DO NOTHING` so re-running imports or calling `GET /tasks` repeatedly creates zero duplicates.
4. **On-demand task generation instead of a scheduler:** `GET /tasks` runs `generateDueFollowUpTasks(tx, userId, now)` before returning open tasks, avoiding cron jobs, queue workers, and drift between workers while remaining deterministic and unit-testable with an injected `now`.
5. **Set-based SQL analytics:** `GET /analytics` computes funnel counts, overall reply/meeting rates, and first-touch template attribution using SQL CTEs (`DISTINCT ON (lead_id)`) backed by composite indexes (`leads_user_stage_idx`, `events_user_kind_idx`), with zero per-lead application loops.

---

## Screenshots

_[Add screenshots or a short GIF of the Kanban board and Analytics dashboard after starting locally or deploying:]_

- `docs/kanban-board.png` — Pipeline Kanban board with optimistic drag-and-drop and rollback alerts
- `docs/analytics-dashboard.png` — Funnel breakdown, reply/meeting rates, and per-template table

---

## Running Locally

### Prerequisites
- Node.js 22+
- Docker & Docker Compose

### 1. Start PostgreSQL
```powershell
docker-compose.exe up -d
```
Postgres runs on `localhost:5434` with databases `outreach_crm` and `outreach_crm_test`.

### 2. Configure and start the API
```powershell
cd api
Copy-Item .env.example .env
npm install
npm run migrate
npm run seed
npm run dev
```
The API listens on `http://localhost:3000`.

### 3. Start the Web App
```powershell
cd web
npm install
npm run dev
```
Open `http://localhost:5173` (Vite proxies `/api/*` to `http://localhost:3000`) and sign in with `demo@outreachcrm.dev` / `DemoPass123!` or register a new account.

---

## Running Tests

### API integration tests (against real `outreach_crm_test` Postgres)
```powershell
cd api
npm run typecheck
npm run lint
npm test
```

### Frontend build & UI tests
```powershell
cd web
npm run lint
npm run build
npm test
```

---

## Deployment Guide

1. **Managed Postgres (Neon or Supabase):** Create a database and copy its `?sslmode=require` connection string as `DATABASE_URL`.
2. **API Host (Render / Fly.io / Railway):** Build and run `api/Dockerfile` (runs `node dist/db/migrate.js && node dist/server.js` on port `3000`). Set `DATABASE_URL`, `JWT_SECRET` (32+ random chars), `CORS_ORIGIN` (your Vercel URL), `IMPORT_MAX_BYTES`, `RATE_LIMIT_WINDOW_MS`, and `RATE_LIMIT_MAX_WRITES`, then optionally run `npm run seed` once to populate the demo user.
3. **Frontend (Vercel):** Deploy `web/` with `VITE_API_URL` set to your deployed API origin; `web/vercel.json` handles SPA client routing rewrites.
