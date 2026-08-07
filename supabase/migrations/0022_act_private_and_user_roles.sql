-- 0022_act_private_and_user_roles
-- ACT — Audit & CAPA Tracker. Everything here is additive and act_-prefixed.
-- Mirrors the ec_private pattern (migration 0001) for a separate ACT authorization
-- layer on the shared "The Corporate Space" project. No shared object is touched.

-- ---------------------------------------------------------------------------
-- Private helper schema
-- ---------------------------------------------------------------------------
create schema if not exists act_private;
grant usage on schema act_private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- ACT membership / invite table
-- ---------------------------------------------------------------------------
create table public.act_user_roles (
  email      text primary key check (email = lower(email)),
  user_id    uuid references auth.users(id) on delete set null,
  role       text not null check (role in ('ehs_admin','ehs_auditor','plant_ehs_rep')),
  plant_id   text references public.tc_plants(plant_id),
  created_at timestamptz not null default now(),
  constraint act_user_roles_plant_consistency check (
    (role = 'plant_ehs_rep' and plant_id is not null)
    or (role in ('ehs_admin','ehs_auditor') and plant_id is null)
  )
);
comment on table public.act_user_roles is
  'ACT authorization + invite table. Separate from the shared user_roles so one person can hold different roles across tools. Invite-only is enforced here + RLS, not by the auth signup toggle.';

alter table public.act_user_roles enable row level security;
revoke all on public.act_user_roles from anon;

create index act_user_roles_user_id_idx on public.act_user_roles (user_id);

-- Bootstrap: without a seeded admin no API caller could ever create the first
-- role row (every write path is admin-gated). The global EHS lead is seeded
-- here with user_id NULL; handle_new_act_user links it on first sign-in.
insert into public.act_user_roles (email, role)
values ('z.hatquai@gmail.com', 'ehs_admin')
on conflict (email) do nothing;

-- ---------------------------------------------------------------------------
-- SECURITY DEFINER helpers — read act_user_roles as owner (no policy recursion)
-- ---------------------------------------------------------------------------
create or replace function act_private.auth_act_role()
returns text language sql stable security definer
set search_path = public, pg_temp
as $$ select role from public.act_user_roles where user_id = auth.uid() limit 1 $$;

create or replace function act_private.auth_act_plant_id()
returns text language sql stable security definer
set search_path = public, pg_temp
as $$ select plant_id from public.act_user_roles where user_id = auth.uid() limit 1 $$;

create or replace function act_private.auth_act_is_admin()
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$ select exists (select 1 from public.act_user_roles where user_id = auth.uid() and role = 'ehs_admin') $$;

-- "auditor" in policy terms means auditor-or-admin: the admin is a superset of auditor.
create or replace function act_private.auth_act_is_auditor()
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$ select exists (select 1 from public.act_user_roles where user_id = auth.uid() and role in ('ehs_auditor','ehs_admin')) $$;

create or replace function act_private.auth_act_manages_plant(p_plant_id text)
returns boolean language sql stable security definer
set search_path = public, pg_temp
as $$ select exists (select 1 from public.act_user_roles where user_id = auth.uid() and role = 'plant_ehs_rep' and plant_id = p_plant_id) $$;

revoke all on function act_private.auth_act_role() from public, anon;
revoke all on function act_private.auth_act_plant_id() from public, anon;
revoke all on function act_private.auth_act_is_admin() from public, anon;
revoke all on function act_private.auth_act_is_auditor() from public, anon;
revoke all on function act_private.auth_act_manages_plant(text) from public, anon;
grant execute on function act_private.auth_act_role() to authenticated, service_role;
grant execute on function act_private.auth_act_plant_id() to authenticated, service_role;
grant execute on function act_private.auth_act_is_admin() to authenticated, service_role;
grant execute on function act_private.auth_act_is_auditor() to authenticated, service_role;
grant execute on function act_private.auth_act_manages_plant(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RLS on act_user_roles
-- Reps read their own row; auditors and admin read all (needed to route work);
-- only the admin writes.
-- ---------------------------------------------------------------------------
create policy act_user_roles_select on public.act_user_roles
  for select to authenticated
  using (act_private.auth_act_is_auditor() or user_id = auth.uid());

create policy act_user_roles_admin_insert on public.act_user_roles
  for insert to authenticated
  with check (act_private.auth_act_is_admin());

create policy act_user_roles_admin_update on public.act_user_roles
  for update to authenticated
  using (act_private.auth_act_is_admin())
  with check (act_private.auth_act_is_admin());

create policy act_user_roles_admin_delete on public.act_user_roles
  for delete to authenticated
  using (act_private.auth_act_is_admin());

-- ---------------------------------------------------------------------------
-- Auth-link plumbing: second, additive trigger on auth.users
-- (alongside the existing on_auth_user_created_ec — that trigger is untouched)
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_act_user()
returns trigger language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  update public.act_user_roles set user_id = new.id
  where user_id is null and lower(email) = lower(new.email);
  return new;
end;
$$;

create trigger on_auth_user_created_act
  after insert on auth.users
  for each row execute function public.handle_new_act_user();

create or replace function public.act_link_pending_users()
returns integer language plpgsql security definer
set search_path = public, pg_temp
as $$
declare n integer;
begin
  if not act_private.auth_act_is_admin() then raise exception 'not authorized'; end if;
  update public.act_user_roles r set user_id = u.id
  from auth.users u
  where r.user_id is null and lower(r.email) = lower(u.email);
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.act_link_pending_users() from public, anon;
grant execute on function public.act_link_pending_users() to authenticated, service_role;

-- Single-email variant used by the act-invite-user Edge Function when the
-- invitee already has an auth account ("already registered" path).
create or replace function public.act_admin_link_user(p_email text)
returns boolean language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_uid uuid;
begin
  if auth.role() is distinct from 'service_role' and not act_private.auth_act_is_admin() then
    raise exception 'not authorized';
  end if;
  select id into v_uid from auth.users where lower(email) = lower(p_email) limit 1;
  if v_uid is null then return false; end if;
  update public.act_user_roles set user_id = v_uid where lower(email) = lower(p_email);
  return true;
end;
$$;

revoke all on function public.act_admin_link_user(text) from public, anon;
grant execute on function public.act_admin_link_user(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- act_list_plants — the zero-touch way for ACT users to read the shared plant
-- register. No SELECT policy is added to tc_plants; this definer function is
-- the only ACT read path. tc_plants is never written by ACT.
-- ---------------------------------------------------------------------------
create or replace function public.act_list_plants()
returns table (plant_id text, plant_name text, state text)
language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if act_private.auth_act_role() is null then raise exception 'not authorized'; end if;
  return query select p.plant_id, p.plant_name, p.state from public.tc_plants p order by p.plant_id;
end;
$$;

revoke all on function public.act_list_plants() from public, anon;
grant execute on function public.act_list_plants() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- act_user_email — controlled display-name lookup so any ACT role can render
-- "responsible auditor" / comment authors without widening row-level reads on
-- act_user_roles (reps still read only their own row directly).
-- ---------------------------------------------------------------------------
create or replace function public.act_user_email(p_user_id uuid)
returns text language plpgsql stable security definer
set search_path = public, pg_temp
as $$
begin
  if act_private.auth_act_role() is null then raise exception 'not authorized'; end if;
  return (select email from public.act_user_roles where user_id = p_user_id limit 1);
end;
$$;

revoke all on function public.act_user_email(uuid) from public, anon;
grant execute on function public.act_user_email(uuid) to authenticated, service_role;
