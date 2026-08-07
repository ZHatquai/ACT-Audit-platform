# ACT — Audit & CAPA Tracker

## Identity
An internal ISO 14001 audit planning and CAPA tracking system for The Corporate (five plants): two global EHS auditors and one global EHS admin plan audits, record findings, and control every corrective action to verified, effectiveness-checked closure; five plant EHS reps see only their own plant, draft and execute action plans, and upload evidence. All users are invited employees who sign in by magic link.
Tier: 3 — invited users sign in and different roles see different data, persisted to Supabase with RLS enforcing per-role access (D3+A3).
Spec version governed: v1.0 — the version of docs/product-spec.md these rules were derived from.
Position: Standalone — added to the existing Supabase project "The Corporate Space", shared with the Supplier Portal, the Emissions Platform, and the Decarbonization Roadmap; this tool builds on the existing project with additive `act_` objects only.

## Session Protocol
At the start of every session:
1. Pull the latest from main before reading anything else.
2. Check docs/product-spec.md: if its version is newer than the "Spec version governed" line above, STOP. Tell the builder: "The spec has changed since this CLAUDE.md was written — re-run the Project Governor on the revised spec before building, or these rules may contradict it." Do not build against a stale CLAUDE.md.
3. Read PROGRESS.md in the project root — it is the current state of this build. If it is missing, recreate it with the structure at the end of this section, then continue.
4. Increment the session number and update the date in PROGRESS.md.
5. If "Notes for next session" has content: repeat the notes back to the builder, treat them as this session's priorities, then clear the section.
6. If this is session 1, run First Session Setup below before any build work.

Save point — after completing any module, feature, fix, or schema change:
1. Update PROGRESS.md: current state, remaining work, build decisions, known issues.
2. If the database was touched (any table, policy, bucket, or auth change), update docs/supabase-setup.md in the same save point.
3. Commit and push to main.
4. Tell the builder in one line: "Save point committed: [what changed]."
Do not start the next piece of work before the save point is pushed. Never end a session without one — an ending session is a save point.

First Session Setup (session 1 only):
1. Create docs/ and move product-spec.md into it. Move supabase-setup.md into docs/.
2. Install the brand skill: create .claude/skills/the-corporate-brand/ and place the provided brand file there as SKILL.md.
3. Announce what moved, then commit and push before building anything.

PROGRESS.md structure (for the recreate rule): status header (Session / Last updated / Live URL), Current state, Last session (3–5 lines, replace each session), Remaining work (shrinking checklist), Build decisions (one line each), Known issues, Notes for next session.

## Commands
```
npm install
npm run dev
npm run build
```

## Tech Stack
React · Vite · Tailwind CSS · Netlify · Supabase · Resend
Deployment: GitHub → Netlify, auto-deploys from main. Netlify MCP is not active — the builder connects the repo and enters environment variables in the Netlify dashboard; remind them before the first deploy. After the first deploy, remind the builder to add the ACT domain to Supabase Auth Redirect URLs or magic links will fail.

## Arms
Email — Supabase Edge Function `act-notify` — fires on workflow events (audit issued: one bundled email per audit; CAPA assigned; plan submitted / returned / approved; action rejected; extension requested / decided; CAPA reopened; new comment) → routed to the plant rep or the CAPA's single responsible auditor per the spec's notification matrix. Invoked by the frontend after the triggering RPC succeeds; re-verifies the event server-side; idempotent via act_notification_log.
Export — browser only, no server function — CSV: CAPA register (honoring active filters) and management review summary.
Scheduled — Supabase Scheduled Edge Functions (cron) — daily 06:30 Europe/Berlin (reminders at −7 days for actions, −3 for plan due, −7 for effectiveness checks; overdue days 1–6 silent; at overdue +7 one bundled escalation to responsible auditor + admin) and Monday 07:00 Europe/Berlin (per-user digest; empty digest not sent). Placement deviates deliberately from the framework's Netlify default per the spec: privileged cross-plant reads stay inside Supabase where the service role key lives.

## Environment Variables
VITE_SUPABASE_URL — Supabase: Project Settings → API → Project URL — Netlify env var
VITE_SUPABASE_ANON_KEY — Supabase: Project Settings → API → anon / public key — Netlify env var
RESEND_API_KEY — Resend dashboard — email arm — Supabase Edge Function secret

Key storage follows function placement: the frontend reads the two VITE_ Netlify variables (anon key only; RLS is the boundary). Supabase Edge Functions read Supabase Edge Function secrets — they CANNOT read Netlify environment variables. A key in the wrong store fails silently at runtime. At session start, confirm these exist before first use; prompt the builder for any that are missing. No value ever appears in code or in any file committed to GitHub.

