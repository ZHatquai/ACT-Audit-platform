-- 0026_act_capas_actions_comments
-- The CAPA core: act_capas, act_actions, act_action_files,
-- act_extension_requests, act_comments. Statuses move only through the
-- workflow functions (0027); guard triggers enforce the field-level locks RLS
-- cannot express (post-approval reps touch progress_notes only).

-- ---------------------------------------------------------------------------
-- act_capas
-- ---------------------------------------------------------------------------
create sequence public.act_capa_code_seq;

create table public.act_capas (
  id                       uuid primary key default gen_random_uuid(),
  capa_code                text unique,
  plant_id                 text not null references public.tc_plants(plant_id),
  finding_id               uuid unique references public.act_findings(id),
  source                   text not null check (source in
                             ('internal_audit','external_audit','authority_inspection','incident','management_review','other')),
  origin_reference         text,
  area_id                  uuid references public.act_areas(id),
  title                    text not null check (btrim(title) <> ''),
  problem_description      text,
  priority                 text not null check (priority in ('high','medium','low')),
  responsible_auditor      uuid references auth.users(id) on delete set null,
  root_cause               text,
  status                   text not null default 'awaiting_plan' check (status in
                             ('awaiting_plan','plan_submitted','in_progress','effectiveness_check','closed')),
  plan_due_date            date,
  effectiveness_check_date date,
  effectiveness_result     text check (effectiveness_result in ('passed','failed')),
  reopen_count             integer not null default 0,
  entry_mode               text not null default 'assigned' check (entry_mode in ('assigned','auditor_entered')),
  created_by               uuid default auth.uid() references auth.users(id) on delete set null,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  closed_at                timestamptz
);
comment on table public.act_capas is
  'One row per CAPA, audit-born (finding_id set, one per finding) or standalone. Status moves only through the act_ workflow functions.';

alter table public.act_capas enable row level security;
revoke all on public.act_capas from anon;

create index act_capas_plant_idx on public.act_capas (plant_id);
create index act_capas_status_idx on public.act_capas (status);
create index act_capas_responsible_idx on public.act_capas (responsible_auditor);

create or replace function public.act_capas_before_insert()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_n bigint;
begin
  -- non-truncating pad: lpad() would cut '1000' to '100'
  v_n := nextval('public.act_capa_code_seq');
  new.capa_code := 'CAPA-' || lpad(v_n::text, greatest(3, length(v_n::text)), '0');
  if current_setting('act.workflow', true) is distinct from 'on' then
    new.status := 'awaiting_plan';
    new.entry_mode := 'assigned';
    new.reopen_count := 0;
    new.effectiveness_check_date := null;
    new.effectiveness_result := null;
    new.closed_at := null;
    -- plan_due_date is auditor-owned: reps always get the +14 default,
    -- auditors may set it at creation
    if new.plan_due_date is null or act_private.auth_act_role() = 'plant_ehs_rep' then
      new.plan_due_date := current_date + 14;
    end if;
  end if;
  return new;
end;
$$;

create trigger act_capas_010_before_insert
  before insert on public.act_capas
  for each row execute function public.act_capas_before_insert();

-- Direct inserts (rep Mode A, auditor Mode A) get their creation log row here;
-- workflow functions log their own richer events and set the flag.
create or replace function public.act_capas_after_insert()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if current_setting('act.workflow', true) is distinct from 'on' then
    insert into public.act_change_log (entity_type, entity_id, event, actor, details)
    values ('capa', new.id, 'capa_created', auth.uid(),
            jsonb_build_object('capa_code', new.capa_code, 'plant_id', new.plant_id,
                               'source', new.source, 'entry_mode', new.entry_mode));
  end if;
  return null;
end;
$$;

create trigger act_capas_040_after_insert
  after insert on public.act_capas
  for each row execute function public.act_capas_after_insert();

