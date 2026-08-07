-- 0024_act_audits
-- The audit register: AUD-### codes from a sequence, status settable only by
-- workflow functions (guard trigger), every direct auditor edit logged.

create sequence public.act_audit_code_seq;

create table public.act_audits (
  id              uuid primary key default gen_random_uuid(),
  audit_code      text unique,
  plant_id        text not null references public.tc_plants(plant_id),
  audit_type      text not null check (audit_type in ('internal','external')),
  external_body   text,
  standard        text not null default 'ISO 14001',
  scheduled_start date not null,
  scheduled_end   date,
  lead_auditor    uuid references auth.users(id) on delete set null,
  scope           text,
  status          text not null default 'planned'
                  check (status in ('planned','in_progress','conducted','issued','postponed','cancelled')),
  status_reason   text,
  issued_at       timestamptz,
  created_by      uuid default auth.uid() references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint act_audits_external_body_only_external
    check (audit_type = 'external' or external_body is null),
  constraint act_audits_date_order
    check (scheduled_end is null or scheduled_end >= scheduled_start)
);
comment on table public.act_audits is 'One row per internal/external ISO 14001 audit. Status moves only through act_set_audit_status / act_issue_audit.';

alter table public.act_audits enable row level security;
revoke all on public.act_audits from anon;

create index act_audits_plant_idx on public.act_audits (plant_id);
create index act_audits_status_idx on public.act_audits (status);

-- BEFORE INSERT: assign the code (never user-entered — provided values are
-- overwritten), and outside workflow functions force the entry status.
create or replace function public.act_audits_before_insert()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_n bigint;
begin
  -- non-truncating pad: lpad() would cut '1000' to '100' — codes must widen
  -- past 999 naturally
  v_n := nextval('public.act_audit_code_seq');
  new.audit_code := 'AUD-' || lpad(v_n::text, greatest(3, length(v_n::text)), '0');
  if current_setting('act.workflow', true) is distinct from 'on' then
    new.status := 'planned';
    new.status_reason := null;
    new.issued_at := null;
  end if;
  return new;
end;
$$;

create trigger act_audits_010_before_insert
  before insert on public.act_audits
  for each row execute function public.act_audits_before_insert();

-- BEFORE UPDATE: identity fields immutable; status/issued_at only via
-- workflow functions.
create or replace function public.act_audits_guard_update()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.id := old.id;
  new.audit_code := old.audit_code;
  -- revert edits, but let the auth.users ON DELETE SET NULL cascade through
  if new.created_by is not null then
    new.created_by := old.created_by;
  end if;
  new.created_at := old.created_at;
  if current_setting('act.workflow', true) is distinct from 'on' then
    if new.status is distinct from old.status then
      raise exception 'audit status changes only through the act_ workflow functions';
    end if;
    new.status_reason := old.status_reason;
    new.issued_at := old.issued_at;
  end if;
  return new;
end;
$$;

create trigger act_audits_020_guard_update
  before update on public.act_audits
  for each row execute function public.act_audits_guard_update();

create trigger act_audits_030_touch_updated
  before update on public.act_audits
  for each row execute function public.act_touch_updated_at();

create trigger act_audits_log_override
  after update on public.act_audits
  for each row execute function public.act_log_override('audit');

-- RLS: reps read their own plant; auditors/admin read and write everything
-- (status excepted, via the guard above). No delete for anyone.
create policy act_audits_rep_select on public.act_audits
  for select to authenticated
  using (act_private.auth_act_manages_plant(plant_id));

create policy act_audits_auditor_select on public.act_audits
  for select to authenticated
  using (act_private.auth_act_is_auditor());

create policy act_audits_auditor_insert on public.act_audits
  for insert to authenticated
  with check (act_private.auth_act_is_auditor());

create policy act_audits_auditor_update on public.act_audits
  for update to authenticated
  using (act_private.auth_act_is_auditor())
  with check (act_private.auth_act_is_auditor());

-- ---------------------------------------------------------------------------
-- act_audit_files — audit report + annexes (metadata; objects live in act-files)
-- ---------------------------------------------------------------------------
create table public.act_audit_files (
  id          uuid primary key default gen_random_uuid(),
  audit_id    uuid not null references public.act_audits(id) on delete cascade,
  file_path   text not null,
  file_name   text not null,
  uploaded_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  -- a metadata row may only point inside its own parent's storage prefix
  constraint act_audit_files_path_matches_parent
    check (file_path like 'audits/' || audit_id::text || '/%')
);

alter table public.act_audit_files enable row level security;
revoke all on public.act_audit_files from anon;

create index act_audit_files_audit_idx on public.act_audit_files (audit_id);

create policy act_audit_files_rep_select on public.act_audit_files
  for select to authenticated
  using (exists (
    select 1 from public.act_audits a
    where a.id = audit_id and act_private.auth_act_manages_plant(a.plant_id)
  ));

create policy act_audit_files_auditor_select on public.act_audit_files
  for select to authenticated
  using (act_private.auth_act_is_auditor());

create policy act_audit_files_auditor_insert on public.act_audit_files
  for insert to authenticated
  with check (act_private.auth_act_is_auditor() and uploaded_by = auth.uid());

create policy act_audit_files_admin_delete on public.act_audit_files
  for delete to authenticated
  using (act_private.auth_act_is_admin());
