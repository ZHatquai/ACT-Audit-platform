-- 0030_seed_act_demo_data
-- REMOVABLE DEMO DATA. Mirrors the Roadmap's removable-demo precedent (0020).
-- Source of truth: docs/seed-data.md ("today" for all state logic = 07 Aug 2026).
--
-- DIRECT INSERTS ARE SANCTIONED HERE AND NOWHERE ELSE. This is historical
-- backfill: rows land with their stated statuses and dates, bypassing the act_
-- workflow functions via the transaction-local `act.workflow` flag those
-- functions themselves use. Everywhere else in this system statuses move ONLY
-- through act_submit_plan / act_approve_plan / act_verify_action /
-- act_record_effectiveness / act_decide_extension and friends.
--
-- No evidence files are seeded: `done` and `verified` actions stand without
-- attachments.
--
-- Rows are inserted one statement at a time inside ordered loops on purpose:
-- act_audits / act_capas draw their codes from sequences and act_findings /
-- act_actions compute finding_no / action_no as max+1 in BEFORE INSERT
-- triggers, so insertion order IS the numbering.
--
-- To remove: delete from public.act_change_log where entity_type in
-- ('audit','finding','capa','action','extension_request'); then
-- truncate public.act_audits, public.act_capas cascade;  (safe only while no
-- real ACT data has been entered).

do $$
declare
  v_uid     uuid;
  v_p1      text;   -- Poland
  v_p2      text;
  v_p3      text;
  v_p4      text;
  v_p5      text;
  v_extra   text;
  v_n       integer;
  v_plant   text;
  v_find    uuid;
  v_area    uuid;
  v_title   text;
  v_desc    text;
  r         record;
