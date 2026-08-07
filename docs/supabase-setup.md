# Supabase Setup — "The Corporate Space"

**Project:** The Corporate Space — `vbtuzjprzusqsxawmgyl` — https://vbtuzjprzusqsxawmgyl.supabase.co — region `eu-central-1` (Frankfurt), Postgres 17, Free plan (pauses after ~1 week idle; Pro upgrade is a pre-rollout task).

This file is the schema source of truth for tools built on this project. Read it before any database work; verify the live schema via MCP before creating anything; update it at every save point that touches the database.

> **Provenance note (07 August 2026):** the copy seeded from the Decarbonization Roadmap build was not uploaded to the ACT repo, so this file was regenerated at the start of the ACT build from the live schema (verified via MCP, migrations through `0021_compat_view_ec_user_roles`). Part 1 documents the pre-existing shared state ACT must never touch; Part 2 documents everything ACT added.

---

## Part 1 — Pre-existing shared state (through migration 0021) — PROTECTED

No schema changes, no RLS changes, no redeploys to any of this. Everything ACT creates is additive and `act_`/`act-` prefixed.

### Tables (public schema, all RLS-enabled)
| Table | Owner tool | Notes |
|---|---|---|
| `submissions` | Supplier Portal | one row per supplier submission |
| `questionnaire_responses` | Supplier Portal | fill-here questionnaire answers |
| `user_roles` | Emissions Platform / Roadmap | shared authorization for `esg_admin` / `plant_manager` / `sourcing_manager`; email PK, user_id → auth.users, plant_id → tc_plants |
| `tc_plants` | Emissions Platform | plant register: plant_id text PK (TC-FAC-001…005 + a leftover TC-FAC-006 "TEst" test row), plant_name, country, state ('Active', retire-not-delete). ACT reads it ONLY via `act_list_plants()`; never writes; no new policies on it |
| `ec_emission_factors`, `ec_ef_plant_applicability`, `ec_submissions`, `ec_submission_lines`, `ec_comments`, `ec_restatements` | Emissions Platform | |
| `dr_projects`, `dr_annual_inventory`, `dr_comments` | Decarbonization Roadmap | |

### Functions / triggers / views
- `ec_private` schema: `auth_ec_role()`, `auth_ec_plant_id()`, `auth_ec_is_admin()`, `auth_ec_manages_plant(text)` — SECURITY DEFINER helpers over `user_roles`.
- `public`: `handle_new_ec_user()` (+ trigger `on_auth_user_created_ec` on auth.users), `ec_link_pending_users()`, the `ec_*` workflow RPCs, the `dr_*` workflow/aggregation functions, `dr_assign_project_code()` (+ `dr_project_code_seq`), `dr_set_updated_at()`.
- Event trigger `ensure_rls` → `rls_auto_enable()`: auto-enables RLS on every new table in `public`. Consequence: every new table needs explicit policies or it is default-deny.
- View `ec_user_roles` — temporary compatibility bridge scheduled for deletion. **Never reference it.**

### Storage
- Bucket `supplier-csv-uploads` (private) — Supplier Portal, with its own policies on storage.objects.

### Edge Functions
- `invite-user` (v2) — authorizes `esg_admin` via `user_roles`, sends auth invites. Not touched by ACT.

### Auth
- Magic link via the project's Auth SMTP (Resend). Enable Signups stays ON project-wide; invite-only is enforced by membership tables + RLS in every tool.

---

## Part 2 — ACT — Audit & CAPA Tracker (migrations 0022–0030)

Migration files live in `supabase/migrations/` in the ACT repo and were applied via MCP. Everything below is `act_`-prefixed and additive.

### Authorization plumbing (0022)
- Schema `act_private` with SECURITY DEFINER helpers reading `act_user_roles` as owner (no policy recursion): `auth_act_role()`, `auth_act_plant_id()`, `auth_act_is_admin()`, `auth_act_is_auditor()` (true for auditor **or** admin — admin is a superset), `auth_act_manages_plant(text)`.
- `act_user_roles`: `email` text PK (lowercase-enforced), `user_id` uuid → auth.users ON DELETE SET NULL, `role` in ('ehs_admin','ehs_auditor','plant_ehs_rep'), `plant_id` → tc_plants (required iff rep), `created_at`. RLS: reps read own row; auditors/admin read all; admin insert/update/delete. Bootstrap: the global EHS lead (z.hatquai@gmail.com) is seeded as ehs_admin with user_id NULL — without it no API caller could create the first role row; `handle_new_act_user` links it on first sign-in.
- Trigger `on_auth_user_created_act` on auth.users → `handle_new_act_user()` — second, additive trigger alongside `on_auth_user_created_ec`; links pending rows by case-insensitive email.
- `act_link_pending_users()` — admin-callable backfill. `act_admin_link_user(p_email)` — single-email variant for the invite Edge Function (service role or admin).
- `act_list_plants()` — the only ACT read path into tc_plants (any ACT role; returns plant_id, plant_name, state).
- `act_user_email(p_user_id)` — controlled display lookup (any ACT role) so reps can render auditor names without row-level reads on act_user_roles. Build decision, documented deviation from the strict row matrix.

