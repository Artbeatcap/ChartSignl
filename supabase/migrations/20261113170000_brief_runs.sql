-- Inputs for each morning/close brief, kept so a send can be replayed after a redeploy.
create table if not exists public.brief_runs (
  as_of date not null,
  edition text not null,
  captured_at timestamptz not null default now(),
  payload jsonb not null,
  primary key (as_of, edition)
);

alter table public.brief_runs enable row level security;
revoke all on public.brief_runs from anon, authenticated;
grant select, insert, update, delete on public.brief_runs to service_role;