-- BEFORE UPDATE guard:
--  * identity fields immutable for everyone
--  * status + lifecycle fields only via workflow functions
--  * reps: only while awaiting_plan, and only the drafting fields
create or replace function public.act_capas_guard_update()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_role text;
begin
  new.id := old.id;
  new.capa_code := old.capa_code;
  new.finding_id := old.finding_id;
  new.entry_mode := old.entry_mode;
  -- revert edits, but let the auth.users ON DELETE SET NULL cascade through
  if new.created_by is not null then
    new.created_by := old.created_by;
  end if;
  new.created_at := old.created_at;

  if current_setting('act.workflow', true) = 'on' then
    return new;
  end if;

  if new.status is distinct from old.status then
    raise exception 'CAPA status changes only through the act_ workflow functions';
  end if;
  new.reopen_count := old.reopen_count;
  new.closed_at := old.closed_at;
  new.effectiveness_result := old.effectiveness_result;
  new.effectiveness_check_date := old.effectiveness_check_date;

  v_role := act_private.auth_act_role();
  if v_role = 'plant_ehs_rep' then
    if old.status <> 'awaiting_plan' then
      raise exception 'the plan is locked — request an extension or contact the auditor';
    end if;
    -- drafting fields only
    if new.plant_id is distinct from old.plant_id
       or new.source is distinct from old.source
       or new.priority is distinct from old.priority
       or new.responsible_auditor is distinct from old.responsible_auditor
       or new.plan_due_date is distinct from old.plan_due_date then
      raise exception 'this field can only be changed by an auditor';
    end if;
  end if;
  return new;
end;
$$;

create trigger act_capas_020_guard_update
  before update on public.act_capas
  for each row execute function public.act_capas_guard_update();

create trigger act_capas_030_touch_updated
  before update on public.act_capas
  for each row execute function public.act_touch_updated_at();

create trigger act_capas_log_override
  after update on public.act_capas
  for each row execute function public.act_log_override('capa');

-- RLS
create policy act_capas_rep_select on public.act_capas
  for select to authenticated
  using (act_private.auth_act_manages_plant(plant_id));

create policy act_capas_auditor_select on public.act_capas
  for select to authenticated
  using (act_private.auth_act_is_auditor());

-- Reps create standalone CAPAs for their own plant only (Mode A): no finding
-- link, forced awaiting_plan, no responsible auditor until an auditor takes it.
create policy act_capas_rep_insert on public.act_capas
  for insert to authenticated
  with check (
    act_private.auth_act_manages_plant(plant_id)
    and finding_id is null
    and status = 'awaiting_plan'
    and entry_mode = 'assigned'
    and responsible_auditor is null
    and created_by = auth.uid()
  );

create policy act_capas_auditor_insert on public.act_capas
  for insert to authenticated
  with check (act_private.auth_act_is_auditor());

create policy act_capas_rep_update on public.act_capas
  for update to authenticated
  using (act_private.auth_act_manages_plant(plant_id) and status = 'awaiting_plan')
  with check (act_private.auth_act_manages_plant(plant_id) and status = 'awaiting_plan');

create policy act_capas_auditor_update on public.act_capas
  for update to authenticated
  using (act_private.auth_act_is_auditor())
  with check (act_private.auth_act_is_auditor());

-- ---------------------------------------------------------------------------
-- act_actions
-- ---------------------------------------------------------------------------
create table public.act_actions (
  id                     uuid primary key default gen_random_uuid(),
  capa_id                uuid not null references public.act_capas(id) on delete cascade,
  action_no              integer,
  description            text not null check (btrim(description) <> ''),
  responsible_person     text not null check (btrim(responsible_person) <> ''),
  due_date               date not null,
  status                 text not null default 'draft' check (status in ('draft','in_progress','done','verified')),
  progress_notes         text,
  done_at                timestamptz,
  verified_at            timestamptz,
  verified_by            uuid references auth.users(id) on delete set null,
  last_rejection_comment text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  unique (capa_id, action_no)
);
comment on table public.act_actions is
  'Action items under a CAPA. done/verified only via workflow functions; after plan approval reps may edit progress_notes only (guard trigger); due dates change only via approved extensions or logged auditor edits.';

alter table public.act_actions enable row level security;
revoke all on public.act_actions from anon;

create index act_actions_capa_idx on public.act_actions (capa_id);
create index act_actions_status_idx on public.act_actions (status);
create index act_actions_due_idx on public.act_actions (due_date);

