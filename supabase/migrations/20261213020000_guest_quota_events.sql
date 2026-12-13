-- Aggregate guest quota instrumentation. No raw IPs, cookies, emails, or tokens.
create table if not exists public.guest_quota_events (
  id uuid primary key default gen_random_uuid(),
  event_type text not null check (
    event_type in ('success', 'quota_match', 'blocked_analyze', 'locked_cta')
  ),
  -- For quota_match / success: cookie | ip | both | none
  match_kind text null check (
    match_kind is null or match_kind in ('cookie', 'ip', 'both', 'none')
  ),
  created_at timestamptz not null default now()
);

create index if not exists guest_quota_events_created_at_idx
  on public.guest_quota_events (created_at desc);
create index if not exists guest_quota_events_type_created_idx
  on public.guest_quota_events (event_type, created_at desc);

alter table public.guest_quota_events enable row level security;

revoke all on public.guest_quota_events from anon, authenticated;
grant select, insert on public.guest_quota_events to service_role;