## Supabase
Project: "The Corporate Space" — already exists. Project URL: https://vbtuzjprzusqsxawmgyl.supabase.co
docs/supabase-setup.md is the schema source of truth. Read it before any database work, then verify the live schema via MCP before creating anything. Never recreate tables or policies that already exist. Update it at every save point that touches the database.
Plan: Free — pauses after ~1 week idle, which stops the scheduled jobs and breaks all four tools; wake in the dashboard. Pro upgrade is a pre-rollout builder task (Known Issues).

Auth: magic link, invite-only — reuses the project's existing Supabase Auth (Enable Signups stays ON; invite-only is enforced by the membership table + RLS). ACT authorization is separate from the shared `user_roles`: roles live in `act_user_roles` as 'ehs_admin', 'ehs_auditor', 'plant_ehs_rep' so one person can hold different roles across tools.
Existing table this tool reads: tc_plants — via the SECURITY DEFINER function `act_list_plants()` only. No SELECT policy is added to tc_plants; it is never written.

New tables to create (RLS auto-enabled by the `ensure_rls` trigger — ship explicit policies per table, else default-deny), then document in docs/supabase-setup.md; full fields and the per-role RLS matrix live in docs/product-spec.md (Data Architecture, Access and Permissions):
act_user_roles: email PK, user_id → auth.users, role, plant_id → tc_plants
act_areas: name, active (deactivate, never delete)
act_audits: audit_code AUD-### (sequence trigger), plant_id, audit_type, external_body, standard, dates, lead_auditor, scope, status, status_reason
act_audit_files / act_finding_files / act_action_files: file_path, file_name, uploaded_by per parent
act_findings: audit_id, finding_no, classification, requires_capa, clause, area_id, title, description
act_capas: capa_code CAPA-###, plant_id, finding_id (nullable unique), source, origin_reference, area_id, title, problem_description, priority, responsible_auditor, root_cause, status, plan_due_date, effectiveness_check_date, effectiveness_result, reopen_count, entry_mode
act_actions: capa_id, action_no, description, responsible_person, due_date, status, progress_notes, done_at, verified_at/by, last_rejection_comment
act_extension_requests: action_id, old_due_date, proposed_due_date, justification, status, decision_comment, decided_by/at
act_comments: capa_id, author, body — immutable, no update or delete for anyone
act_change_log: entity_type, entity_id, event, actor, details jsonb — written by workflow functions and AFTER UPDATE audit triggers; immutable
act_notification_log: kind, entity_id, recipient_email, sent_at — Edge Functions only
Storage bucket: act-files — private; paths audits/{id}, findings/{id}, actions/{id}; rep access scoped to own-plant parents via act_private helpers; deletes admin-only.
ACT auth plumbing (all new, mirroring the ec_ pattern): `act_private` schema with SECURITY DEFINER helpers (auth_act_role, auth_act_plant_id, auth_act_is_admin, auth_act_is_auditor, auth_act_manages_plant), auth-link trigger `handle_new_act_user` on auth.users (additive, alongside the existing trigger), backfill `act_link_pending_users()`, Edge Function `act-invite-user` (clone of invite-user, authorizes ehs_admin in act_user_roles; the existing invite-user is not touched).
Workflow functions (SECURITY DEFINER, self-authorizing, EXECUTE to authenticated only, search_path pinned) — status is set ONLY by these, never by a direct table edit: act_set_audit_status, act_issue_audit, act_submit_plan, act_approve_plan, act_return_plan, act_mark_action_done, act_verify_action, act_reject_action, act_schedule_effectiveness, act_record_effectiveness, act_request_extension, act_decide_extension, act_enter_approved_capa, act_list_plants, act_link_pending_users. A guard trigger enforces post-approval field locks (reps: progress_notes only; due dates only via extensions).