create or replace function public.act_actions_before_insert()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_capa_status text;
begin
  -- lock the parent CAPA row: serializes concurrent inserts (action numbers
  -- never collide) and closes the race against a concurrent plan approval —
  -- the status is re-checked after the lock is granted, which the INSERT
  -- policies alone cannot do under READ COMMITTED
  select status into v_capa_status
  from public.act_capas where id = new.capa_id for update;
  if current_setting('act.workflow', true) is distinct from 'on' then
    if act_private.auth_act_role() = 'plant_ehs_rep' then
      if v_capa_status is distinct from 'awaiting_plan' then
        raise exception 'actions can be added only while the CAPA is awaiting a plan';
      end if;
    elsif v_capa_status not in ('awaiting_plan','plan_submitted') then
      raise exception 'actions can be added only while the plan is open (current status: %)', v_capa_status;
    end if;
  end if;
  new.action_no := coalesce(
    (select max(action_no) from public.act_actions where capa_id = new.capa_id), 0
  ) + 1;
  if current_setting('act.workflow', true) is distinct from 'on' then
    new.status := 'draft';
    new.done_at := null;
    new.verified_at := null;
    new.verified_by := null;
    new.last_rejection_comment := null;
  end if;
  return new;
end;
$$;

create trigger act_actions_010_before_insert
  before insert on public.act_actions
  for each row execute function public.act_actions_before_insert();

create or replace function public.act_actions_guard_update()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_role text;
  v_capa_status text;
begin
  new.id := old.id;
  new.capa_id := old.capa_id;
  new.action_no := old.action_no;
  new.created_at := old.created_at;

  if current_setting('act.workflow', true) = 'on' then
    return new;
  end if;

  if new.status is distinct from old.status then
    raise exception 'action status changes only through the act_ workflow functions';
  end if;
  new.done_at := old.done_at;
  new.verified_at := old.verified_at;
  -- revert edits, but let the auth.users ON DELETE SET NULL cascade through
  if new.verified_by is not null then
    new.verified_by := old.verified_by;
  end if;
  new.last_rejection_comment := old.last_rejection_comment;

  v_role := act_private.auth_act_role();
  if v_role = 'plant_ehs_rep' then
    select status into v_capa_status from public.act_capas where id = old.capa_id;
    if v_capa_status = 'awaiting_plan' and old.status = 'draft' then
      null; -- full drafting edit: description, responsible_person, due_date, progress_notes
    elsif v_capa_status = 'in_progress' and old.status = 'in_progress' then
      if new.description is distinct from old.description
         or new.responsible_person is distinct from old.responsible_person
         or new.due_date is distinct from old.due_date then
        raise exception 'after approval only progress notes are editable — due dates change via extension requests';
      end if;
    else
      raise exception 'this action is locked';
    end if;
  end if;
  return new;
end;
$$;

create trigger act_actions_020_guard_update
  before update on public.act_actions
  for each row execute function public.act_actions_guard_update();

create trigger act_actions_030_touch_updated
  before update on public.act_actions
  for each row execute function public.act_touch_updated_at();

create trigger act_actions_log_override
  after update on public.act_actions
  for each row execute function public.act_log_override('action');

-- RLS
create policy act_actions_rep_select on public.act_actions
  for select to authenticated
  using (exists (
    select 1 from public.act_capas c
    where c.id = capa_id and act_private.auth_act_manages_plant(c.plant_id)
  ));

create policy act_actions_auditor_select on public.act_actions
  for select to authenticated
  using (act_private.auth_act_is_auditor());

create policy act_actions_rep_insert on public.act_actions
  for insert to authenticated
  with check (exists (
    select 1 from public.act_capas c
    where c.id = capa_id and c.status = 'awaiting_plan'
      and act_private.auth_act_manages_plant(c.plant_id)
  ));

-- Auditor inserts only while the plan is open: an action added later would be
-- a permanently stuck draft (act_approve_plan activates drafts only from
-- plan_submitted). Mode B backfill goes through act_enter_approved_capa,
-- which runs as the definer owner and is unaffected by this policy.
create policy act_actions_auditor_insert on public.act_actions
  for insert to authenticated
  with check (
    act_private.auth_act_is_auditor()
    and exists (
      select 1 from public.act_capas c
      where c.id = capa_id and c.status in ('awaiting_plan','plan_submitted')
    )
  );