begin
  ---------------------------------------------------------------------------
  -- 0. Guards. Every cross-reference below relies on the deterministic codes
  --    the sequences hand out (AUD-001.. / CAPA-001..), so this migration is
  --    valid only on a fresh ACT dataset.
  ---------------------------------------------------------------------------
  if exists (select 1 from public.act_audits) or exists (select 1 from public.act_capas) then
    raise exception 'act_audits / act_capas are not empty — the demo seed assumes a fresh dataset';
  end if;
  if (select is_called from public.act_audit_code_seq)
     or (select is_called from public.act_capa_code_seq) then
    raise exception 'the ACT code sequences have already been used — refusing to seed';
  end if;

  select user_id into v_uid from public.act_user_roles
   where lower(email) = 'z.hatquai@gmail.com';
  if v_uid is null then
    -- The role row ships in 0022; user_id is NULL until first sign-in. Seeding
    -- now would leave every attribution column NULL with no way to backfill.
    raise exception 'z.hatquai@gmail.com is not linked to an auth user yet — sign in once, then re-run';
  end if;

  ---------------------------------------------------------------------------
  -- 1. Plant aliases: P1 = the Poland plant (must be unique); P2..P5 = the
  --    four remaining active plants, ordered by plant_id ascending.
  ---------------------------------------------------------------------------
  select count(*) into v_n from public.tc_plants
   where lower(country) = 'poland' and state = 'Active';
  if v_n <> 1 then
    raise exception 'P1 unresolved: % active plants match country Poland — ask the builder for the mapping', v_n;
  end if;
  select plant_id into v_p1 from public.tc_plants
   where lower(country) = 'poland' and state = 'Active';

  select plant_id into v_p2 from public.tc_plants
   where state = 'Active' and plant_id <> v_p1 order by plant_id offset 0 limit 1;
  select plant_id into v_p3 from public.tc_plants
   where state = 'Active' and plant_id <> v_p1 order by plant_id offset 1 limit 1;
  select plant_id into v_p4 from public.tc_plants
   where state = 'Active' and plant_id <> v_p1 order by plant_id offset 2 limit 1;
  select plant_id into v_p5 from public.tc_plants
   where state = 'Active' and plant_id <> v_p1 order by plant_id offset 3 limit 1;
  if v_p2 is null or v_p3 is null or v_p4 is null or v_p5 is null then
    raise exception 'fewer than four active non-Poland plants exist — cannot resolve P2..P5';
  end if;

  select string_agg(plant_id || ' (' || coalesce(country, '?') || ')', ', ' order by plant_id)
    into v_extra from public.tc_plants
   where state = 'Active' and plant_id not in (v_p1, v_p2, v_p3, v_p4, v_p5);

  raise notice 'ACT seed plant mapping: P1=% (Poland) P2=% P3=% P4=% P5=%', v_p1, v_p2, v_p3, v_p4, v_p5;
  if v_extra is not null then
    raise notice 'ACT seed: active plants NOT used by the demo dataset: %', v_extra;
  end if;

  -- Backfill mode on. Transaction-local: reverts on commit or rollback.
  perform set_config('act.workflow', 'on', true);

  ---------------------------------------------------------------------------
  -- 2. Audits — AUD-001 .. AUD-008. Lead auditor on all eight: Zyad.
  ---------------------------------------------------------------------------
  for r in
    select * from (values
      (1, 'P1', 'internal', null::text,  date '2023-03-14', date '2023-03-16',
       'Full EMS, ISO 14001:2015 all clauses', 'issued', null::text,
       timestamptz '2023-03-20 09:00+00', timestamptz '2023-03-01 09:00+00'),
      (2, 'P2', 'internal', null,        date '2023-09-19', date '2023-09-20',
       'Full EMS, focus compliance obligations', 'issued', null,
       timestamptz '2023-09-26 09:00+00', timestamptz '2023-09-01 09:00+00'),
      (3, 'P3', 'internal', null,        date '2024-05-14', date '2024-05-15',
       'Full EMS, focus monitoring & warehouse', 'issued', null,
       timestamptz '2024-05-21 09:00+00', timestamptz '2024-05-01 09:00+00'),
      (4, 'P4', 'external', 'TÜV SÜD',   date '2024-10-08', date '2024-10-09',
       'Surveillance audit (transcribed from TÜV report)', 'issued', null,
       timestamptz '2024-10-15 09:00+00', timestamptz '2024-10-01 09:00+00'),
      (5, 'P5', 'internal', null,        date '2025-02-11', date '2025-02-12',
       'Full EMS, focus utilities & wastewater', 'issued', null,
       timestamptz '2025-02-18 09:00+00', timestamptz '2025-02-01 09:00+00'),
      (6, 'P2', 'internal', null,        date '2025-09-23', date '2025-09-24',
       'Full EMS + follow-up of AUD-002 themes', 'issued', null,
       timestamptz '2025-09-30 09:00+00', timestamptz '2025-09-01 09:00+00'),
      (7, 'P1', 'internal', null,        date '2026-11-17', date '2026-11-18',
       '3-year re-audit; follow-up AUD-001 CAPAs; verify CAPA-017 on site', 'planned', null,
       null, timestamptz '2026-01-15 09:00+00'),
      (8, 'P3', 'internal', null,        date '2026-05-05', date '2026-05-06',
       'Full EMS', 'postponed',
       'Planned production shutdown moved the audit window; reschedule H1 2027',
       null, timestamptz '2026-01-15 09:00+00')
    ) t(ord, palias, atype, ebody, dstart, dend, scope, status, reason, issued, created)
    order by ord
  loop
    v_plant := case r.palias when 'P1' then v_p1 when 'P2' then v_p2
                             when 'P3' then v_p3 when 'P4' then v_p4 else v_p5 end;
    insert into public.act_audits
      (plant_id, audit_type, external_body, scheduled_start, scheduled_end, lead_auditor,
       scope, status, status_reason, issued_at, created_by, created_at)
    values (v_plant, r.atype, r.ebody, r.dstart, r.dend, v_uid,
            r.scope, r.status, r.reason, r.issued, v_uid, r.created);
  end loop;

  ---------------------------------------------------------------------------
  -- 3. Findings. requires_capa is rule-normalized by the BEFORE INSERT trigger
  --    (major/minor always true, recommendation always false); the value here
  --    only decides observations.
  ---------------------------------------------------------------------------
  for r in
    select * from (values
      -- AUD-001 — P1, score 89
      (1,  'AUD-001', 'minor_nc',       true,  '8.1',            'Wastewater',
       'pH neutralization step before sewer discharge not logged on night shifts; no record for 11 of 30 sampled nights'),
      (2,  'AUD-001', 'minor_nc',       true,  '7.5',            'Waste Management',
       'Hazardous waste drums in interim store missing accumulation start dates on labels'),
      (3,  'AUD-001', 'observation',    true,  '8.2',            'Outdoor Areas',
       'Tank farm spill kit incomplete: absorbent booms missing, last check tag 8 months old'),
      (4,  'AUD-001', 'recommendation', false, '9.1.1',          'Utilities & Energy',
       'Consider sub-metering compressed air to quantify leakage losses'),
      -- AUD-002 — P2, score 79
      (5,  'AUD-002', 'major_nc',       true,  '6.1.3 / 9.1.2',  'Production',
       'Air permit condition (annual scrubber stack test) not performed for 2022; legal register not updated with the 2023 permit amendment'),
      (6,  'AUD-002', 'minor_nc',       true,  '7.2',            'Waste Management',
       'Two new operators handling hazardous waste without documented training'),
      (7,  'AUD-002', 'observation',    false, '6.2',            'Offices',
       'Environmental objectives not communicated at shopfloor boards'),
      (8,  'AUD-002', 'recommendation', false, '8.1',            'Utilities & Energy',
       'Evaluate heat recovery from the purified-water plant'),
      -- AUD-003 — P3, score 89
      (9,  'AUD-003', 'minor_nc',       true,  '9.1.1',          'Laboratories',
       'Wastewater analyzer calibration overdue by 3 months; no calibration status tag on the instrument'),
      (10, 'AUD-003', 'minor_nc',       true,  '8.1',            'Warehouse & Logistics',
       'Oxidizers staged next to flammables in receiving area during overnight holding'),
      (11, 'AUD-003', 'observation',    true,  '7.4',            'Production',
       'Contractors start shutdown maintenance without an environmental briefing'),
      (12, 'AUD-003', 'recommendation', false, '6.1.2',          'Waste Management',
       'Pilot solvent recovery for the IPA waste stream'),
      -- AUD-004 — P4, external (TÜV SÜD), score 94
      (13, 'AUD-004', 'minor_nc',       true,  '8.2',            'Outdoor Areas',
       'Annual tank-farm spill drill not performed in 2023 or 2024'),
      (14, 'AUD-004', 'observation',    true,  '9.1.2',          'Offices',
       'Compliance evaluation records do not state the method or criteria applied'),
      (15, 'AUD-004', 'recommendation', false, '6.1.2',          'Production',
       'Update the aspects register for the new coating line before the next surveillance'),
      -- AUD-005 — P5, score 93
      (16, 'AUD-005', 'minor_nc',       true,  '8.1',            'Utilities & Energy',
       'Refrigerant leak checks on the chiller plant below required F-Gas frequency'),
      (17, 'AUD-005', 'observation',    true,  '7.5',            'Wastewater',
       'Discharge monitoring results kept in a personal spreadsheet outside the controlled system'),
      (18, 'AUD-005', 'observation',    true,  '8.1',            'Maintenance',
       'Waste-oil collection points at two workshops without drip trays'),
      (19, 'AUD-005', 'recommendation', false, '7.5',            'Laboratories',
       'Digitize SDS access at lab benches'),
      -- AUD-006 — P2, score 79
      (20, 'AUD-006', 'major_nc',       true,  '9.1.1 / 10.2',   'Production',
       'Scrubber differential-pressure monitoring gaps recur on weekend shifts — repeat of the AUD-002 monitoring theme, escalated to major'),
      (21, 'AUD-006', 'minor_nc',       true,  '6.1.2',          'Production',
       'Aspects register not updated after the solvent recovery unit installation'),
      (22, 'AUD-006', 'observation',    true,  '8.2',            'Warehouse & Logistics',
       'Emergency shower in the drum store blocked by pallets during the audit walk'),
      (23, 'AUD-006', 'recommendation', false, '9.1.1',          'Offices',
       'Join the corporate energy-monitoring rollout early')
    ) t(ord, audit_code, cls, req, clause, area, title)
    order by ord
  loop
    insert into public.act_findings (audit_id, classification, requires_capa, clause, area_id, title)
    values ((select id from public.act_audits where audit_code = r.audit_code),
            r.cls, r.req, r.clause,
            (select id from public.act_areas where name = r.area),
            r.title);
  end loop;

  ---------------------------------------------------------------------------
  -- 4. CAPAs — CAPA-001 .. CAPA-018. Audit-born CAPAs inherit area, title and
  --    problem description from their finding exactly as act_issue_audit does;
  --    the two standalone CAPAs carry their own. Responsible auditor: Zyad.
  --    Priorities follow classification (major→high, minor→medium,
  --    observation→low) except CAPA-012, raised low→medium by the auditor.
  ---------------------------------------------------------------------------
  for r in
    select * from (values
      (1,  'P1', 'AUD-001', 1, 'internal_audit', null::text, null::text, null::text, null::text,
       'medium', 'SOP lacked a night-shift logging step and no automated capture existed; after reopen: manual logging is unreliable at low staffing — data capture must be automatic.',
       'closed', date '2023-04-03', date '2024-04-15', 'passed'::text, 1, 'assigned',
       timestamptz '2023-03-20 09:00+00', timestamptz '2024-04-15 09:00+00'),
      (2,  'P1', 'AUD-001', 2, 'internal_audit', null, null, null, null,
       'medium', 'No labeling step at the point of waste generation.',
       'closed', date '2023-04-03', date '2023-09-12', 'passed', 0, 'assigned',
       timestamptz '2023-03-20 09:00+00', timestamptz '2023-09-12 09:00+00'),
      (3,  'P1', 'AUD-001', 3, 'internal_audit', null, null, null, null,
       'low', 'Spill-kit checks had no owner after area reorganisation.',
       'closed', date '2023-04-03', date '2023-07-28', 'passed', 0, 'assigned',
       timestamptz '2023-03-20 09:00+00', timestamptz '2023-07-28 09:00+00'),
      (4,  'P2', 'AUD-002', 1, 'internal_audit', null, null, null, null,
       'high', 'Compliance calendar died with the departing engineer; no deputy rule.',
       'closed', date '2023-10-10', date '2024-03-31', 'passed', 0, 'assigned',
       timestamptz '2023-09-26 09:00+00', timestamptz '2024-03-31 09:00+00'),
      (5,  'P2', 'AUD-002', 2, 'internal_audit', null, null, null, null,
       'medium', 'Onboarding matrix missing the hazardous-waste module.',
       'closed', date '2023-10-10', date '2024-02-28', 'passed', 0, 'assigned',
       timestamptz '2023-09-26 09:00+00', timestamptz '2024-02-28 09:00+00'),
      (6,  'P3', 'AUD-003', 1, 'internal_audit', null, null, null, null,
       'medium', 'Calibration handled ad hoc without contract or tagging.',
       'closed', date '2024-06-04', date '2024-11-29', 'passed', 0, 'assigned',
       timestamptz '2024-05-21 09:00+00', timestamptz '2024-11-29 09:00+00'),
      -- CAPA-007: awaiting its effectiveness check on 20 Aug 2026
      (7,  'P3', 'AUD-003', 2, 'internal_audit', null, null, null, null,
       'medium', 'Receiving area had no segregation layout for overnight staging.',
       'effectiveness_check', date '2024-06-04', date '2026-08-20', null, 0, 'assigned',
       timestamptz '2024-05-21 09:00+00', null),
      (8,  'P3', 'AUD-003', 3, 'internal_audit', null, null, null, null,
       'low', 'Permit-to-work lacked an environmental briefing step.',
       'closed', date '2024-06-04', date '2024-10-10', 'passed', 0, 'assigned',
       timestamptz '2024-05-21 09:00+00', timestamptz '2024-10-10 09:00+00'),
      -- CAPA-009: action 1 done 10 Jul 2026, sitting in the verification queue
      (9,  'P4', 'AUD-004', 1, 'external_audit', null, null, null, null,
       'medium', 'Drill ownership unassigned after security outsourcing.',
       'in_progress', date '2024-10-29', null, null, 0, 'assigned',
       timestamptz '2024-10-15 09:00+00', null),
      (10, 'P4', 'AUD-004', 2, 'external_audit', null, null, null, null,
       'low', 'Evaluation template had no method field.',
       'closed', date '2024-10-29', date '2025-04-25', 'passed', 0, 'assigned',
       timestamptz '2024-10-15 09:00+00', timestamptz '2025-04-25 09:00+00'),
      (11, 'P5', 'AUD-005', 1, 'internal_audit', null, null, null, null,
       'medium', 'F-Gas schedule not transferred into the maintenance system.',
       'in_progress', date '2025-03-04', null, null, 0, 'assigned',
       timestamptz '2025-02-18 09:00+00', null),
      -- CAPA-012: overdue since 30 Jun 2026, open extension request
      (12, 'P5', 'AUD-005', 2, 'internal_audit', null, null, null, null,
       'medium', 'No controlled home for discharge data; single-person dependency.',
       'in_progress', date '2025-03-04', null, null, 0, 'assigned',
       timestamptz '2025-02-18 09:00+00', null),
      (13, 'P5', 'AUD-005', 3, 'internal_audit', null, null, null, null,
       'low', 'Drip trays never specified for satellite collection points.',
       'closed', date '2025-03-04', date '2025-07-31', 'passed', 0, 'assigned',
       timestamptz '2025-02-18 09:00+00', timestamptz '2025-07-31 09:00+00'),
      -- CAPA-014: returned 10 Jul 2026, resubmitted 28 Jul — in the approval queue
      (14, 'P2', 'AUD-006', 1, 'internal_audit', null, null, null, null,
       'high', 'Weekend shift handover omits scrubber checks; monitoring rests on one weekday role (root cause of the repeat).',
       'plan_submitted', date '2025-10-14', null, null, 0, 'assigned',
       timestamptz '2025-09-30 09:00+00', null),
      -- CAPA-015: plan overdue since 14 Oct 2025
      (15, 'P2', 'AUD-006', 2, 'internal_audit', null, null, null, null,
       'medium', 'Management-of-change checklist has no aspects-register trigger.',
       'awaiting_plan', date '2025-10-14', null, null, 0, 'assigned',
       timestamptz '2025-09-30 09:00+00', null),
      (16, 'P2', 'AUD-006', 3, 'internal_audit', null, null, null, null,
       'low', 'Drum store used as pallet overflow; no floor marking.',
       'in_progress', date '2025-10-14', null, null, 0, 'assigned',
       timestamptz '2025-09-30 09:00+00', null),
      -- CAPA-017: standalone, authority inspection (Mode A)
      (17, 'P1', null, null, 'authority_inspection',
       'WIOŚ inspection, protocol of 05 Mar 2026',
       'Stormwater outfall sampling not performed as required — two 2025 samples missed',
       'The WIOŚ inspection protocol of 05 Mar 2026 records that the required stormwater outfall sampling was not performed on two occasions in 2025.',
       'Outdoor Areas',
       'high', 'Outfall access was never engineered; sampling depended on weather-safe improvisation.',
       'in_progress', date '2026-03-24', null, null, 0, 'assigned',
       timestamptz '2026-03-10 09:00+00', null),
      -- CAPA-018: standalone, incident, Mode B backfill (auditor_entered)
      (18, 'P4', null, null, 'incident',
       'Diesel spill at loading bay 2, 12 Jun 2026',
       'Diesel spill at loading bay 2 during contractor refuelling',
       'Diesel escaped the bund at loading bay 2 during contractor refuelling on 12 Jun 2026; the bund joint did not retain the spill.',
       'Outdoor Areas',
       'medium', 'Bund joint sealant past service life; contractor refuelling procedure silent on drip control.',
       'in_progress', date '2026-06-30', null, null, 0, 'auditor_entered',
       timestamptz '2026-06-16 09:00+00', null)
    ) t(ord, palias, audit_code, finding_no, source, origin_ref, title_own, problem_own, area_own,
        priority, root_cause, status, plan_due, eff_date, eff_result, reopens, entry_mode,
        created, closed)
    order by ord
  loop
    v_plant := case r.palias when 'P1' then v_p1 when 'P2' then v_p2
                             when 'P3' then v_p3 when 'P4' then v_p4 else v_p5 end;
    v_find := null; v_area := null; v_title := null; v_desc := null;
    if r.audit_code is not null then
      select f.id, f.area_id, f.title, f.description
        into v_find, v_area, v_title, v_desc
        from public.act_findings f
       where f.audit_id = (select id from public.act_audits where audit_code = r.audit_code)
         and f.finding_no = r.finding_no;
      if v_find is null then
        raise exception 'seed: finding % of % not found', r.finding_no, r.audit_code;
      end if;
    end if;

    insert into public.act_capas
      (plant_id, finding_id, source, origin_reference, area_id, title, problem_description,
       priority, responsible_auditor, root_cause, status, plan_due_date,
       effectiveness_check_date, effectiveness_result, reopen_count, entry_mode,
       created_by, created_at, closed_at)
    values
      (v_plant, v_find, r.source, r.origin_ref,
       coalesce((select id from public.act_areas where name = r.area_own), v_area),
       coalesce(r.title_own, v_title),
       coalesce(r.problem_own, v_desc),
       r.priority, v_uid, r.root_cause, r.status, r.plan_due,
       r.eff_date, r.eff_result, r.reopens, r.entry_mode,
       v_uid, r.created, r.closed);
  end loop;

  ---------------------------------------------------------------------------
  -- 5. Actions. responsible_person is the literal 'Unknown' throughout (plant
  --    assignees to be named later). Extended actions are inserted with their
  --    ORIGINAL due date — step 6 files the extension request (which snapshots
  --    old_due_date from the action row) and step 7 moves the date, exactly as
  --    the live flow does. CAPA-015 has no actions: its plan is still overdue.
  ---------------------------------------------------------------------------
  for r in
    select * from (values
      (1,  'CAPA-001', 'Revise discharge SOP with explicit night-shift pH logging step',
       date '2023-05-15', 'verified', timestamptz '2023-05-12 09:00+00', timestamptz '2023-05-26 09:00+00', null::text, timestamptz '2023-04-05 09:00+00'),
      (2,  'CAPA-001', 'Retrain all shift operators on the revised SOP',
       date '2023-05-15', 'verified', timestamptz '2023-05-10 09:00+00', timestamptz '2023-05-26 09:00+00', null, timestamptz '2023-04-05 09:00+00'),
      -- action 3 belongs to the post-reopen plan, approved 10 Nov 2023
      (3,  'CAPA-001', 'Automate pH data capture to LIMS with out-of-range alarm',
       date '2024-01-15', 'verified', timestamptz '2024-01-20 09:00+00', timestamptz '2024-01-26 09:00+00', null, timestamptz '2023-11-10 09:00+00'),
      (4,  'CAPA-002', 'Pre-printed accumulation-date labels at all generation points',
       date '2023-05-15', 'verified', timestamptz '2023-05-08 09:00+00', timestamptz '2023-05-22 09:00+00', null, timestamptz '2023-04-12 09:00+00'),
      (5,  'CAPA-002', 'Weekly drum-store label check added to EHS round',
       date '2023-05-15', 'verified', timestamptz '2023-05-08 09:00+00', timestamptz '2023-05-22 09:00+00', null, timestamptz '2023-04-12 09:00+00'),
      (6,  'CAPA-003', 'Restock tank farm spill kit; monthly checklist with named owner',
       date '2023-04-30', 'verified', timestamptz '2023-04-28 09:00+00', timestamptz '2023-05-05 09:00+00', null, timestamptz '2023-04-12 09:00+00'),
      -- CAPA-004 action 1: extended to 20 Dec 2023 in step 7
      (7,  'CAPA-004', 'Commission the overdue scrubber stack test',
       date '2023-11-30', 'verified', timestamptz '2023-12-18 09:00+00', timestamptz '2023-12-21 09:00+00', null, timestamptz '2023-10-17 09:00+00'),
      (8,  'CAPA-004', 'Compliance obligations calendar with deputy rule; update legal register',
       date '2023-11-30', 'verified', timestamptz '2023-11-22 09:00+00', timestamptz '2023-12-21 09:00+00', null, timestamptz '2023-10-17 09:00+00'),
      (9,  'CAPA-005', 'Document hazardous-waste training for both operators; fix onboarding matrix',
       date '2023-11-15', 'verified', timestamptz '2023-11-14 09:00+00', timestamptz '2023-11-30 09:00+00', null, timestamptz '2023-10-17 09:00+00'),
      (10, 'CAPA-006', 'Calibration contract for the analyzer; status tags on all monitored instruments',
       date '2024-07-31', 'verified', timestamptz '2024-07-25 09:00+00', timestamptz '2024-08-30 09:00+00', null, timestamptz '2024-06-10 09:00+00'),
      -- CAPA-007 action 1: extended to 31 Mar 2026 in step 7
      (11, 'CAPA-007', 'Rebuild receiving layout with segregation zones; floor marking',
       date '2025-11-30', 'verified', timestamptz '2026-04-28 09:00+00', timestamptz '2026-05-12 09:00+00', null, timestamptz '2024-06-10 09:00+00'),
      (12, 'CAPA-007', 'WMS rule blocking oxidizer/flammable co-staging',
       date '2026-03-31', 'verified', timestamptz '2026-04-28 09:00+00', timestamptz '2026-05-12 09:00+00', null, timestamptz '2024-06-10 09:00+00'),
      (13, 'CAPA-008', 'Environmental briefing added to permit-to-work for contractors',
       date '2024-06-30', 'verified', timestamptz '2024-06-28 09:00+00', timestamptz '2024-07-15 09:00+00', null, timestamptz '2024-06-10 09:00+00'),
      -- CAPA-009 action 1: extended to 30 Jun 2026 in step 7; done, awaiting verification
      (14, 'CAPA-009', 'Conduct tank-farm spill drill with municipal fire brigade',
       date '2025-06-30', 'done', timestamptz '2026-07-10 09:00+00', null, null, timestamptz '2024-12-09 09:00+00'),
      (15, 'CAPA-009', 'Annual drill in EHS calendar with named owner and deputy',
       date '2026-09-30', 'in_progress', null, null, null, timestamptz '2024-12-09 09:00+00'),
      (16, 'CAPA-010', 'Compliance evaluation template updated with method and criteria fields',
       date '2025-01-15', 'verified', timestamptz '2025-01-10 09:00+00', timestamptz '2025-01-20 09:00+00', null, timestamptz '2024-12-09 09:00+00'),
      (17, 'CAPA-011', 'Load F-Gas leak-check schedule into the maintenance system',
       date '2026-10-15', 'in_progress', null, null, null, timestamptz '2025-03-12 09:00+00'),
      (18, 'CAPA-011', 'Close 2025 leak-check gaps and file records',
       date '2026-11-30', 'in_progress', null, null, null, timestamptz '2025-03-12 09:00+00'),
      -- CAPA-012 action 1: rejected at verification 05 Jun 2026, back in progress, now overdue
      (19, 'CAPA-012', 'Migrate discharge monitoring records into the controlled system; retire the spreadsheet',
       date '2026-06-30', 'in_progress', null, null,
       'Verification rejected: screenshot evidence is not sufficient. Resubmit with the controlled-system record and the signed data-transfer log.',
       timestamptz '2025-03-12 09:00+00'),
      (20, 'CAPA-013', 'Install drip trays at both waste-oil collection points',
       date '2025-04-30', 'verified', timestamptz '2025-04-25 09:00+00', timestamptz '2025-04-30 09:00+00', null, timestamptz '2025-03-12 09:00+00'),
      -- CAPA-014: plan submitted, so its actions are still drafts
      (21, 'CAPA-014', 'Add scrubber ΔP checks to weekend handover; second trained monitor per weekend shift',
       date '2026-10-31', 'draft', null, null, null, timestamptz '2026-07-28 09:00+00'),
      (22, 'CAPA-014', 'Auto-alarm on ΔP excursion to shift lead phone',
       date '2026-11-30', 'draft', null, null, null, timestamptz '2026-07-28 09:00+00'),
      -- CAPA-016 action 1: finished late on purpose (done 10 Dec vs due 30 Nov 2025),
      -- so the on-time closure rate is not 100%
      (23, 'CAPA-016', 'Clear and floor-mark the emergency shower zone',
       date '2025-11-30', 'verified', timestamptz '2025-12-10 09:00+00', timestamptz '2025-12-15 09:00+00', null, timestamptz '2025-10-20 09:00+00'),
      (24, 'CAPA-016', 'Weekly drum-store housekeeping check incl. shower access',
       date '2026-08-18', 'in_progress', null, null, null, timestamptz '2025-10-20 09:00+00'),
      (25, 'CAPA-017', 'Engineer safe access platform at the stormwater outfall',
       date '2026-06-30', 'verified', timestamptz '2026-07-15 09:00+00', timestamptz '2026-07-20 09:00+00', null, timestamptz '2026-03-24 09:00+00'),
      (26, 'CAPA-017', 'Update the sampling plan; recover the two missed 2025 samples via agreed substitute schedule',
       date '2026-08-31', 'in_progress', null, null, null, timestamptz '2026-03-24 09:00+00'),
      (27, 'CAPA-018', 'Repair bund joint at loading bay 2',
       date '2026-06-30', 'verified', timestamptz '2026-06-30 09:00+00', timestamptz '2026-07-03 09:00+00', null, timestamptz '2026-06-16 09:00+00'),
      (28, 'CAPA-018', 'Retrain logistics contractors on refuelling drip control',
       date '2026-09-15', 'in_progress', null, null, null, timestamptz '2026-06-16 09:00+00')
    ) t(ord, capa_code, descr, due, status, done, verified, rejection, created)
    order by ord
  loop
    insert into public.act_actions
      (capa_id, description, responsible_person, due_date, status, done_at,
       verified_at, verified_by, last_rejection_comment, created_at)
    values
      ((select id from public.act_capas where capa_code = r.capa_code),
       r.descr, 'Unknown', r.due, r.status, r.done,
       r.verified, case when r.verified is not null then v_uid end,
       r.rejection, r.created);
  end loop;

  ---------------------------------------------------------------------------
  -- 6. Extension requests. Filed while the action still carries its original
  --    due date: the BEFORE INSERT trigger snapshots old_due_date from the
  --    action row and ignores whatever the caller passes, so this must run
  --    before step 7.
  ---------------------------------------------------------------------------
  for r in
    select * from (values
      (1, 'CAPA-004', 1, date '2023-12-20', 'Accredited stack-test lab availability',
       'approved', timestamptz '2023-11-15 09:00+00', timestamptz '2023-11-20 09:00+00'),
      (2, 'CAPA-007', 1, date '2026-03-31', 'Layout rebuild coupled to the warehouse racking project',
       'approved', timestamptz '2025-11-12 09:00+00', timestamptz '2025-11-18 09:00+00'),
      (3, 'CAPA-009', 1, date '2026-06-30',
       'Fire brigade availability and site construction; drill combined with the 2026 emergency exercise',
       'approved', timestamptz '2025-06-05 09:00+00', timestamptz '2025-06-12 09:00+00'),
      -- still open today: sits in the auditor's extension queue
      (4, 'CAPA-012', 1, date '2026-09-30', 'LIMS integration slipped to the Q3 vendor release',
       'open', timestamptz '2026-06-25 09:00+00', null::timestamptz)
    ) t(ord, capa_code, action_no, proposed, justification, status, created, decided)
    order by ord
  loop
    insert into public.act_extension_requests
      (action_id, old_due_date, proposed_due_date, justification, status,
       created_by, created_at, decided_by, decided_at)
    select a.id, a.due_date, r.proposed, r.justification, r.status,
           v_uid, r.created,
           case when r.decided is not null then v_uid end, r.decided
      from public.act_actions a
     where a.capa_id = (select id from public.act_capas where capa_code = r.capa_code)
       and a.action_no = r.action_no;
  end loop;

  ---------------------------------------------------------------------------
  -- 7. Apply the three approved extensions to their actions.
  ---------------------------------------------------------------------------
  update public.act_actions a
     set due_date = e.proposed_due_date
    from public.act_extension_requests e
   where e.action_id = a.id and e.status = 'approved';

  ---------------------------------------------------------------------------
  -- 8. Comments — all authored by Zyad (no plant accounts exist yet). The
  --    system-style entries (effectiveness fail, verification rejection, plan
  --    return) are inserted directly with the texts from the seed dataset.
  ---------------------------------------------------------------------------
  insert into public.act_comments (capa_id, author, body, created_at)
  select (select id from public.act_capas where capa_code = t.capa_code), v_uid, t.body, t.at
    from (values
      ('CAPA-001',
       'Effectiveness check failed: September night-shift logs show the same gaps. Manual logging is not a reliable control at low staffing — reopened; the revised plan must remove the manual dependency.',
       timestamptz '2023-10-20 09:00+00'),
      ('CAPA-012',
       'Verification rejected: screenshot evidence is not sufficient. Resubmit with the controlled-system record and the signed data-transfer log.',
       timestamptz '2026-06-05 09:00+00'),
      ('CAPA-014',
       'Returned: the root cause restates the symptom. Analyze why weekend monitoring differs from weekday — staffing, handover, or competence — and rebuild the actions from that.',
       timestamptz '2026-07-10 09:00+00'),
      ('CAPA-015',
       'Plan is seven months overdue. This is a register-integrity finding with a repeat risk at the next surveillance — escalating; plan expected within two weeks.',
       timestamptz '2026-05-12 09:00+00'),
      ('CAPA-017',
       'Authority deadline is firm. On-site verification will be part of AUD-007 in November.',
       timestamptz '2026-03-24 09:00+00')
    ) t(capa_code, body, at);

  ---------------------------------------------------------------------------
  -- 9. Change log. Backfilled so the Change Log view reflects this history
  --    instead of starting empty. Every event is derived from a fact already
  --    stated in the seed dataset — no invented transitions.
  ---------------------------------------------------------------------------

  -- audits issued
  insert into public.act_change_log (entity_type, entity_id, event, actor, details, created_at)
  select 'audit', a.id, 'audit_issued', v_uid,
         jsonb_build_object('audit_code', a.audit_code,
           'capa_count', (select count(*) from public.act_capas c
                            join public.act_findings f on f.id = c.finding_id
                           where f.audit_id = a.id)),
         a.issued_at
    from public.act_audits a where a.status = 'issued';

  -- AUD-008 postponed
  insert into public.act_change_log (entity_type, entity_id, event, actor, details, created_at)
  select 'audit', a.id, 'status_change', v_uid,
         jsonb_build_object('audit_code', a.audit_code, 'from', 'planned', 'to', 'postponed',
                            'reason', a.status_reason),
         timestamptz '2026-04-20 09:00+00'
    from public.act_audits a where a.audit_code = 'AUD-008';

  -- CAPAs created
  insert into public.act_change_log (entity_type, entity_id, event, actor, details, created_at)
  select 'capa', c.id, 'capa_created', v_uid,
         jsonb_build_object('capa_code', c.capa_code, 'plant_id', c.plant_id,
                            'source', c.source, 'entry_mode', c.entry_mode),
         c.created_at
    from public.act_capas c;

  -- plan submitted / returned / approved, on the dates given in the dataset
  insert into public.act_change_log (entity_type, entity_id, event, actor, details, created_at)
  select 'capa', c.id, t.event, v_uid, jsonb_build_object('capa_code', c.capa_code), t.at
    from (values
      ('CAPA-001', 'plan_approved',  timestamptz '2023-04-05 09:00+00'),
      ('CAPA-001', 'plan_approved',  timestamptz '2023-11-10 09:00+00'),
      ('CAPA-002', 'plan_approved',  timestamptz '2023-04-12 09:00+00'),
      ('CAPA-003', 'plan_approved',  timestamptz '2023-04-12 09:00+00'),
      ('CAPA-004', 'plan_approved',  timestamptz '2023-10-17 09:00+00'),
      ('CAPA-005', 'plan_approved',  timestamptz '2023-10-17 09:00+00'),
      ('CAPA-006', 'plan_approved',  timestamptz '2024-06-10 09:00+00'),
      ('CAPA-007', 'plan_approved',  timestamptz '2024-06-10 09:00+00'),
      ('CAPA-008', 'plan_approved',  timestamptz '2024-06-10 09:00+00'),
      ('CAPA-009', 'plan_approved',  timestamptz '2024-12-09 09:00+00'),
      ('CAPA-010', 'plan_approved',  timestamptz '2024-12-09 09:00+00'),
      ('CAPA-011', 'plan_approved',  timestamptz '2025-03-12 09:00+00'),
      ('CAPA-012', 'plan_approved',  timestamptz '2025-03-12 09:00+00'),
      ('CAPA-013', 'plan_approved',  timestamptz '2025-03-12 09:00+00'),
      ('CAPA-014', 'plan_submitted', timestamptz '2026-07-06 09:00+00'),
      ('CAPA-014', 'plan_returned',  timestamptz '2026-07-10 09:00+00'),
      ('CAPA-014', 'plan_submitted', timestamptz '2026-07-28 09:00+00'),
      ('CAPA-016', 'plan_approved',  timestamptz '2025-10-20 09:00+00'),
      ('CAPA-017', 'plan_approved',  timestamptz '2026-03-24 09:00+00'),
      ('CAPA-018', 'plan_approved',  timestamptz '2026-06-16 09:00+00')
    ) t(capa_code, event, at)
    join public.act_capas c on c.capa_code = t.capa_code;

  -- actions done / verified
  insert into public.act_change_log (entity_type, entity_id, event, actor, details, created_at)
  select 'action', a.id, 'action_done', v_uid,
         jsonb_build_object('capa_code', c.capa_code, 'action_no', a.action_no,
                            'due_date', a.due_date),
         a.done_at
    from public.act_actions a join public.act_capas c on c.id = a.capa_id
   where a.done_at is not null;

  insert into public.act_change_log (entity_type, entity_id, event, actor, details, created_at)
  select 'action', a.id, 'action_verified', v_uid,
         jsonb_build_object('capa_code', c.capa_code, 'action_no', a.action_no),
         a.verified_at
    from public.act_actions a join public.act_capas c on c.id = a.capa_id
   where a.verified_at is not null;

  -- verification rejected — CAPA-012 action 1
  insert into public.act_change_log (entity_type, entity_id, event, actor, details, created_at)
  select 'action', a.id, 'action_rejected', v_uid,
         jsonb_build_object('capa_code', 'CAPA-012', 'action_no', a.action_no,
                            'comment', a.last_rejection_comment),
         timestamptz '2026-06-05 09:00+00'
    from public.act_actions a
   where a.capa_id = (select id from public.act_capas where capa_code = 'CAPA-012')
     and a.action_no = 1;

  -- effectiveness scheduled when the CAPA's last action was verified
  insert into public.act_change_log (entity_type, entity_id, event, actor, details, created_at)
  select 'capa', c.id, 'effectiveness_scheduled', v_uid,
         jsonb_build_object('capa_code', c.capa_code,
                            'effectiveness_check_date', c.effectiveness_check_date),
         (select max(a.verified_at) from public.act_actions a where a.capa_id = c.id)
    from public.act_capas c
   where c.effectiveness_check_date is not null
     and exists (select 1 from public.act_actions a
                  where a.capa_id = c.id and a.verified_at is not null);

  -- effectiveness passed → closed
  insert into public.act_change_log (entity_type, entity_id, event, actor, details, created_at)
  select 'capa', c.id, 'effectiveness_passed', v_uid,
         jsonb_build_object('capa_code', c.capa_code,
                            'effectiveness_check_date', c.effectiveness_check_date),
         c.closed_at
    from public.act_capas c where c.effectiveness_result = 'passed';

  -- CAPA-001: effectiveness failed 20 Oct 2023 → reopened
  insert into public.act_change_log (entity_type, entity_id, event, actor, details, created_at)
  select 'capa', c.id, 'capa_reopened', v_uid,
         jsonb_build_object('capa_code', c.capa_code, 'reopen_count', 1,
           'reason', 'Effectiveness check failed: night-shift logging gaps recurred'),
         timestamptz '2023-10-20 09:00+00'
    from public.act_capas c where c.capa_code = 'CAPA-001';

  -- extension requests and decisions
  insert into public.act_change_log (entity_type, entity_id, event, actor, details, created_at)
  select 'extension_request', e.id, 'extension_requested', v_uid,
         jsonb_build_object('action_id', e.action_id, 'old_due_date', e.old_due_date,
                            'proposed_due_date', e.proposed_due_date),
         e.created_at
    from public.act_extension_requests e;

  insert into public.act_change_log (entity_type, entity_id, event, actor, details, created_at)
  select 'extension_request', e.id, 'extension_approved', v_uid,
         jsonb_build_object('action_id', e.action_id, 'old_due_date', e.old_due_date,
                            'new_due_date', e.proposed_due_date),
         e.decided_at
    from public.act_extension_requests e where e.status = 'approved';

  ---------------------------------------------------------------------------
  -- 10. Sequences: 8 audits and 18 CAPAs were drawn, so the next live records
  --     are AUD-009 and CAPA-019. Asserted rather than assumed.
  ---------------------------------------------------------------------------
  if (select last_value from public.act_audit_code_seq) <> 8
     or (select last_value from public.act_capa_code_seq) <> 18 then
    raise exception 'unexpected sequence state after seeding (audit=%, capa=%)',
      (select last_value from public.act_audit_code_seq),
      (select last_value from public.act_capa_code_seq);
  end if;

  perform set_config('act.workflow', '', true);
end;
$$;
