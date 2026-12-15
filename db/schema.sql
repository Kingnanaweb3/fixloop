-- Fixloop schema. Idempotent: safe to re-run.

create table if not exists sites (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null,
  url                   text not null,
  repo_full_name        text not null,
  base_branch           text not null default 'main',
  vercel_project_id     text,
  owner_email           text not null,
  backup_approver_email text,
  plan                  text not null default 'pro',
  check_interval_s      int  not null default 300,
  auto_undo_enabled     bool not null default false,
  daily_spend_cap_cents int  not null default 200,
  created_at            timestamptz not null default now()
);

-- Every test-shopper run, pass or fail.
create table if not exists checks (
  id          bigserial primary key,
  site_id     uuid not null references sites(id) on delete cascade,
  target      text not null default 'production',   -- production | preview
  target_url  text not null,
  status      text not null,                        -- pass | fail
  failed_step text,                                 -- home | product | add_to_cart | cart | checkout
  error_text  text,
  console_errors jsonb not null default '[]',
  duration_ms int not null,
  screenshot_path text,
  started_at  timestamptz not null default now()
);
create index if not exists checks_site_started on checks (site_id, started_at desc);

-- One incident per break, from first confirmed failure to recovery.
create table if not exists incidents (
  id            uuid primary key default gen_random_uuid(),
  site_id       uuid not null references sites(id) on delete cascade,
  status        text not null default 'open',
  -- open | confirmed | fixing | awaiting_approval | approved | live
  -- | resolved | not_fixable | gave_up
  kind          text,          -- code | infra | payment_provider | bot_block | unknown
  summary       text,
  first_check_id bigint references checks(id),
  opened_at     timestamptz not null default now(),
  confirmed_at  timestamptz,
  resolved_at   timestamptz,
  orders_lost_estimate numeric(10,2) not null default 0,
  auto_undo_used bool not null default false
);
create index if not exists incidents_site_open on incidents (site_id, status);

-- One row per attempt at fixing an incident (cap: MAX_FIX_ATTEMPTS).
create table if not exists fix_attempts (
  id           uuid primary key default gen_random_uuid(),
  incident_id  uuid not null references incidents(id) on delete cascade,
  attempt_no   int not null,
  status       text not null default 'running',
  -- running | gate_failed | awaiting_approval | approved | live
  -- | rolled_back | failed
  cause        text,
  explanation  text,
  branch       text,
  pr_number    int,
  preview_url  text,
  diff         text,
  edits        jsonb,
  gate_result  jsonb,
  ai_ms        int not null default 0,
  total_ms     int not null default 0,
  cost_usd     numeric(10,6) not null default 0,
  baseline_usd numeric(10,6) not null default 0,
  created_at   timestamptz not null default now(),
  unique (incident_id, attempt_no)
);

-- Every model call, for the cost panel and the savings number.
create table if not exists model_calls (
  id              bigserial primary key,
  fix_attempt_id  uuid references fix_attempts(id) on delete cascade,
  incident_id     uuid references incidents(id) on delete cascade,
  step            text not null,          -- triage | diagnose | patch | explain
  requested_model text not null,
  served_model    text,                   -- what Nexus Auto actually picked
  prompt_tokens   int not null default 0,
  cached_tokens   int not null default 0,
  completion_tokens int not null default 0,
  latency_ms      int not null default 0,
  cost_usd        numeric(10,6) not null default 0,
  baseline_usd    numeric(10,6) not null default 0,
  replayed        bool not null default false,
  created_at      timestamptz not null default now()
);
create index if not exists model_calls_attempt on model_calls (fix_attempt_id);
-- for databases created before replay mode existed
alter table model_calls add column if not exists replayed bool not null default false;

create table if not exists deployments (
  id              bigserial primary key,
  fix_attempt_id  uuid references fix_attempts(id) on delete cascade,
  kind            text not null,          -- preview | production | rollback
  vercel_id       text,
  url             text,
  state           text,
  created_at      timestamptz not null default now()
);

-- Error feed, orders-lost counter and guards (Dec 15). Safe to re-run on a
-- database made by the schema above.

-- Per-site order rate for the orders-lost counter. 12 an hour is the demo
-- shop's rate; a real site sets its own.
alter table sites add column if not exists orders_per_hour numeric(8,2) not null default 12;

-- Every failed check belongs to the incident it was part of, so the feed can
-- show each failure under its incident.
alter table checks add column if not exists incident_id uuid references incidents(id) on delete set null;
create index if not exists checks_incident on checks (incident_id);

alter table incidents add column if not exists failed_step    text;
alter table incidents add column if not exists last_error     text;
alter table incidents add column if not exists fail_count     int not null default 0;
alter table incidents add column if not exists last_failed_at timestamptz;
-- Same failing step + same error shape = same problem, across incidents.
-- The 3-tries guard counts attempts per problem, not per incident.
alter table incidents add column if not exists problem_key    text;
-- Why Fixloop stopped on its own:
-- daily_spend_cap | tries_used | approval_timeout | null.
alter table incidents add column if not exists stop_reason    text;
-- The error as the problem key saw it, so a key that lumped two different
-- breaks together can be seen rather than guessed at.
alter table incidents add column if not exists problem_note   text;
create index if not exists incidents_problem on incidents (site_id, problem_key, opened_at desc);