create policy act_actions_rep_update on public.act_actions
  for update to authenticated
  using (exists (
    select 1 from public.act_capas c
    where c.id = capa_id and act_private.auth_act_manages_plant(c.plant_id)
  ))
  with check (exists (
    select 1 from public.act_capas c
    where c.id = capa_id and act_private.auth_act_manages_plant(c.plant_id)
  ));

create policy act_actions_auditor_update on public.act_actions
  for update to authenticated
  using (act_private.auth_act_is_auditor())
  with check (act_private.auth_act_is_auditor());

-- Reps may remove their own draft actions while the plan is still open.
create policy act_actions_rep_delete on public.act_actions
  for delete to authenticated
  using (
    status = 'draft'
    and exists (
      select 1 from public.act_capas c
      where c.id = capa_id and c.status = 'awaiting_plan'
        and act_private.auth_act_manages_plant(c.plant_id)
    )
  );

-- ---------------------------------------------------------------------------
-- act_action_files — evidence uploads (metadata; objects live in act-files)
-- ---------------------------------------------------------------------------
create table public.act_action_files (
  id          uuid primary key default gen_random_uuid(),
  action_id   uuid not null references public.act_actions(id) on delete cascade,
  file_path   text not null,
  file_name   text not null,
  uploaded_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint act_action_files_path_matches_parent
    check (file_path like 'actions/' || action_id::text || '/%')
);

alter table public.act_action_files enable row level security;
revoke all on public.act_action_files from anon;

create index act_action_files_action_idx on public.act_action_files (action_id);

create policy act_action_files_rep_select on public.act_action_files
  for select to authenticated
  using (exists (
    select 1 from public.act_actions x
    join public.act_capas c on c.id = x.capa_id
    where x.id = action_id and act_private.auth_act_manages_plant(c.plant_id)
  ));

create policy act_action_files_auditor_select on public.act_action_files
  for select to authenticated
  using (act_private.auth_act_is_auditor());

create policy act_action_files_rep_insert on public.act_action_files
  for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and exists (
      select 1 from public.act_actions x
      join public.act_capas c on c.id = x.capa_id
      where x.id = action_id and c.status <> 'closed'
        and act_private.auth_act_manages_plant(c.plant_id)
    )
  );

create policy act_action_files_auditor_insert on public.act_action_files
  for insert to authenticated
  with check (act_private.auth_act_is_auditor() and uploaded_by = auth.uid());

create policy act_action_files_admin_delete on public.act_action_files
  for delete to authenticated
  using (act_private.auth_act_is_admin());

-- ---------------------------------------------------------------------------
-- act_extension_requests — the due-date micro-flow. Created open, decided only
-- via act_decide_extension (no direct updates for anyone).
-- ---------------------------------------------------------------------------
create table public.act_extension_requests (
  id                uuid primary key default gen_random_uuid(),
  action_id         uuid not null references public.act_actions(id) on delete cascade,
  old_due_date      date not null,
  proposed_due_date date not null,
  justification     text not null check (btrim(justification) <> ''),
  status            text not null default 'open' check (status in ('open','approved','rejected')),
  decision_comment  text,
  -- plain uuids, deliberately NOT auth.users FKs: the update guard blocks
  -- every non-workflow UPDATE, which would also block an ON DELETE SET NULL
  -- cascade and make auth users undeletable project-wide. Historical
  -- attribution keeps the uuid; display resolves via act_user_email.
  created_by        uuid default auth.uid(),
  created_at        timestamptz not null default now(),
  decided_by        uuid,
  decided_at        timestamptz
);
comment on table public.act_extension_requests is
  'Due-date extension requests. old_due_date is snapshotted server-side — the permanent record of the original date.';

alter table public.act_extension_requests enable row level security;
revoke all on public.act_extension_requests from anon;

create index act_extension_requests_action_idx on public.act_extension_requests (action_id);
create index act_extension_requests_status_idx on public.act_extension_requests (status);

create or replace function public.act_extension_requests_before_insert()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- snapshot the current due date server-side, whatever the client sent
  select due_date into new.old_due_date from public.act_actions where id = new.action_id;
  if current_setting('act.workflow', true) is distinct from 'on' then
    new.status := 'open';
    new.decision_comment := null;
    new.decided_by := null;
    new.decided_at := null;
  end if;
  return new;
