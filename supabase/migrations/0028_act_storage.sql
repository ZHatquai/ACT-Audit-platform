-- 0028_act_storage
-- The private act-files bucket. Object paths: audits/{audit_id}/…,
-- findings/{finding_id}/…, actions/{action_id}/…. Reps are scoped to objects
-- whose parent row belongs to their plant (definer helpers); auditors/admin
-- read all; deletes are admin-only; anon gets nothing. Additive policies on
-- storage.objects, constrained to bucket_id = 'act-files' — the existing
-- supplier-csv-uploads policies are untouched.

insert into storage.buckets (id, name, public)
values ('act-files', 'act-files', false)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Path helpers (act_private, SECURITY DEFINER)
-- ---------------------------------------------------------------------------
create or replace function act_private.storage_rep_can_read(p_name text)
returns boolean language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_kind text := split_part(p_name, '/', 1);
  v_id_text text := split_part(p_name, '/', 2);
  v_id uuid;
begin
  if v_id_text !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    return false;
  end if;
  v_id := v_id_text::uuid;
  if v_kind = 'audits' then
    return exists (
      select 1 from public.act_audits a
      where a.id = v_id and act_private.auth_act_manages_plant(a.plant_id));
  elsif v_kind = 'findings' then
    -- finding evidence follows finding visibility: own plant, audit issued
    return exists (
      select 1 from public.act_findings f
      join public.act_audits a on a.id = f.audit_id
      where f.id = v_id and a.status = 'issued'
        and act_private.auth_act_manages_plant(a.plant_id));
  elsif v_kind = 'actions' then
    return exists (
      select 1 from public.act_actions x
      join public.act_capas c on c.id = x.capa_id
      where x.id = v_id and act_private.auth_act_manages_plant(c.plant_id));
  end if;
  return false;
end;
$$;

create or replace function act_private.storage_can_insert(p_name text)
returns boolean language plpgsql stable security definer
set search_path = public, pg_temp
as $$
declare
  v_kind text := split_part(p_name, '/', 1);
  v_id_text text := split_part(p_name, '/', 2);
  v_id uuid;
begin
  if v_id_text !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    return false;
  end if;
  v_id := v_id_text::uuid;
  if act_private.auth_act_is_auditor() then
    -- auditors/admin upload anywhere a parent row exists
    return (v_kind = 'audits'   and exists (select 1 from public.act_audits a where a.id = v_id))
        or (v_kind = 'findings' and exists (select 1 from public.act_findings f where f.id = v_id))
        or (v_kind = 'actions'  and exists (select 1 from public.act_actions x where x.id = v_id));
  end if;
  -- reps: action evidence only, own plant, CAPA still open
  return v_kind = 'actions' and exists (
    select 1 from public.act_actions x
    join public.act_capas c on c.id = x.capa_id
    where x.id = v_id and c.status <> 'closed'
      and act_private.auth_act_manages_plant(c.plant_id));
end;
$$;

revoke all on function act_private.storage_rep_can_read(text) from public, anon;
revoke all on function act_private.storage_can_insert(text) from public, anon;
grant execute on function act_private.storage_rep_can_read(text) to authenticated, service_role;
grant execute on function act_private.storage_can_insert(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Policies on storage.objects, act-files bucket only
-- ---------------------------------------------------------------------------
create policy act_files_member_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'act-files'
    and (act_private.auth_act_is_auditor() or act_private.storage_rep_can_read(name))
  );

create policy act_files_member_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'act-files'
    and act_private.storage_can_insert(name)
  );

create policy act_files_admin_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'act-files'
    and act_private.auth_act_is_admin()
  );
-- no update policy: replace = delete (admin) + re-upload