### Master data + logs (0023)
- `act_areas`: name unique, active boolean (deactivate, never delete). Seeded with the 10 spec areas. RLS: any ACT role reads; admin insert/update; no delete.
- `act_change_log`: entity_type, entity_id, event, actor (plain uuid default auth.uid() — deliberately NOT an auth.users FK: a SET NULL cascade would be blocked by the immutability trigger and make auth users undeletable; display resolves via `act_user_email`), details jsonb, created_at. Written ONLY by workflow functions (`act_private.log_event`) and the override audit trigger `act_log_override()` (AFTER UPDATE on audits/findings/capas/actions: when a change bypassed the workflow flag and the actor is auditor/admin, the field diff lands as `override_edit`; rep draft-window edits are not overrides and are not logged). Immutable (`act_block_mutation` trigger blocks UPDATE/DELETE for everyone). RLS: auditors/admin read; nobody inserts via API.
- `act_notification_log`: kind, entity_id, recipient_email, sent_at. Edge Functions (service role) only; immutable; admin reads. UNIQUE dedupe index on (kind, coalesce(entity_id), recipient_email) — the idempotency contract lives in the database; kinds carry their occurrence discriminator (due date, updated_at, reopen count, ISO week) so legitimate repeats are distinct kinds.

### Core tables (0024–0026)
All RLS-enabled with explicit policies; `revoke all from anon` for depth; FKs to tc_plants are read-only references. Reference codes pad to 3 digits but widen naturally past 999 (non-truncating). Each `*_files` table CHECK-constrains `file_path` into its own parent's storage prefix (`audits/{id}/…` etc.), so a metadata row can never point at another entity's files.

- `act_audits` (0024): audit_code `AUD-###` from `act_audit_code_seq` (trigger-assigned, user input overwritten), plant_id, audit_type internal/external (+external_body), standard default 'ISO 14001', scheduled_start/end, lead_auditor, scope, status (planned/in_progress/conducted/issued/postponed/cancelled), status_reason, issued_at, created_by, timestamps. Guard trigger: code/created immutable; status + status_reason + issued_at only via workflow functions. RLS: rep SELECT own plant; auditor/admin SELECT/INSERT/UPDATE all; no DELETE.
- `act_audit_files` (0024): rep SELECT own plant; auditor SELECT/INSERT; admin DELETE.
- `act_findings` (0025): per-audit `finding_no` (entry order, trigger), classification (major_nc/minor_nc/observation/recommendation), requires_capa (trigger-normalized: major/minor→true, recommendation→false, observation=auditor toggle), clause, area_id, title, description. RLS: rep SELECT own plant only when parent audit issued; auditor SELECT all, INSERT only while parent conducted, UPDATE anytime (post-issue edits are logged overrides); no DELETE. `act_finding_files` mirrors that visibility.
- `act_capas` (0026): capa_code `CAPA-###` from `act_capa_code_seq`; plant_id; finding_id nullable UNIQUE (one CAPA per finding; NULL = standalone); source enum; origin_reference; area_id; title; problem_description; priority high/medium/low; responsible_auditor (single, nullable until first touch for rep-created); root_cause; status (awaiting_plan/plan_submitted/in_progress/effectiveness_check/closed); plan_due_date (default +14 days on non-workflow inserts); effectiveness_check_date; effectiveness_result; reopen_count; entry_mode assigned/auditor_entered; created_by; timestamps; closed_at. Guard trigger: identity/lifecycle fields locked outside workflow functions; reps edit only root_cause/title/problem_description/area_id/origin_reference and only while awaiting_plan. AFTER INSERT logs `capa_created` for direct (non-workflow) inserts. RLS: rep SELECT own plant, INSERT standalone-only for own plant (finding_id null, status awaiting_plan, responsible_auditor null, created_by self), UPDATE own plant while awaiting_plan; auditor/admin all (status still guard-locked).
- `act_actions` (0026): per-CAPA `action_no` (trigger), description, responsible_person (text, v1 has no action-owner accounts), due_date, status (draft/in_progress/done/verified), progress_notes, done_at, verified_at/by, last_rejection_comment. Guard trigger: status/done/verified fields only via workflow functions; reps get full drafting edit while parent awaiting_plan + action draft, progress_notes ONLY while parent in_progress; due dates change only via approved extensions or logged auditor edits. RLS: rep SELECT/INSERT (parent awaiting_plan)/UPDATE own plant, DELETE own draft actions while parent awaiting_plan; auditor/admin all.
- `act_action_files` (0026): rep SELECT own plant, INSERT own plant while CAPA not closed; auditor SELECT/INSERT; admin DELETE.
- `act_extension_requests` (0026): action_id, old_due_date (snapshotted server-side by trigger — the permanent original-date record), proposed_due_date, justification, status open/approved/rejected, decision_comment, created_by, decided_by/at. No direct UPDATE for anyone (guard raises; `act_decide_extension` is the only path). RLS: rep SELECT/INSERT own plant (action in_progress); auditor SELECT/INSERT.
- `act_comments` (0026): capa_id, author (default auth.uid()), body, created_at. Immutable — no UPDATE/DELETE policies, grants revoked, guard trigger raises for everyone. Workflow functions write system comments (plan returned / action rejected / effectiveness failed). RLS: rep SELECT/INSERT own plant (author = self); auditor SELECT/INSERT.