## Hard Rules
- API keys never in any frontend file or GitHub commit. Storage follows function placement: Netlify env vars for the frontend, Supabase Edge Function secrets for Edge Functions — Edge Functions cannot read Netlify env vars. Always called through a server-side function.
- Netlify Identity: never. Supabase Auth is the only authentication system in this stack.
- RLS: never disabled on any table. If a query fails, fix the policy or the query — never disable RLS to work around it.
- Supabase service role key required for act-invite-user (auth.admin invites) and the scheduled jobs (privileged cross-plant reads and sends). It is injected by Supabase at runtime as SUPABASE_SERVICE_ROLE_KEY inside Edge Functions only — never in the repo, env files, or the browser. It bypasses all RLS. Flag to the builder before implementing.
- GDPR: this tool stores employee personal data (responsible-person names, user emails, author identities). Show the permanent data note from the spec in the app footer; correction and deletion requests go to the EHS Admin. Region is already EU (Frankfurt).
- Shared project: this tool shares "The Corporate Space" with the Supplier Portal, the Emissions Platform, and the Decarbonization Roadmap. Protected — no schema changes, no RLS changes, no redeploys: submissions, questionnaire_responses, the supplier-csv-uploads bucket, ensure_rls, rls_auto_enable, tc_plants, ec_emission_factors, ec_ef_plant_applicability, ec_submissions, ec_submission_lines, ec_comments, ec_restatements, user_roles, the ec_private helpers, handle_new_ec_user, ec_link_pending_users, the ec_ RPCs, the invite-user Edge Function, dr_projects, dr_annual_inventory, dr_comments, and the dr_ functions. Never reference the ec_user_roles compatibility view — it is a temporary bridge scheduled for deletion. Everything ACT creates is prefixed act_ / act-.

## Brand
Brand is governed by the the-corporate-brand skill at .claude/skills/the-corporate-brand/SKILL.md (installed in First Session Setup). Invoke it for any UI or visual work.
Hard rules that hold even if the skill is not loaded:
- Background: Chalk #F2F2F2 page, Linen #EAE4D5 surfaces — never pure white as the default, never Tailwind gray defaults
- Accent: Acid Lime #C8F135 — max two uses per page, only against #000000, never a direct fill on light backgrounds, never on body text, nav, borders, or icons; links are underlined Ink #000000, never blue
- Font: Playfair Display for display headings only; DM Sans (300 body) everywhere else
- Square corners (border-radius: 0); no gradients, no drop shadows — 0.5px hairline borders for depth

## Business Rules
- Statuses change only through the act_ workflow functions above — never by a direct table edit.
- Finding → CAPA at issue: major_nc and minor_nc always spawn one CAPA; observation only when the auditor's requires_capa toggle is set; recommendation never (recorded, no actions, no dates). One finding → at most one CAPA.
- Priority maps major→high, minor→medium, observation→low (auditor-adjustable); standalone CAPAs set it at creation.
- act_issue_audit sets plan_due_date (default issue date + 14 days) and locks findings; zero-finding audits issue cleanly.
- Approval locks the plan: draft actions flip to in_progress; after approval reps edit progress_notes only (guard trigger); content changes only by logged auditor edits; due dates only via approved extension requests, original date preserved in the request row.
- Submitting a plan requires a non-empty root_cause and at least one action; returns and rejections require a comment, written to act_comments.
- Verifying the last action moves the CAPA to effectiveness_check (date defaults to +90 days if unset); pass closes with closed_at; fail requires a comment, reopens to awaiting_plan, increments reopen_count, and keeps verified actions locked as history.
- Audit score = max(0, 100 − 15×major − 5×minor − 1×observation); scorecard adds open CAPAs, overdue count, and on-time closure rate (verified actions with done_at ≤ due_date ÷ all verified, trailing 12 months). Weights are fixed constants in one shared config.
- Postpone (from planned, reason required, back to planned on reschedule) and cancel (from planned, reason required, terminal, stays visible).
- Standalone CAPAs: reps create for their own plant only, Mode A, forced awaiting_plan; auditors/admin any plant; act_enter_approved_capa is the auditor-only Mode B (lands in_progress, flagged auditor_entered) for backfill.
- Rep-created CAPAs notify both auditors until first touch assigns the responsible auditor; all other auditor-side emails go only to the responsible auditor, never to all auditors.
- Action marked done sends no instant email — it lands in the review queue and the digest.
- Reference codes AUD-### and CAPA-### come from sequences via trigger; never user-entered.

Out of scope — do not build:
- In-tool audit checklists; individual action-owner accounts; read-only viewer role; formal dispute workflow (comments + logged overrides cover it); CSV/bulk historical import (backfill is manual Mode B); PDF reports; file versioning; configurable reminder cadences or per-user notification preferences; Teams/Slack integration; activating standards beyond ISO 14001; UI-editable score weights.

## Reference Docs
Read before building the related part:
- docs/product-spec.md — full module specs, all 15 views, logic, notification matrix, data architecture, per-role RLS matrix, 18 acceptance criteria
- docs/supabase-setup.md — schema source of truth (exists — read first, before any database work; append the ACT section)
- .claude/skills/the-corporate-brand/SKILL.md — full brand system
PROGRESS.md in the root is read at every session start per the Session Protocol.
