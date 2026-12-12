-- Weekly usage report ledger. One row per ISO week.
-- A unique report_key is the claim: n8n retries hit the constraint and do not send again.
-- RLS on, no policies. The backend uses the service role, which bypasses RLS.
-- anon and authenticated are revoked so the Data API cannot read the row.

create table if not exists public.usage_reports (
  id uuid primary key default gen_random_uuid(),
  report_key text not null unique,
  status text not null default 'building' check (status in ('building', 'sent', 'failed')),
  metrics jsonb,
  error jsonb,
  sendgrid_message_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

alter table public.usage_reports enable row level security;

revoke all on table public.usage_reports from anon, authenticated, public;
grant select, insert, update, delete on table public.usage_reports to service_role;

notify pgrst, 'reload schema';