### Workflow functions (0027) — the only path for every status transition
All SECURITY DEFINER, `search_path = public, pg_temp`, EXECUTE granted to authenticated (+service_role) only, self-authorizing, row-locking (FOR UPDATE), each writes `act_change_log`, each sets the transaction-local `act.workflow` GUC so guard triggers admit the change and clears it before returning.

| Function | Caller | Behavior |
|---|---|---|
| `act_set_audit_status(id, status, reason)` | auditor/admin | planned↔in_progress; planned→postponed/cancelled (reason required; cancelled terminal); postponed→planned; in_progress→conducted |
| `act_issue_audit(id, plan_due default today+14)` | auditor/admin | conducted→issued; spawns one CAPA per requires_capa finding (priority map major→high/minor→medium/obs→low; source per audit type; responsible = lead_auditor fallback caller); zero-finding audits issue cleanly; returns the CAPA list for the bundled email |
| `act_submit_plan(capa)` | rep own plant / auditor | awaiting_plan→plan_submitted; requires non-empty root_cause + ≥1 draft action |
| `act_approve_plan(capa)` | auditor/admin | plan_submitted→in_progress; draft actions→in_progress (lock point) |
| `act_return_plan(capa, comment)` | auditor/admin | plan_submitted→awaiting_plan; comment required, written to act_comments |
| `act_mark_action_done(action, note?)` | rep of that plant only | in_progress→done; sets done_at; appends note |
| `act_verify_action(action)` | auditor/admin | done→verified; last sibling verified ⇒ CAPA →effectiveness_check with date default +90 days |
| `act_reject_action(action, comment)` | auditor/admin | done→in_progress; comment required; stored on action + thread |
| `act_schedule_effectiveness(capa, date)` | auditor/admin | sets/moves the check date |
| `act_record_effectiveness(capa, passed, comment?)` | auditor/admin | pass→closed (closed_at); fail→awaiting_plan, reopen_count+1, comment required + thread, check date reset, verified actions stay locked |
| `act_request_extension(action, date, justification)` | rep own plant / auditor | creates open request; original date snapshotted; proposed must be later |
| `act_decide_extension(request, approve, comment?)` | auditor/admin | approve moves action due_date (original preserved in request); reject requires comment |
| `act_enter_approved_capa(payload)` | auditor/admin | Mode B: standalone CAPA + actions in one step, status in_progress, entry_mode auditor_entered |

### Storage (0028)
- Private bucket `act-files`; paths `audits/{id}/…`, `findings/{id}/…`, `actions/{id}/…`.
- Policies on storage.objects scoped to `bucket_id = 'act-files'` only: SELECT auditor/admin all, rep via `act_private.storage_rep_can_read(name)` (parent row must be own plant; finding files additionally require the audit issued); INSERT via `act_private.storage_can_insert(name)` (auditor/admin any valid parent; rep only `actions/…` for own-plant open CAPAs); DELETE admin only; no UPDATE.

### Hardening (0029)
EXECUTE revoked from public/anon/authenticated on all 16 ACT trigger functions (`act_*_before_insert`, `act_*_guard_update`, `act_capas_after_insert`, `act_extension_requests_after_insert`, `act_touch_updated_at`, `act_block_mutation`, `act_log_override`, `handle_new_act_user`) — removes them from the exposed `/rest/v1/rpc` surface per the security advisor; triggers still fire (privilege is checked at CREATE TRIGGER time). Mirrors the ec_ hardening pass (0013).

