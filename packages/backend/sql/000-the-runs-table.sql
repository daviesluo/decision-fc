-- Decision FC — the table every other file here assumes.
--
-- `bg_runs` was made by hand before this directory existed, so 001 began by
-- putting an index on a table nothing in the repository created. This is that
-- table, written down from the live database on 2026-12-22, in the shape it had
-- before 001. On the live project it changes nothing. On an empty one it is
-- what makes 000 to 005, run in order, a complete database.
--
-- Two things are not SQL and have to be made by hand on a new project: a public
-- storage bucket called `edge-code`, which holds the engine the score function
-- replays with, and the function's own secrets (`docs/deploy.md`).

create table if not exists public.bg_runs (
  id                uuid        primary key default gen_random_uuid(),
  created_at        timestamptz not null default now(),
  seed              text        not null,
  pace              text        not null,
  -- Nationality, position and type. Rows from before 2026-12-22 also hold the
  -- name, shirt number and foot the client used to send.
  identity          jsonb       not null,
  decisions         text[]      not null,
  -- Which engine scored it: the first twelve characters of the bundle's hash.
  engine            text        not null default 'v1',
  -- One career, one row. See `runKey` in packages/backend/edge/handler.ts.
  run_hash          text        not null unique,
  legacy_score      integer     not null check (legacy_score >= 0),
  gross_earnings    bigint      not null check (gross_earnings >= 0),
  transfer_fees     bigint      not null check (transfer_fees >= 0),
  peak_overall      integer     not null,
  ending_id         text        not null,
  country_id        text        not null,
  seasons           integer     not null,
  verified          boolean     not null default true,
  peak_market_value bigint      not null default 0
);

create index if not exists bg_runs_legacy_idx            on public.bg_runs (legacy_score desc);
create index if not exists bg_runs_earnings_idx          on public.bg_runs (gross_earnings desc);
create index if not exists bg_runs_fees_idx              on public.bg_runs (transfer_fees desc);
create index if not exists bg_runs_peak_market_value_idx on public.bg_runs (peak_market_value desc);

-- The same posture as everything after it: nobody reaches it through the API
-- except the service role. The grant is written out because a new table in this
-- project no longer comes with any.
alter table public.bg_runs enable row level security;
revoke all on table public.bg_runs from public, anon, authenticated;
grant select, insert, update, delete on table public.bg_runs to service_role;
