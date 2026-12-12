-- Migration: shield_audit_log
--
-- One row per Prompt Shield scan. Records the tenant, the decision, and the
-- kinds of identifier found with their counts. A row never holds the scanned
-- text, an original value, or a token.
--
-- Append-only: row level security is on and there is no client policy, so
-- only the service role can insert. Update and delete are refused for every
-- role by trigger, the service role included.

create table if not exists public.shield_audit_log (
  id                      uuid        primary key default gen_random_uuid(),
  tenant_id               text        not null,
  action                  text        not null check (action in ('CLEAN', 'TOKENIZED', 'BLOCKED')),
  risk_level              text        not null,
  risk_score              integer     not null default 0,
  categories              jsonb       not null default '{}'::jsonb,
  term_count              integer     not null default 0,
  dictionary_fingerprint  text,
  input_chars             integer     not null default 0,
  shield_version          text        not null,
  ip                      text,
  user_agent              text,
  created_at              timestamptz not null default now()
);

create index if not exists shield_audit_log_tenant_idx
  on public.shield_audit_log (tenant_id, created_at desc);

alter table public.shield_audit_log enable row level security;

-- No policies on purpose. Clients cannot read or write. The service role
-- bypasses row level security for inserts and for reads by the tenant's admin tools.

create or replace function public.shield_audit_log_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'shield_audit_log is append-only';
end;
$$;

drop trigger if exists shield_audit_log_no_update on public.shield_audit_log;
create trigger shield_audit_log_no_update
  before update or delete on public.shield_audit_log
  for each row execute function public.shield_audit_log_immutable();
