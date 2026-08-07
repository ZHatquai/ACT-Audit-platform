-- 0025_act_findings
-- Findings per audit. Entered by auditors while the audit is `conducted`;
-- issuing locks them (post-issue edits are logged overrides). Reps see
-- findings only once the audit is issued.

create table public.act_findings (
  id             uuid primary key default gen_random_uuid(),
  audit_id       uuid not null references public.act_audits(id) on delete cascade,
  finding_no     integer,
  classification text not null check (classification in ('major_nc','minor_nc','observation','recommendation')),
  requires_capa  boolean not null default false,
  clause         text,
  area_id        uuid references public.act_areas(id),
  title          text not null check (btrim(title) <> ''),
  description    text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (audit_id, finding_no)
);
comment on table public.act_findings is
  'One row per audit finding. requires_capa is rule-normalized: major/minor always true, recommendation always false, observation = auditor toggle.';

alter table public.act_findings enable row level security;
revoke all on public.act_findings from anon;

create index act_findings_audit_idx on public.act_findings (audit_id);
create index act_findings_area_idx on public.act_findings (area_id);

-- BEFORE INSERT: per-audit finding number in entry order + requires_capa rule.
-- Locks the parent audit row first: this serializes concurrent finding entry
-- (no duplicate finding_no) AND conflicts with act_issue_audit's FOR UPDATE,
-- so a finding can never slip into an audit mid-issue; the status is
-- re-checked after the lock is granted.
create or replace function public.act_findings_before_insert()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_audit_status text;
begin
  select status into v_audit_status
  from public.act_audits where id = new.audit_id for update;
  if current_setting('act.workflow', true) is distinct from 'on'
     and v_audit_status is distinct from 'conducted' then
    raise exception 'findings can be added only while the audit is conducted (current status: %)', v_audit_status;
  end if;
  new.finding_no := coalesce(
    (select max(finding_no) from public.act_findings where audit_id = new.audit_id), 0
  ) + 1;
  if new.classification in ('major_nc','minor_nc') then
    new.requires_capa := true;
  elsif new.classification = 'recommendation' then
    new.requires_capa := false;
  end if;
  return new;
end;
$$;

create trigger act_findings_010_before_insert
  before insert on public.act_findings
  for each row execute function public.act_findings_before_insert();

-- BEFORE UPDATE: identity immutable; requires_capa rule re-applied.
create or replace function public.act_findings_guard_update()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.id := old.id;
  new.audit_id := old.audit_id;
  new.finding_no := old.finding_no;
  new.created_at := old.created_at;
  if new.classification in ('major_nc','minor_nc') then
    new.requires_capa := true;
  elsif new.classification = 'recommendation' then
    new.requires_capa := false;
  end if;
  return new;
end;
$$;

create trigger act_findings_020_guard_update
  before update on public.act_findings
  for each row execute function public.act_findings_guard_update();

create trigger act_findings_030_touch_updated
  before update on public.act_findings
  for each row execute function public.act_touch_updated_at();

create trigger act_findings_log_override
  after update on public.act_findings
  for each row execute function public.act_log_override('finding');

-- RLS
create policy act_findings_rep_select on public.act_findings
  for select to authenticated
  using (exists (
    select 1 from public.act_audits a
    where a.id = audit_id and a.status = 'issued'
      and act_private.auth_act_manages_plant(a.plant_id)
  ));

create policy act_findings_auditor_select on public.act_findings
  for select to authenticated
  using (act_private.auth_act_is_auditor());

-- New findings only while the parent audit is `conducted` — after issue the
-- finding set is locked (an issued audit already spawned its CAPAs).
create policy act_findings_auditor_insert on public.act_findings
  for insert to authenticated
  with check (
    act_private.auth_act_is_auditor()
    and exists (select 1 from public.act_audits a where a.id = audit_id and a.status = 'conducted')
  );

-- Updates stay possible for auditors at any time; after issue they are
-- overrides and land in the change log automatically.
create policy act_findings_auditor_update on public.act_findings
  for update to authenticated
  using (act_private.auth_act_is_auditor())
  with check (act_private.auth_act_is_auditor());

-- ---------------------------------------------------------------------------
-- act_finding_files — optional evidence on findings
-- ---------------------------------------------------------------------------
create table public.act_finding_files (
  id          uuid primary key default gen_random_uuid(),
  finding_id  uuid not null references public.act_findings(id) on delete cascade,
  file_path   text not null,
  file_name   text not null,
  uploaded_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint act_finding_files_path_matches_parent
    check (file_path like 'findings/' || finding_id::text || '/%')
);

alter table public.act_finding_files enable row level security;
revoke all on public.act_finding_files from anon;

create index act_finding_files_finding_idx on public.act_finding_files (finding_id);

create policy act_finding_files_rep_select on public.act_finding_files
  for select to authenticated
  using (exists (
    select 1
    from public.act_findings f
    join public.act_audits a on a.id = f.audit_id
    where f.id = finding_id and a.status = 'issued'
      and act_private.auth_act_manages_plant(a.plant_id)
  ));

create policy act_finding_files_auditor_select on public.act_finding_files
  for select to authenticated
  using (act_private.auth_act_is_auditor());

create policy act_finding_files_auditor_insert on public.act_finding_files
  for insert to authenticated
  with check (act_private.auth_act_is_auditor() and uploaded_by = auth.uid());

create policy act_finding_files_admin_delete on public.act_finding_files
  for delete to authenticated
  using (act_private.auth_act_is_admin());
