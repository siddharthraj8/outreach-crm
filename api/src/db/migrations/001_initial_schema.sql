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