end;
$$;

create trigger act_extension_requests_010_before_insert
  before insert on public.act_extension_requests
  for each row execute function public.act_extension_requests_before_insert();

create or replace function public.act_extension_requests_after_insert()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  if current_setting('act.workflow', true) is distinct from 'on' then
    insert into public.act_change_log (entity_type, entity_id, event, actor, details)
    values ('extension_request', new.id, 'extension_requested', auth.uid(),
            jsonb_build_object('action_id', new.action_id, 'old_due_date', new.old_due_date,
                               'proposed_due_date', new.proposed_due_date));
  end if;
  return null;
end;
$$;

create trigger act_extension_requests_040_after_insert
  after insert on public.act_extension_requests
  for each row execute function public.act_extension_requests_after_insert();

create or replace function public.act_extension_requests_guard_update()
returns trigger language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_setting('act.workflow', true) is distinct from 'on' then
    raise exception 'extension requests are decided via act_decide_extension';
  end if;
  return new;
end;
$$;

create trigger act_extension_requests_020_guard_update
  before update on public.act_extension_requests
  for each row execute function public.act_extension_requests_guard_update();

-- RLS
create policy act_extension_requests_rep_select on public.act_extension_requests
  for select to authenticated
  using (exists (
    select 1 from public.act_actions x
    join public.act_capas c on c.id = x.capa_id
    where x.id = action_id and act_private.auth_act_manages_plant(c.plant_id)
  ));

create policy act_extension_requests_auditor_select on public.act_extension_requests
  for select to authenticated
  using (act_private.auth_act_is_auditor());

create policy act_extension_requests_rep_insert on public.act_extension_requests
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and status = 'open'
    and exists (
      select 1 from public.act_actions x
      join public.act_capas c on c.id = x.capa_id
      where x.id = action_id and x.status = 'in_progress'
        and act_private.auth_act_manages_plant(c.plant_id)
    )
  );

create policy act_extension_requests_auditor_insert on public.act_extension_requests
  for insert to authenticated
  with check (act_private.auth_act_is_auditor());
-- no update policies (decide function is SECURITY DEFINER), no delete

-- ---------------------------------------------------------------------------
-- act_comments — immutable thread per CAPA (mirrors dr_comments)
-- ---------------------------------------------------------------------------
create table public.act_comments (
  id         uuid primary key default gen_random_uuid(),
  capa_id    uuid not null references public.act_capas(id) on delete cascade,
  -- plain uuid, deliberately NOT an auth.users FK: comments are immutable and
  -- an ON DELETE SET NULL cascade would be blocked by the immutability
  -- trigger, making the author's auth user undeletable project-wide.
  author     uuid default auth.uid(),
  body       text not null check (btrim(body) <> ''),
  created_at timestamptz not null default now()
);
comment on table public.act_comments is
  'Immutable comment thread per CAPA. No update or delete for anyone. Workflow functions write system comments here (return/reject/fail reasons).';

alter table public.act_comments enable row level security;
revoke all on public.act_comments from anon;
revoke update, delete on public.act_comments from authenticated;

create index act_comments_capa_idx on public.act_comments (capa_id);

create trigger act_comments_immutable
  before update or delete on public.act_comments
  for each row execute function public.act_block_mutation();

create policy act_comments_rep_select on public.act_comments
  for select to authenticated
  using (exists (
    select 1 from public.act_capas c
    where c.id = capa_id and act_private.auth_act_manages_plant(c.plant_id)
  ));

create policy act_comments_auditor_select on public.act_comments
  for select to authenticated
  using (act_private.auth_act_is_auditor());

create policy act_comments_rep_insert on public.act_comments
  for insert to authenticated
  with check (
    author = auth.uid()
    and exists (
      select 1 from public.act_capas c
      where c.id = capa_id and act_private.auth_act_manages_plant(c.plant_id)
    )
  );

create policy act_comments_auditor_insert on public.act_comments
  for insert to authenticated
  with check (act_private.auth_act_is_auditor() and author = auth.uid());
