-- 0023_act_areas_and_logs
-- Areas master list, the immutable change log, the notification log, and the
-- shared trigger helpers every later act_ table uses.

-- ---------------------------------------------------------------------------
-- Generic updated_at toucher (mirrors dr_set_updated_at)
-- ---------------------------------------------------------------------------
create or replace function public.act_touch_updated_at()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Immutability guard — attached to act_comments / act_change_log /
-- act_notification_log. Blocks UPDATE and DELETE for everyone, including the
-- service role. History is history.
-- ---------------------------------------------------------------------------
create or replace function public.act_block_mutation()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception '% rows are immutable', tg_table_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- act_change_log — the override/audit trail. Written only by SECURITY DEFINER
-- workflow functions and audit triggers; immutable; readable by auditors/admin.
-- ---------------------------------------------------------------------------
create table public.act_change_log (
  id          uuid primary key default gen_random_uuid(),
  entity_type text not null,
  entity_id   uuid not null,
  event       text not null,
  -- plain uuid, deliberately NOT an auth.users FK: the log is immutable, and
  -- an ON DELETE SET NULL cascade would be blocked by the immutability
  -- trigger, making auth users undeletable project-wide. Historical
  -- attribution keeps the uuid; display resolves via act_user_email.
  actor       uuid default auth.uid(),
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
comment on table public.act_change_log is
  'ACT audit trail: every status transition, override edit (with field diff), extension decision. Insert via workflow functions / audit triggers only. Immutable.';

alter table public.act_change_log enable row level security;
revoke all on public.act_change_log from anon;
revoke insert, update, delete on public.act_change_log from authenticated;

create index act_change_log_entity_idx on public.act_change_log (entity_type, entity_id);
create index act_change_log_created_idx on public.act_change_log (created_at desc);

create policy act_change_log_auditor_select on public.act_change_log
  for select to authenticated
  using (act_private.auth_act_is_auditor());
-- no insert/update/delete policies: definer functions write as owner

create trigger act_change_log_immutable
  before update or delete on public.act_change_log
  for each row execute function public.act_block_mutation();

-- Central writer used by workflow functions and audit triggers.
create or replace function act_private.log_event(
  p_entity_type text, p_entity_id uuid, p_event text, p_details jsonb default '{}'::jsonb
) returns void language sql security definer
set search_path = public, pg_temp
as $$
  insert into public.act_change_log (entity_type, entity_id, event, actor, details)
  values (p_entity_type, p_entity_id, p_event, auth.uid(), coalesce(p_details, '{}'::jsonb));
$$;

-- No grants at all: every caller is a SECURITY DEFINER function running as
-- the owner, which needs none. Nothing else may forge log rows.
revoke all on function act_private.log_event(text, uuid, text, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Override audit trigger — AFTER UPDATE on act_audits / act_findings /
-- act_capas / act_actions. When a change did NOT go through a workflow
-- function (no act.workflow flag) and the actor is an auditor/admin, the
-- field diff lands here automatically. Rep edits in their legitimate draft
-- windows are not overrides and are not logged.
-- ---------------------------------------------------------------------------
create or replace function public.act_log_override()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
  v_diff jsonb := '{}'::jsonb;
  v_key text;
begin
  if current_setting('act.workflow', true) = 'on' then return null; end if;
  if not act_private.auth_act_is_auditor() then return null; end if;
  for v_key in select jsonb_object_keys(v_new) loop
    if v_key not in ('updated_at') and (v_old -> v_key) is distinct from (v_new -> v_key) then
      v_diff := v_diff || jsonb_build_object(v_key, jsonb_build_object('old', v_old -> v_key, 'new', v_new -> v_key));
    end if;
  end loop;
  if v_diff = '{}'::jsonb then return null; end if;
  insert into public.act_change_log (entity_type, entity_id, event, actor, details)
  values (tg_argv[0], new.id, 'override_edit', auth.uid(), v_diff);
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- act_notification_log — idempotency + record of sent emails.
-- Written by the Edge Functions only (service role); readable by the admin.
-- ---------------------------------------------------------------------------
create table public.act_notification_log (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null,
  entity_id       uuid,
  recipient_email text not null,
  sent_at         timestamptz not null default now()
);
comment on table public.act_notification_log is
  'Record of every ACT email send; the Edge Functions consult it before sending so nothing goes out twice. Insert by Edge Functions (service role) only. Immutable.';

alter table public.act_notification_log enable row level security;
revoke all on public.act_notification_log from anon;
revoke insert, update, delete on public.act_notification_log from authenticated;

-- UNIQUE: the idempotency contract lives in the database, not just in the
-- Edge Functions' check-then-insert. Kinds carry their occurrence
-- discriminator (due date, updated_at, reopen count, ISO week), so a
-- legitimate repeat is a distinct kind and a true duplicate collides.
create unique index act_notification_log_dedupe_idx
  on public.act_notification_log (kind, coalesce(entity_id, '00000000-0000-0000-0000-000000000000'::uuid), recipient_email);

create policy act_notification_log_admin_select on public.act_notification_log
  for select to authenticated
  using (act_private.auth_act_is_admin());
-- no insert policy: the service role bypasses RLS

create trigger act_notification_log_immutable
  before update or delete on public.act_notification_log
  for each row execute function public.act_block_mutation();

-- ---------------------------------------------------------------------------
-- act_areas — shared area/department list. Deactivate, never delete.
-- ---------------------------------------------------------------------------
create table public.act_areas (
  id         uuid primary key default gen_random_uuid(),
  name       text not null unique,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
comment on table public.act_areas is 'Area/department list for findings and CAPAs. Admin-managed; deactivate instead of delete so history keeps its labels.';

alter table public.act_areas enable row level security;
revoke all on public.act_areas from anon;

create policy act_areas_member_select on public.act_areas
  for select to authenticated
  using (act_private.auth_act_role() is not null);

create policy act_areas_admin_insert on public.act_areas
  for insert to authenticated
  with check (act_private.auth_act_is_admin());

create policy act_areas_admin_update on public.act_areas
  for update to authenticated
  using (act_private.auth_act_is_admin())
  with check (act_private.auth_act_is_admin());
-- no delete policy, ever

insert into public.act_areas (name) values
  ('Production'),
  ('Warehouse & Logistics'),
  ('Utilities & Energy'),
  ('Wastewater'),
  ('Waste Management'),
  ('Laboratories'),
  ('Maintenance'),
  ('Offices'),
  ('Outdoor Areas'),
  ('Other');
