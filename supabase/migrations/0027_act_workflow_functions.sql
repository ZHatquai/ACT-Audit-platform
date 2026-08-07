-- 0027_act_workflow_functions
-- The only path for every status transition. All functions: SECURITY DEFINER,
-- self-authorizing via act_private helpers, search_path pinned, EXECUTE for
-- authenticated only. Each sets the transaction-local act.workflow flag so the
-- guard triggers admit the change, and clears it before returning.

-- ---------------------------------------------------------------------------
-- act_set_audit_status — planned ↔ in_progress; planned → postponed (reason,
-- back to planned on reschedule); planned → cancelled (reason, terminal);
-- in_progress → conducted.
-- ---------------------------------------------------------------------------
create or replace function public.act_set_audit_status(
  p_audit_id uuid, p_new_status text, p_reason text default null
) returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_audit public.act_audits%rowtype;
  v_ok boolean := false;
begin
  if not act_private.auth_act_is_auditor() then raise exception 'not authorized'; end if;
  select * into v_audit from public.act_audits where id = p_audit_id for update;
  if not found then raise exception 'audit not found'; end if;

  v_ok := (v_audit.status = 'planned'     and p_new_status in ('in_progress','postponed','cancelled'))
       or (v_audit.status = 'in_progress' and p_new_status in ('planned','conducted'))
       or (v_audit.status = 'postponed'   and p_new_status = 'planned');
  if not v_ok then
    raise exception 'transition % -> % is not allowed', v_audit.status, p_new_status;
  end if;
  if p_new_status in ('postponed','cancelled') and coalesce(btrim(p_reason), '') = '' then
    raise exception 'a reason is required to % an audit',
      case p_new_status when 'postponed' then 'postpone' else 'cancel' end;
  end if;

  perform set_config('act.workflow', 'on', true);
  update public.act_audits
     set status = p_new_status,
         status_reason = case when p_new_status in ('postponed','cancelled') then btrim(p_reason) else null end
   where id = p_audit_id;
  perform act_private.log_event('audit', p_audit_id, 'status_change',
    jsonb_build_object('audit_code', v_audit.audit_code, 'from', v_audit.status,
                       'to', p_new_status, 'reason', p_reason));
  perform set_config('act.workflow', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- act_issue_audit — conducted → issued. Locks findings, spawns one CAPA per
-- requires_capa finding, sets the plan due date. Zero-finding audits issue
-- cleanly. Returns the created CAPAs for the UI + bundled email.
-- ---------------------------------------------------------------------------
create or replace function public.act_issue_audit(
  p_audit_id uuid, p_plan_due_date date default null
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_audit public.act_audits%rowtype;
  v_due date;
  v_finding record;
  v_capa_id uuid;
  v_capa_code text;
  v_capas jsonb := '[]'::jsonb;
begin
  if not act_private.auth_act_is_auditor() then raise exception 'not authorized'; end if;
  select * into v_audit from public.act_audits where id = p_audit_id for update;
  if not found then raise exception 'audit not found'; end if;
  if v_audit.status <> 'conducted' then
    raise exception 'only a conducted audit can be issued (current status: %)', v_audit.status;
  end if;
  v_due := coalesce(p_plan_due_date, current_date + 14);

  perform set_config('act.workflow', 'on', true);
  update public.act_audits
     set status = 'issued', issued_at = now(), status_reason = null
   where id = p_audit_id;

  for v_finding in
    select * from public.act_findings
    where audit_id = p_audit_id and requires_capa
    order by finding_no
  loop
    insert into public.act_capas
      (plant_id, finding_id, source, area_id, title, problem_description,
       priority, responsible_auditor, status, plan_due_date, entry_mode)
    values
      (v_audit.plant_id,
       v_finding.id,
       case v_audit.audit_type when 'internal' then 'internal_audit' else 'external_audit' end,
       v_finding.area_id,
       v_finding.title,
       v_finding.description,
       case v_finding.classification
         when 'major_nc' then 'high'
         when 'minor_nc' then 'medium'
         else 'low'
       end,
       coalesce(v_audit.lead_auditor, auth.uid()),
       'awaiting_plan',
       v_due,
       'assigned')
    returning id, capa_code into v_capa_id, v_capa_code;

    perform act_private.log_event('capa', v_capa_id, 'capa_created',
      jsonb_build_object('capa_code', v_capa_code, 'audit_code', v_audit.audit_code,
                         'finding_no', v_finding.finding_no, 'classification', v_finding.classification));

    v_capas := v_capas || jsonb_build_object(
      'id', v_capa_id, 'capa_code', v_capa_code, 'finding_no', v_finding.finding_no,
      'title', v_finding.title, 'classification', v_finding.classification);
  end loop;

  perform act_private.log_event('audit', p_audit_id, 'audit_issued',
    jsonb_build_object('audit_code', v_audit.audit_code, 'plan_due_date', v_due,
                       'capa_count', jsonb_array_length(v_capas)));
  perform set_config('act.workflow', '', true);

  return jsonb_build_object('audit_id', p_audit_id, 'audit_code', v_audit.audit_code,
                            'plan_due_date', v_due, 'capas', v_capas);
end;
$$;

-- ---------------------------------------------------------------------------
-- act_submit_plan — awaiting_plan → plan_submitted. Requires a non-empty root
-- cause and at least one draft action.
-- ---------------------------------------------------------------------------
create or replace function public.act_submit_plan(p_capa_id uuid)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_capa public.act_capas%rowtype;
begin
  select * into v_capa from public.act_capas where id = p_capa_id for update;
  if not found then raise exception 'CAPA not found'; end if;
  if not (act_private.auth_act_is_auditor() or act_private.auth_act_manages_plant(v_capa.plant_id)) then
    raise exception 'not authorized';
  end if;
  if v_capa.status <> 'awaiting_plan' then
    raise exception 'only a CAPA awaiting a plan can be submitted (current status: %)', v_capa.status;
  end if;
  if coalesce(btrim(v_capa.root_cause), '') = '' then
    raise exception 'a root cause is required before submitting the plan';
  end if;
  if not exists (select 1 from public.act_actions where capa_id = p_capa_id and status = 'draft') then
    raise exception 'at least one action is required before submitting the plan';
  end if;

  perform set_config('act.workflow', 'on', true);
  update public.act_capas set status = 'plan_submitted' where id = p_capa_id;
  perform act_private.log_event('capa', p_capa_id, 'plan_submitted',
    jsonb_build_object('capa_code', v_capa.capa_code));
  perform set_config('act.workflow', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- act_approve_plan — plan_submitted → in_progress; draft actions flip to
-- in_progress. This is the lock point.
-- ---------------------------------------------------------------------------
create or replace function public.act_approve_plan(p_capa_id uuid)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_capa public.act_capas%rowtype;
  v_actions integer;
begin
  if not act_private.auth_act_is_auditor() then raise exception 'not authorized'; end if;
  select * into v_capa from public.act_capas where id = p_capa_id for update;
  if not found then raise exception 'CAPA not found'; end if;
  if v_capa.status <> 'plan_submitted' then
    raise exception 'only a submitted plan can be approved (current status: %)', v_capa.status;
  end if;

  perform set_config('act.workflow', 'on', true);
  update public.act_capas set status = 'in_progress' where id = p_capa_id;
  update public.act_actions set status = 'in_progress' where capa_id = p_capa_id and status = 'draft';
  get diagnostics v_actions = row_count;
  perform act_private.log_event('capa', p_capa_id, 'plan_approved',
    jsonb_build_object('capa_code', v_capa.capa_code, 'actions_activated', v_actions));
  perform set_config('act.workflow', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- act_return_plan — plan_submitted → awaiting_plan; comment required and
-- written to the immutable thread.
-- ---------------------------------------------------------------------------
create or replace function public.act_return_plan(p_capa_id uuid, p_comment text)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_capa public.act_capas%rowtype;
begin
  if not act_private.auth_act_is_auditor() then raise exception 'not authorized'; end if;
  if coalesce(btrim(p_comment), '') = '' then
    raise exception 'a comment is required to return a plan';
  end if;
  select * into v_capa from public.act_capas where id = p_capa_id for update;
  if not found then raise exception 'CAPA not found'; end if;
  if v_capa.status <> 'plan_submitted' then
    raise exception 'only a submitted plan can be returned (current status: %)', v_capa.status;
  end if;

  perform set_config('act.workflow', 'on', true);
  update public.act_capas set status = 'awaiting_plan' where id = p_capa_id;
  insert into public.act_comments (capa_id, body) values (p_capa_id, 'Plan returned: ' || btrim(p_comment));
  perform act_private.log_event('capa', p_capa_id, 'plan_returned',
    jsonb_build_object('capa_code', v_capa.capa_code, 'comment', btrim(p_comment)));
  perform set_config('act.workflow', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- act_mark_action_done — rep of that plant only. in_progress → done. No
-- instant email by design: it lands in the review queue and the digest.
-- ---------------------------------------------------------------------------
create or replace function public.act_mark_action_done(p_action_id uuid, p_note text default null)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_action public.act_actions%rowtype;
  v_capa public.act_capas%rowtype;
begin
  select * into v_action from public.act_actions where id = p_action_id for update;
  if not found then raise exception 'action not found'; end if;
  select * into v_capa from public.act_capas where id = v_action.capa_id;
  if not act_private.auth_act_manages_plant(v_capa.plant_id) then
    raise exception 'only the plant''s EHS representative can mark an action done';
  end if;
  if v_action.status <> 'in_progress' or v_capa.status <> 'in_progress' then
    raise exception 'only an in-progress action on an in-progress CAPA can be marked done';
  end if;

  perform set_config('act.workflow', 'on', true);
  update public.act_actions
     set status = 'done',
         done_at = now(),
         progress_notes = case
           when coalesce(btrim(p_note), '') = '' then progress_notes
           else coalesce(progress_notes || E'\n', '') || btrim(p_note)
         end
   where id = p_action_id;
  perform act_private.log_event('action', p_action_id, 'action_done',
    jsonb_build_object('capa_code', v_capa.capa_code, 'action_no', v_action.action_no));
  perform set_config('act.workflow', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- act_verify_action — done → verified. Verifying the last action moves the
-- CAPA to effectiveness_check (date defaults to +90 days if unset).
-- ---------------------------------------------------------------------------
create or replace function public.act_verify_action(p_action_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_action public.act_actions%rowtype;
  v_capa public.act_capas%rowtype;
  v_all_verified boolean;
  v_check_date date;
begin
  if not act_private.auth_act_is_auditor() then raise exception 'not authorized'; end if;
  select * into v_action from public.act_actions where id = p_action_id for update;
  if not found then raise exception 'action not found'; end if;
  if v_action.status <> 'done' then
    raise exception 'only a done action can be verified (current status: %)', v_action.status;
  end if;
  select * into v_capa from public.act_capas where id = v_action.capa_id for update;

  perform set_config('act.workflow', 'on', true);
  update public.act_actions
     set status = 'verified', verified_at = now(), verified_by = auth.uid()
   where id = p_action_id;
  perform act_private.log_event('action', p_action_id, 'action_verified',
    jsonb_build_object('capa_code', v_capa.capa_code, 'action_no', v_action.action_no));

  select not exists (
    select 1 from public.act_actions where capa_id = v_capa.id and status <> 'verified'
  ) into v_all_verified;

  if v_all_verified and v_capa.status = 'in_progress' then
    v_check_date := coalesce(v_capa.effectiveness_check_date, current_date + 90);
    update public.act_capas
       set status = 'effectiveness_check', effectiveness_check_date = v_check_date
     where id = v_capa.id;
    perform act_private.log_event('capa', v_capa.id, 'status_change',
      jsonb_build_object('capa_code', v_capa.capa_code, 'from', 'in_progress',
                         'to', 'effectiveness_check', 'effectiveness_check_date', v_check_date));
  end if;
  perform set_config('act.workflow', '', true);

  return jsonb_build_object('all_verified', v_all_verified,
                            'effectiveness_check_date', v_check_date);
end;
$$;

-- ---------------------------------------------------------------------------
-- act_reject_action — done → in_progress; comment required, stored on the
-- action and written to the thread.
-- ---------------------------------------------------------------------------
create or replace function public.act_reject_action(p_action_id uuid, p_comment text)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_action public.act_actions%rowtype;
  v_capa public.act_capas%rowtype;
begin
  if not act_private.auth_act_is_auditor() then raise exception 'not authorized'; end if;
  if coalesce(btrim(p_comment), '') = '' then
    raise exception 'a comment is required to reject an action';
  end if;
  select * into v_action from public.act_actions where id = p_action_id for update;
  if not found then raise exception 'action not found'; end if;
  if v_action.status <> 'done' then
    raise exception 'only a done action can be rejected (current status: %)', v_action.status;
  end if;
  select * into v_capa from public.act_capas where id = v_action.capa_id;

  perform set_config('act.workflow', 'on', true);
  update public.act_actions
     set status = 'in_progress', done_at = null, last_rejection_comment = btrim(p_comment)
   where id = p_action_id;
  insert into public.act_comments (capa_id, body)
  values (v_capa.id, 'Action ' || v_action.action_no || ' rejected: ' || btrim(p_comment));
  perform act_private.log_event('action', p_action_id, 'action_rejected',
    jsonb_build_object('capa_code', v_capa.capa_code, 'action_no', v_action.action_no,
                       'comment', btrim(p_comment)));
  perform set_config('act.workflow', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- act_schedule_effectiveness — set or move the effectiveness check date.
-- ---------------------------------------------------------------------------
create or replace function public.act_schedule_effectiveness(p_capa_id uuid, p_date date)
returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_capa public.act_capas%rowtype;
begin
  if not act_private.auth_act_is_auditor() then raise exception 'not authorized'; end if;
  if p_date is null then raise exception 'a date is required'; end if;
  select * into v_capa from public.act_capas where id = p_capa_id for update;
  if not found then raise exception 'CAPA not found'; end if;
  if v_capa.status not in ('in_progress','effectiveness_check') then
    raise exception 'the effectiveness check date can be set only while the CAPA is in progress or in effectiveness check';
  end if;

  perform set_config('act.workflow', 'on', true);
  update public.act_capas set effectiveness_check_date = p_date where id = p_capa_id;
  perform act_private.log_event('capa', p_capa_id, 'effectiveness_scheduled',
    jsonb_build_object('capa_code', v_capa.capa_code, 'from', v_capa.effectiveness_check_date, 'to', p_date));
  perform set_config('act.workflow', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- act_record_effectiveness — pass closes; fail reopens to awaiting_plan,
-- increments reopen_count, requires a comment, keeps verified actions locked.
-- ---------------------------------------------------------------------------
create or replace function public.act_record_effectiveness(
  p_capa_id uuid, p_passed boolean, p_comment text default null
) returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_capa public.act_capas%rowtype;
begin
  if not act_private.auth_act_is_auditor() then raise exception 'not authorized'; end if;
  select * into v_capa from public.act_capas where id = p_capa_id for update;
  if not found then raise exception 'CAPA not found'; end if;
  if v_capa.status <> 'effectiveness_check' then
    raise exception 'only a CAPA in effectiveness check can be recorded (current status: %)', v_capa.status;
  end if;

  if p_passed and exists (
    select 1 from public.act_actions where capa_id = p_capa_id and status <> 'verified'
  ) then
    raise exception 'this CAPA has actions that are not verified — it cannot pass its effectiveness check';
  end if;

  perform set_config('act.workflow', 'on', true);
  if p_passed then
    update public.act_capas
       set status = 'closed', closed_at = now(), effectiveness_result = 'passed'
     where id = p_capa_id;
    perform act_private.log_event('capa', p_capa_id, 'effectiveness_passed',
      jsonb_build_object('capa_code', v_capa.capa_code));
  else
    if coalesce(btrim(p_comment), '') = '' then
      raise exception 'a comment is required when an effectiveness check fails';
    end if;
    update public.act_capas
       set status = 'awaiting_plan',
           effectiveness_result = 'failed',
           effectiveness_check_date = null,
           reopen_count = reopen_count + 1
     where id = p_capa_id;
    insert into public.act_comments (capa_id, body)
    values (p_capa_id, 'Effectiveness check failed: ' || btrim(p_comment));
    perform act_private.log_event('capa', p_capa_id, 'capa_reopened',
      jsonb_build_object('capa_code', v_capa.capa_code, 'reopen_count', v_capa.reopen_count + 1,
                         'comment', btrim(p_comment)));
  end if;
  perform set_config('act.workflow', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- act_request_extension — rep (own plant) or auditor; snapshots the original
-- due date into the request row.
-- ---------------------------------------------------------------------------
create or replace function public.act_request_extension(
  p_action_id uuid, p_proposed_date date, p_justification text
) returns uuid language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_action public.act_actions%rowtype;
  v_capa public.act_capas%rowtype;
  v_id uuid;
begin
  select * into v_action from public.act_actions where id = p_action_id for update;
  if not found then raise exception 'action not found'; end if;
  select * into v_capa from public.act_capas where id = v_action.capa_id;
  if not (act_private.auth_act_is_auditor() or act_private.auth_act_manages_plant(v_capa.plant_id)) then
    raise exception 'not authorized';
  end if;
  if v_action.status <> 'in_progress' then
    raise exception 'extensions can be requested only for in-progress actions';
  end if;
  if coalesce(btrim(p_justification), '') = '' then
    raise exception 'a justification is required';
  end if;
  if p_proposed_date is null or p_proposed_date <= v_action.due_date then
    raise exception 'the proposed date must be after the current due date (%)', v_action.due_date;
  end if;

  perform set_config('act.workflow', 'on', true);
  insert into public.act_extension_requests (action_id, old_due_date, proposed_due_date, justification, status)
  values (p_action_id, v_action.due_date, p_proposed_date, btrim(p_justification), 'open')
  returning id into v_id;
  perform act_private.log_event('extension_request', v_id, 'extension_requested',
    jsonb_build_object('capa_code', v_capa.capa_code, 'action_no', v_action.action_no,
                       'old_due_date', v_action.due_date, 'proposed_due_date', p_proposed_date));
  perform set_config('act.workflow', '', true);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- act_decide_extension — approve moves the action's due date (original stays
-- in the request row); reject requires a comment.
-- ---------------------------------------------------------------------------
create or replace function public.act_decide_extension(
  p_request_id uuid, p_approve boolean, p_comment text default null
) returns void language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_req public.act_extension_requests%rowtype;
  v_action public.act_actions%rowtype;
  v_capa_code text;
begin
  if not act_private.auth_act_is_auditor() then raise exception 'not authorized'; end if;
  select * into v_req from public.act_extension_requests where id = p_request_id for update;
  if not found then raise exception 'extension request not found'; end if;
  if v_req.status <> 'open' then
    raise exception 'this extension request was already decided';
  end if;
  select * into v_action from public.act_actions where id = v_req.action_id for update;
  select capa_code into v_capa_code from public.act_capas where id = v_action.capa_id;

  if p_approve then
    -- the action may have completed (or another extension moved its date)
    -- since the request was filed — approving then would rewrite history
    if v_action.status <> 'in_progress' then
      raise exception 'this action is no longer in progress — the request can only be rejected';
    end if;
    if v_req.proposed_due_date <= v_action.due_date then
      raise exception 'the proposed date (%) is not after the action''s current due date (%) — reject this request', v_req.proposed_due_date, v_action.due_date;
    end if;
  end if;

  perform set_config('act.workflow', 'on', true);
  if p_approve then
    update public.act_extension_requests
       set status = 'approved', decision_comment = nullif(btrim(coalesce(p_comment, '')), ''),
           decided_by = auth.uid(), decided_at = now()
     where id = p_request_id;
    update public.act_actions set due_date = v_req.proposed_due_date where id = v_req.action_id;
    perform act_private.log_event('extension_request', p_request_id, 'extension_approved',
      jsonb_build_object('capa_code', v_capa_code, 'action_no', v_action.action_no,
                         'old_due_date', v_req.old_due_date, 'new_due_date', v_req.proposed_due_date));
  else
    if coalesce(btrim(p_comment), '') = '' then
      raise exception 'a comment is required to reject an extension request';
    end if;
    update public.act_extension_requests
       set status = 'rejected', decision_comment = btrim(p_comment),
           decided_by = auth.uid(), decided_at = now()
     where id = p_request_id;
    perform act_private.log_event('extension_request', p_request_id, 'extension_rejected',
      jsonb_build_object('capa_code', v_capa_code, 'action_no', v_action.action_no,
                         'comment', btrim(p_comment)));
  end if;
  perform set_config('act.workflow', '', true);
end;
$$;

-- ---------------------------------------------------------------------------
-- act_enter_approved_capa — Mode B (auditor only): a standalone CAPA with root
-- cause + actions in one step, entering directly in_progress, flagged
-- auditor_entered. Built for backfilling the open Excel CAPAs.
-- payload: { plant_id, source, origin_reference?, area_id?, title,
--            problem_description?, priority, responsible_auditor?,
--            root_cause, plan_due_date?, effectiveness_check_date?,
--            actions: [{ description, responsible_person, due_date, progress_notes? }] }
-- ---------------------------------------------------------------------------
create or replace function public.act_enter_approved_capa(p_payload jsonb)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_actions jsonb;
  v_action jsonb;
  v_capa_id uuid;
  v_capa_code text;
begin
  if not act_private.auth_act_is_auditor() then raise exception 'not authorized'; end if;

  v_actions := p_payload -> 'actions';
  if v_actions is null or jsonb_typeof(v_actions) <> 'array' or jsonb_array_length(v_actions) = 0 then
    raise exception 'at least one action is required';
  end if;
  if coalesce(btrim(p_payload ->> 'root_cause'), '') = '' then
    raise exception 'a root cause is required';
  end if;
  if coalesce(btrim(p_payload ->> 'title'), '') = '' then
    raise exception 'a title is required';
  end if;

  perform set_config('act.workflow', 'on', true);
  insert into public.act_capas
    (plant_id, finding_id, source, origin_reference, area_id, title, problem_description,
     priority, responsible_auditor, root_cause, status, plan_due_date,
     effectiveness_check_date, entry_mode)
  values
    (p_payload ->> 'plant_id',
     null,
     p_payload ->> 'source',
     nullif(btrim(coalesce(p_payload ->> 'origin_reference', '')), ''),
     nullif(p_payload ->> 'area_id', '')::uuid,
     btrim(p_payload ->> 'title'),
     p_payload ->> 'problem_description',
     p_payload ->> 'priority',
     coalesce(nullif(p_payload ->> 'responsible_auditor', '')::uuid, auth.uid()),
     btrim(p_payload ->> 'root_cause'),
     'in_progress',
     nullif(p_payload ->> 'plan_due_date', '')::date,
     nullif(p_payload ->> 'effectiveness_check_date', '')::date,
     'auditor_entered')
  returning id, capa_code into v_capa_id, v_capa_code;

  for v_action in select * from jsonb_array_elements(v_actions) loop
    if coalesce(btrim(v_action ->> 'description'), '') = ''
       or coalesce(btrim(v_action ->> 'responsible_person'), '') = ''
       or nullif(v_action ->> 'due_date', '') is null then
      raise exception 'each action needs a description, a responsible person, and a due date';
    end if;
    insert into public.act_actions (capa_id, description, responsible_person, due_date, status, progress_notes)
    values (v_capa_id,
            btrim(v_action ->> 'description'),
            btrim(v_action ->> 'responsible_person'),
            (v_action ->> 'due_date')::date,
            'in_progress',
            v_action ->> 'progress_notes');
  end loop;

  perform act_private.log_event('capa', v_capa_id, 'capa_created',
    jsonb_build_object('capa_code', v_capa_code, 'plant_id', p_payload ->> 'plant_id',
                       'source', p_payload ->> 'source', 'entry_mode', 'auditor_entered',
                       'actions', jsonb_array_length(v_actions)));
  perform set_config('act.workflow', '', true);

  return jsonb_build_object('id', v_capa_id, 'capa_code', v_capa_code);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: authenticated only. anon and PUBLIC get nothing.
-- ---------------------------------------------------------------------------
revoke all on function public.act_set_audit_status(uuid, text, text) from public, anon;
revoke all on function public.act_issue_audit(uuid, date) from public, anon;
revoke all on function public.act_submit_plan(uuid) from public, anon;
revoke all on function public.act_approve_plan(uuid) from public, anon;
revoke all on function public.act_return_plan(uuid, text) from public, anon;
revoke all on function public.act_mark_action_done(uuid, text) from public, anon;
revoke all on function public.act_verify_action(uuid) from public, anon;
revoke all on function public.act_reject_action(uuid, text) from public, anon;
revoke all on function public.act_schedule_effectiveness(uuid, date) from public, anon;
revoke all on function public.act_record_effectiveness(uuid, boolean, text) from public, anon;
revoke all on function public.act_request_extension(uuid, date, text) from public, anon;
revoke all on function public.act_decide_extension(uuid, boolean, text) from public, anon;
revoke all on function public.act_enter_approved_capa(jsonb) from public, anon;

grant execute on function public.act_set_audit_status(uuid, text, text) to authenticated, service_role;
grant execute on function public.act_issue_audit(uuid, date) to authenticated, service_role;
grant execute on function public.act_submit_plan(uuid) to authenticated, service_role;
grant execute on function public.act_approve_plan(uuid) to authenticated, service_role;
grant execute on function public.act_return_plan(uuid, text) to authenticated, service_role;
grant execute on function public.act_mark_action_done(uuid, text) to authenticated, service_role;
grant execute on function public.act_verify_action(uuid) to authenticated, service_role;
grant execute on function public.act_reject_action(uuid, text) to authenticated, service_role;
grant execute on function public.act_schedule_effectiveness(uuid, date) to authenticated, service_role;
grant execute on function public.act_record_effectiveness(uuid, boolean, text) to authenticated, service_role;
grant execute on function public.act_request_extension(uuid, date, text) to authenticated, service_role;
grant execute on function public.act_decide_extension(uuid, boolean, text) to authenticated, service_role;
grant execute on function public.act_enter_approved_capa(jsonb) to authenticated, service_role;