### Edge Functions (act-*)
| Function | Purpose | Secrets used |
|---|---|---|
| `act-invite-user` | admin-only: upserts act_user_roles + sends auth invite; links already-registered colleagues via `act_admin_link_user` | service role key (runtime-injected) |
| `act-notify` | instant notification matrix; re-verifies each event server-side; idempotent via act_notification_log (one-shot kinds forever, repeatable kinds 10-minute window) | RESEND_API_KEY, ACT_SITE_URL, ACT_FROM_EMAIL (optional), service role key |
| `act-daily` | daily 06:30 Europe/Berlin: −3 plan-due / −7 action-due / −7 effectiveness reminders; overdue days 1–6 silent; +7 bundled escalation to responsible auditor + admin | same |
| `act-digest` | Monday 07:00 Europe/Berlin per-user digest; empty digest not sent; idempotent per ISO week | same |

**Secrets to set (Supabase → Edge Functions → Secrets):** `RESEND_API_KEY` (required), `ACT_SITE_URL` (the deployed Netlify URL — used for email deep links and invite redirects), `ACT_FROM_EMAIL` (optional; defaults to Resend's onboarding sender until the ACT sender domain is decided).

### Scheduled jobs (pg_cron + pg_net — `supabase/jobs/act_cron.sql`)
pg_cron runs in UTC, so each job has two slots and the functions gate on Berlin local time (DST-proof, idempotent):
- `act-daily-slot-a/b`: 04:30 + 05:30 UTC daily → runs once at 06:30 Berlin.
- `act-digest-slot-a/b`: 05:00 + 06:00 UTC Monday → runs once at 07:00 Berlin.
The job commands call the Edge Functions via `net.http_post` with the public anon key (only to pass the JWT gate; all privileged reads use the runtime service key inside the functions). Extensions `pg_cron` and `pg_net` were enabled for this (additive, project-level).

### Demo data (0030) — REMOVABLE
`0030_seed_act_demo_data.sql` loads `docs/seed-data.md` as one removable migration ("today" for all state logic = 07 Aug 2026). It is the **single sanctioned exception** to the no-direct-status-edit rule: it is historical backfill, so it sets the transaction-local `act.workflow` GUC and inserts rows with their stated statuses and dates. Everywhere else, statuses move only through the workflow functions.

Contents: 8 audits (AUD-001..008 — 6 issued, 1 planned, 1 postponed with reason) · 23 findings across all four classifications · 18 CAPAs (CAPA-001..018 — 9 closed, 6 in_progress, 1 effectiveness_check, 1 plan_submitted, 1 awaiting_plan; 1 reopened; 1 Mode B `auditor_entered`) · 28 actions (18 verified, 1 done awaiting verification, 7 in_progress, 2 draft) · 4 extension requests (3 approved, 1 open) · 5 comments · 110 backfilled change-log rows. Sequences finish at 8 / 18, so the next live records are AUD-009 and CAPA-019.

Implementation notes:
- Rows are inserted one statement at a time inside ordered loops on purpose: codes come from sequences and `finding_no` / `action_no` are computed as max+1 in BEFORE INSERT triggers, so insertion order **is** the numbering. Everything downstream is referenced by `audit_code` / `capa_code`, never by a hardcoded uuid.
- Extended actions are inserted with their **original** due date; the extension request is filed next (`act_extension_requests_before_insert` snapshots `old_due_date` from the action row and ignores whatever the caller passes), and only then is the due date moved. Filing the request after the move would have recorded the new date as the old one.
- Plant aliases resolve at run time: `P1` = the unique active plant with `country` = Poland; `P2..P5` = the next four active plants by `plant_id` ascending. Resolved mapping is printed via `RAISE NOTICE`, along with any active plant the dataset does not use.
- Guarded: refuses to run if `act_audits` / `act_capas` are non-empty, if either code sequence has been used, or if `z.hatquai@gmail.com` is not yet linked to an `auth.users` id (every attribution column points at him). Asserts the final sequence state before finishing.
- No evidence files are seeded — `done` and `verified` actions stand without attachments.

**To remove:** `delete from public.act_change_log where entity_type in ('audit','finding','capa','action','extension_request');` then `truncate public.act_audits, public.act_capas cascade;` — safe only while no real ACT data has been entered.

### Invariants
- Statuses never change by direct table edit — guard triggers raise unless the `act.workflow` GUC is set by a workflow function in the same transaction.
- `act_comments`, `act_change_log`, `act_notification_log` are immutable for everyone including the service role.
- Reference codes are sequence-assigned; client-supplied values are overwritten.
- anon has zero access to every act_ object; an authenticated user without an act_user_roles row reads zero rows everywhere.
- tc_plants: read via `act_list_plants()` only; never written; no policies added.
