# Product Spec — ACT — Audit & CAPA Tracker

**Version:** 1.0
**Date:** 07 August 2026
**Author:** Zyad Hatquai
**Status:** Confirmed
> The Tool Architect sets this to **Confirmed** when the builder confirms the Phase 10 summary. The Project Governor will not accept a spec in any other status.

---

> **How to use this template**
> Fill in every section that applies to your tool. Sections marked **CONDITIONAL** can be skipped if the condition does not apply. Text in `[brackets]` is a placeholder — replace it. When complete, this document is handed to the Project Governor skill to produce a CLAUDE.md. For Tier 2 and Tier 3 tools, Claude Code builds all Supabase infrastructure via MCP during the build session using the information in this spec. A Supabase QA skill can be used after the build to verify the setup.

---

## Section 1 — Tool Summary

**Tool name:** ACT — Audit & CAPA Tracker

**What it does:** Plans and tracks internal and external ISO 14001 audits across The Corporate's five plants, and runs every resulting corrective action (CAPA) through a controlled lifecycle: plant drafts the plan, auditor approves and locks it, plant executes with evidence, auditor verifies, an effectiveness check gates closure. Includes standalone CAPAs from non-audit sources, plant scorecards, and an email notification layer.

**Who uses it:** The Corporate's global EHS team — 1 Admin (global EHS lead), 2 EHS Auditors — and 5 Plant EHS Representatives, one per plant. All invited internal employees; invite-only, no public access. This is a testing-phase deployment with these 8 users.

**Why it exists:** The audit program and CAPA follow-up currently run on Excel sheets. Deadlines slip silently, evidence lives in email threads, there is no single record of who changed what, and preparing for the external certification audit means reconstructing history by hand. ACT replaces this with one source of truth: a locked approval trail, automatic reminders and escalations, and a defensible record for the certification body (ISO 14001 clause 10.2 nonconformity and corrective action, clause 9.3 management review input).

**Build status:** First build — no prior version.

---

## Section 2 — Classification

This section defines the architecture of the tool. Every downstream decision follows from this.

### Data Model

**Decision:** D3

| Label | What it means | This tool? |
|-------|--------------|-----------|
| D1 — Hardcoded | All data is written into the code by the developer. Users cannot input anything that persists. The tool displays what the developer put in. | No |
| D2 — Session | Data enters the tool during use and disappears when the tab closes. No database. Covers both uploaded files and form inputs. | No |
| D3 — Persisted | Data is written to a database and survives after the session ends. Supabase is required. | **Yes** |

**Reason:** Audits, findings, CAPAs, actions, evidence files, and the change log must persist for years and be visible across roles — the audit trail is the entire point of the tool.

**D3 is triggered if any of the following are true — check all that apply:**
- [x] Data must be retrievable after the session ends
- [x] Multiple sessions contribute to the same dataset
- [x] An audit trail or history is needed
- [x] Data submitted by one person must be visible to another
- [x] Results must be accessible via a URL after the session ends
- [x] Files uploaded by users must be stored and retrievable later

---

### Access Model

**Decision:** A3

| Label | What it means | This tool? |
|-------|--------------|-----------|
| A1 — Public | Anyone with the URL can use it. No login, no account required. | No |
| A2 — Authentication | Users must log in. All logged-in users see the same thing and have the same permissions. | No |
| A3 — Authorization | Users must log in and have different roles. Different roles see different data or have different permissions. | **Yes** |

**Reason:** Plant reps must see only their own plant while auditors see all five and the admin governs users and master data — three roles with different data scopes and different permissions.

> **Promotion rule:** Auth requires a database. If the access model is A2 or A3, the data model is D3 — even when all displayed content is fixed. D1/D2 combined with A2/A3 are not valid classifications; they resolve to D3.

---

### If Access Model is A2 — complete both questions

N/A — access model is A3 (see role table below; auth reason is controlled access, signup is invite-only).

---

### If Access Model is A3 — define all roles

| Role name | Who this is | What they can see | What they can do |
|-----------|------------|-------------------|-----------------|
| `ehs_admin` | The global EHS lead (1 person) | Everything all other roles see, plus Users & Roles, Master Data (areas), the full change log, and the notification log | Everything an auditor can do, plus: invite users and assign roles, map reps to plants, manage the areas list, archive audits and CAPAs. Admin is a superset of auditor, not a separate workflow. |
| `ehs_auditor` | Global EHS auditors (2 people) | All five plants: full audit program, all findings, all CAPAs, review queue, scorecards, management review summary, change log | Create/edit/postpone/cancel audits; enter findings (including transcribing external audit reports); issue audits (which spawns CAPAs); create standalone CAPAs (Mode A assign-to-plant, or Mode B enter-and-approve); approve or return submitted plans; verify or reject completed actions; decide extension requests; schedule and record effectiveness checks; override locked content (always logged); comment on any CAPA |
| `plant_ehs_rep` | One EHS representative per plant (5 people) | Own plant only, hard boundary: own audit calendar, own issued audits with findings and report files, own CAPAs and actions, own recommendations list, own scorecard | View audits (read-only); draft the CAPA response (root cause + actions with responsible person and due date) while the plan is unlocked; submit for approval; after approval: update action progress notes, mark actions done with evidence upload, request due-date extensions; raise a standalone CAPA for their own plant (Mode A only — it enters the normal approval loop); comment on own-plant CAPAs |

Every screen and every database policy enforces these boundaries. A rep can never read another plant's rows. An authenticated user with no `act_user_roles` row sees nothing and lands on an "Access not provisioned" screen.

---

### Tier

**Tier:** 3

| Tier | D+A combination | Stack | Deployment |
|------|----------------|-------|------------|
| 1 | D1+A1 or D2+A1 | Netlify only | Netlify |
| 2 | D3+A1 | Netlify + Supabase (no auth) | Netlify |
| **3** | **D3+A3** | **Netlify + Supabase (auth + RLS)** | **Netlify** |

---

### Standalone or Stack

**This tool is:** Standalone — it has no public-facing sibling and is not a stack. It does, however, join the **existing shared Supabase project "The Corporate Space"**, which already hosts three other standalone tools (Supplier Portal, Emissions Platform, Decarbonization Roadmap). The coexistence rules are defined in Section 4 and are hard constraints for the build.

---

## Section 3 — Arms

Arms are capabilities added to the tool. They do not change the tier. Mark each arm active or not, and complete the detail only for active arms.

> **Document search and AI knowledge bases are outside this framework version.** Not requested for this tool.

---

### AI API Arm

**Active:** No

---

### Export Arm

**Active:** Yes

| Detail | Answer |
|--------|--------|
| Format | CSV |
| What is exported | (1) The CAPA register, respecting the currently applied filters (plant, status, source, priority, overdue) — columns: capa_code, plant, source, priority, title, status, responsible auditor, plan due date, open actions, overdue actions, created, closed. (2) The management review summary — per plant, per selected period: audits conducted, findings by classification, CAPAs opened/closed, overdue count, on-time closure rate, latest audit score. |
| PDF design intent | N/A — no PDF export in v1 (deferred, Section 12). |

---

### Email Arm

**Active:** Yes

| Detail | Answer |
|--------|--------|
| Trigger event | Two kinds. **Instant** (fired by a workflow event): audit issued; standalone CAPA assigned (Mode A); plan sent back; plan approved; action rejected at verification; extension decided; CAPA reopened after a failed effectiveness check; new comment posted; plan submitted; extension requested. **Scheduled** (fired by the automation arm): weekly digest, due-date reminders, overdue escalations, effectiveness-check reminders. The full matrix with recipients and timing is in Section 9. |
| Recipient | Role-routed per the Section 9 matrix. Plant-facing events go to that plant's rep. Auditor-facing events go to the CAPA's single **responsible auditor** (never to all auditors). Escalations go to the responsible auditor plus the admin. |
| Email content | One purpose per email: the reference code in the subject (e.g. "CAPA-014 — plan returned"), a one-line summary, the relevant comment or dates in the body, and one deep link into the tool. Audit issue is **bundled**: one email per issued audit listing all new CAPAs, never one email per CAPA. No attachments. |
| File attachment in transit | No |
| Function placement | Supabase Edge Functions for **all** sends. Instant sends: the frontend invokes an `act-notify` Edge Function immediately after the triggering workflow RPC succeeds; the function re-verifies the event server-side and records every send in `act_notification_log` (idempotent — a repeated invoke for the same event does not send twice). Scheduled sends: the two scheduled jobs (Section 3, Scheduled Automation) send directly. This deliberately keeps the Resend key in one place (Supabase Edge Function secrets) and off Netlify entirely. |

> Resend is the email service for all tools in this framework. It is for transactional, triggered emails only — not newsletters or bulk sends. Free tier: 3,000 emails per month (8 users × this matrix sits far below that).
>
> **Key storage follows function placement:** all email functions are Supabase Edge Functions, so `RESEND_API_KEY` is stored as a **Supabase Edge Function secret**. It never appears in Netlify or the repo. Note the shared project's Auth SMTP is already configured with Resend for invite emails — that configuration is untouched; ACT's notification emails use the API key separately.

---

### Scheduled Automation Arm

**Active:** Yes

| Detail | Answer |
|--------|--------|
| Schedule | **Daily job** every day at 06:30 Europe/Berlin. **Weekly digest job** every Monday at 07:00 Europe/Berlin. |
| What happens automatically | Daily: computes and sends plan-due reminders (3 days before plan due date), action-due reminders (7 days before action due date), effectiveness-check reminders (7 days before check date), and the overdue escalation (one bundled email per recipient listing items that crossed overdue + 7 days since the last run), then records sends in `act_notification_log`. Overdue items between day 1 and day 6 are deliberately **not** emailed — they are flagged in-app and appear in the next digest. Weekly: builds one digest per user covering only their items (Section 9 matrix); an empty digest is not sent. |
| Triggers an email | Yes |
| Triggers a database update | Yes — rows in `act_notification_log` (idempotency and audit of what was sent). |

> Framework note says Netlify scheduled functions; this build **deliberately deviates**: the jobs run as **Supabase Scheduled Edge Functions (cron)**. Reason: the jobs need privileged cross-plant reads and the shared project's hard rule keeps the service role key inside Supabase Edge Functions only — Edge Functions cannot read Netlify environment variables, and this project's established security pattern (see the Roadmap's CLAUDE.md) forbids the service key anywhere else. The Project Governor should carry this placement into CLAUDE.md as a build rule.

---

## Section 4 — Stack and Deployment

### All Tiers

| Detail | Answer |
|--------|--------|
| Frontend framework | React + Vite + Tailwind (default for all interactive tools) |
| Deployment target | Netlify |
| Netlify MCP | Not active — the builder connects the GitHub repo to Netlify; auto-deploy from main; the builder enters the two `VITE_` environment variables manually in the Netlify dashboard before the first deploy. |

**GitHub — pre-build requirement for all Tier 1, 2, and 3 tools:**
The user creates the GitHub repo before the first Claude Code session. The product-spec.md, CLAUDE.md, and PROGRESS.md must be uploaded to the repo root before Claude Code opens. Claude Code assumes the repo exists, commits changes regularly, and pushes to main. It does not create or configure the repo. For this build, two additional files go in the repo root: the brand skill file (`the-corporate-brand`) and the **current `supabase-setup.md` from the Decarbonization Roadmap build** (schema state through migration 0021) — Claude Code moves both into place during First Session Setup.

---

### CONDITIONAL: Supabase project — only complete if Tier 2 or Tier 3

**Supabase project status:** Existing — a project already exists for this context.

**Supabase plan:** Free — **explicit builder decision for the testing phase.** Known consequence: the project pauses after roughly one week without traffic, which silently stops the scheduled jobs and breaks all four tools sharing the project until it is manually woken in the dashboard. **Before any production rollout, upgrade The Corporate Space to Pro** — recorded as an open question (Section 15). During testing, if reminders or digests stop arriving, check whether the project is paused before debugging anything else.

**If existing:**

| Detail | Answer |
|--------|--------|
| Project name | The Corporate Space |
| Project ID | `vbtuzjprzusqsxawmgyl` (URL: `https://vbtuzjprzusqsxawmgyl.supabase.co`, region `eu-central-1` Frankfurt, Postgres 17) |
| supabase-setup.md location | docs/supabase-setup.md in the project folder (seeded from the Roadmap build's current version; ACT's build session appends its own section and keeps it updated) |

> Claude Code will read supabase-setup.md before making any schema changes. It will not recreate tables or policies that already exist. Additionally, Claude Code verifies the live schema via MCP (`list_tables`) at the start of the first build session before creating anything.

**Shared-project coexistence rules — hard constraints for this build:**

The Corporate Space is shared with three live tools: the **Supplier Portal** (`submissions`, `questionnaire_responses`, `supplier-csv-uploads` bucket, `ensure_rls` event trigger, `rls_auto_enable()`), the **Emissions Platform** (`tc_plants`, `ec_emission_factors`, `ec_ef_plant_applicability`, `ec_submissions`, `ec_submission_lines`, `ec_comments`, `ec_restatements`, the `ec_private` helper schema, `handle_new_ec_user` trigger, `ec_link_pending_users`, the `ec_` RPCs, the `invite-user` Edge Function), and the **Decarbonization Roadmap** (`user_roles`, `dr_projects`, `dr_annual_inventory`, `dr_comments`, the `dr_` functions).

1. **Additive only.** ACT creates only new objects, all prefixed `act_` (tables, sequences, triggers, functions) or `act-` (Edge Functions, storage bucket). No existing table, policy, function, trigger, bucket, or auth setting is modified, dropped, or recreated. No exceptions this build.
2. **Shared authentication, separate authorization.** All users sign in through the project's existing Supabase Auth (magic link; Authentication → Enable Signups stays ON — invite-only is enforced by membership tables + RLS, not the signup toggle, exactly as the existing tools do). ACT's authorization lives in its **own** membership table `act_user_roles`. The shared `user_roles` table, its check constraint, and the `ec_private` helpers are **not touched** — this preserves the ability for one human to hold a role in the Roadmap/Platform *and* a different role in ACT under one login. Existing users are unaffected; nobody gains ACT access without an explicit `act_user_roles` row.
3. **ACT-owned auth plumbing, mirroring the proven pattern:** a private `act_private` schema with SECURITY DEFINER helpers (`auth_act_role()`, `auth_act_plant_id()`, `auth_act_is_admin()`, `auth_act_is_auditor()`, `auth_act_manages_plant(text)`) that read `act_user_roles` as owner (no policy recursion); an ACT auth-link trigger on `auth.users` (`handle_new_act_user`, a **second, additive** trigger alongside the existing `handle_new_ec_user`) linking new sign-ins to pending `act_user_roles` rows by case-insensitive email; an `act_link_pending_users()` backfill; and an **`act-invite-user` Edge Function** cloned from the existing `invite-user` but authorizing the caller as `ehs_admin` in `act_user_roles`. The existing `invite-user` function is not modified or redeployed. "Already registered" invitees are handled gracefully (they simply get the ACT role row and can sign in at ACT's login).
4. **`tc_plants` is the plant register — read it, never write it, never add policies to it.** ACT tables foreign-key `plant_id` to `tc_plants(plant_id)` (five plants, TC-FAC-001…005, retire-not-delete). Because existing `tc_plants` policies only serve `user_roles` roles, ACT reads plant names through its own SECURITY DEFINER function **`act_list_plants()`** (returns plant_id, plant_name, state for callers holding any ACT role) — zero changes to the shared table.
5. **Never reference the `ec_user_roles` compatibility view.** It is a temporary rename bridge scheduled for deletion; ACT code and policies must not depend on it.
6. **`ensure_rls` is active:** every new ACT table gets RLS auto-enabled, so the build ships explicit policies for every table — auto-enable with no policy is default-deny.
7. **Service role key** is used only inside Supabase Edge Functions (`act-invite-user`, `act-notify`, the two scheduled jobs), injected by Supabase at runtime. Never in the repo, never in Netlify, never in the browser.
8. **After the build:** re-run the existing tools' verification matrix (anon and no-role users see nothing anywhere; `esg_admin` / `plant_manager` / `sourcing_manager` behavior on `ec_`/`tc_`/`dr_` tables unchanged) plus the ACT isolation checks in Section 13, before handing the tool to users.
9. **Supabase Auth Redirect URLs:** add ACT's Netlify domain to the project's Auth redirect allow-list once the site exists (same step the Roadmap performed). Magic links fail without it.

---

### CONDITIONAL: Only complete if this tool is part of a stack

N/A — ACT is standalone. The shared Supabase project is a multi-tool project, not a stack in the framework sense (no public/internal pair, no shared schema ownership). Build order is unconstrained by other tools; the only dependency is reading the current `supabase-setup.md` first.

---

## Section 5 — Data Architecture

### CONDITIONAL: Only complete if Data Model is D3

This section is the input Claude Code uses to build the database schema via MCP. All tables below are new, `act_`-prefixed, RLS-enabled with explicit policies (Section 6). `plant_id` always references `tc_plants(plant_id)`. "Code" fields are assigned by sequence + trigger, mirroring the Roadmap's proven `dr_assign_project_code` pattern.

**Tables needed:**

| Table name | What it stores | Key fields |
|-----------|---------------|-----------|
| `act_user_roles` | ACT authorization / invite table (mirrors the shape of `user_roles`) | `email` PK; `user_id` uuid nullable → auth.users (linked on first sign-in, ON DELETE SET NULL); `role` check in (`ehs_admin`,`ehs_auditor`,`plant_ehs_rep`); `plant_id` nullable → tc_plants (required when role = plant_ehs_rep, NULL for global roles); `created_at` |
| `act_areas` | Shared area/department list for trend analysis | `id` uuid PK; `name` unique; `active` boolean default true (deactivate, don't delete). Seed: Production; Warehouse & Logistics; Utilities & Energy; Wastewater; Waste Management; Laboratories; Maintenance; Offices; Outdoor Areas; Other |
| `act_audits` | One row per audit | `id` uuid PK; `audit_code` unique, trigger-assigned `AUD-###`; `plant_id` NOT NULL; `audit_type` check (`internal`,`external`); `external_body` text nullable (required by the UI when external); `standard` NOT NULL default `'ISO 14001'` (structure ready for more standards; only this value used in v1); `scheduled_start` date; `scheduled_end` date nullable; `lead_auditor` uuid nullable → auth.users ON DELETE SET NULL; `scope` text; `status` check (`planned`,`in_progress`,`conducted`,`issued`,`postponed`,`cancelled`) default `planned`; `status_reason` text (required by workflow for postponed/cancelled); `issued_at` timestamptz nullable; `created_by` uuid default auth.uid() ON DELETE SET NULL; `created_at`; `updated_at` (trigger) |
| `act_audit_files` | Audit report + annexes | `id`; `audit_id` FK cascade; `file_path` (bucket object path); `file_name`; `uploaded_by`; `created_at` |
| `act_findings` | One row per finding on an audit | `id`; `audit_id` NOT NULL FK; `finding_no` integer (per-audit, assigned in entry order); `classification` check (`major_nc`,`minor_nc`,`observation`,`recommendation`); `requires_capa` boolean NOT NULL — rule-enforced: major_nc/minor_nc always true, recommendation always false, observation = auditor's toggle at entry; `clause` text nullable (ISO 14001 clause reference); `area_id` nullable → act_areas; `title` NOT NULL; `description` text; `created_at`. Findings are editable only while the parent audit is `conducted`; issuing locks them. |
| `act_finding_files` | Optional evidence on findings | `id`; `finding_id` FK cascade; `file_path`; `file_name`; `uploaded_by`; `created_at` |
| `act_capas` | One row per CAPA (audit-born or standalone) | `id`; `capa_code` unique, trigger-assigned `CAPA-###`; `plant_id` NOT NULL; `finding_id` nullable **unique** → act_findings (one CAPA per finding; NULL = standalone); `source` check (`internal_audit`,`external_audit`,`authority_inspection`,`incident`,`management_review`,`other`) NOT NULL; `origin_reference` text nullable (free text for standalone/backfill, e.g. "TÜV surveillance May 2026, finding 4"); `area_id` nullable; `title` NOT NULL; `problem_description` text; `priority` check (`high`,`medium`,`low`) NOT NULL; `responsible_auditor` uuid nullable → auth.users ON DELETE SET NULL — every CAPA has exactly one; audit-born CAPAs inherit the audit's `lead_auditor`, standalone get their creator (rep-created: assigned by an auditor at first review; default = any auditor until then, see Section 9); `root_cause` text nullable (required to submit a plan); `status` check (`awaiting_plan`,`plan_submitted`,`in_progress`,`effectiveness_check`,`closed`) default `awaiting_plan`; `plan_due_date` date; `effectiveness_check_date` date nullable; `effectiveness_result` check (`passed`,`failed`) nullable (latest result; history in change log); `reopen_count` integer default 0; `entry_mode` check (`assigned`,`auditor_entered`) default `assigned`; `created_by` uuid default auth.uid() ON DELETE SET NULL; `created_at`; `updated_at`; `closed_at` nullable |
| `act_actions` | Action items under a CAPA | `id`; `capa_id` NOT NULL FK cascade; `action_no` integer; `description` NOT NULL; `responsible_person` text NOT NULL (name only in v1 — not an account); `due_date` date NOT NULL; `status` check (`draft`,`in_progress`,`done`,`verified`) default `draft`; `progress_notes` text; `done_at` timestamptz nullable; `verified_at` timestamptz nullable; `verified_by` uuid nullable; `last_rejection_comment` text nullable; `created_at`; `updated_at` |
| `act_action_files` | Evidence on actions (photos, PDFs) | `id`; `action_id` FK cascade; `file_path`; `file_name`; `uploaded_by`; `created_at` |
| `act_extension_requests` | Due-date extension micro-flow | `id`; `action_id` FK cascade; `old_due_date` NOT NULL (the record that preserves the original date); `proposed_due_date` NOT NULL; `justification` NOT NULL; `status` check (`open`,`approved`,`rejected`) default `open`; `decision_comment` text (required by workflow on reject); `created_by`; `created_at`; `decided_by` nullable; `decided_at` nullable |
| `act_comments` | Immutable comment thread per CAPA | `id`; `capa_id` FK cascade; `author` uuid nullable default auth.uid() ON DELETE SET NULL; `body` NOT NULL; `created_at`. No update, no delete, for anyone — mirrors `dr_comments`. Workflow functions also write system comments here (return reason, rejection reason, effectiveness-fail reason). |
| `act_change_log` | The override/audit trail | `id`; `entity_type` text; `entity_id` uuid; `event` text (e.g. `status_change`,`override_edit`,`extension_approved`,`capa_created`,`audit_issued`); `actor` uuid nullable default auth.uid() ON DELETE SET NULL; `details` jsonb (old→new values where relevant); `created_at`. Written by every workflow function and by AFTER UPDATE audit triggers on `act_audits`, `act_capas`, `act_actions` (any direct auditor/admin edit — the "override" — lands here automatically with the field diff). Insert via triggers/functions only; immutable. |
| `act_notification_log` | Idempotency + record of sent emails | `id`; `kind` text; `entity_id` uuid nullable; `recipient_email` text; `sent_at`. Written by the Edge Functions only. |

**What data is collected or stored in this tool** (representative field list — full fields per table above):

| Field name | Plain language label | Data type | Who provides it | Required? |
|-----------|---------------------|-----------|----------------|-----------|
| act_audits.plant_id | Plant | Reference to tc_plants | Auditor | Yes |
| act_audits.audit_type / external_body | Internal or external, certification body | Text | Auditor | Yes / when external |
| act_audits.scheduled_start | Planned date | Date | Auditor | Yes |
| act_findings.classification | Finding classification | One of 4 values | Auditor | Yes |
| act_capas.root_cause | Root cause | Long text | Plant rep (or auditor in Mode B) | Yes, to submit |
| act_actions.responsible_person | Responsible person | Text (a colleague's name) | Plant rep | Yes |
| act_actions.due_date | Action due date | Date | Plant rep, auditor-approved | Yes |
| act_action_files.file_path | Evidence file | File upload | Plant rep | Optional |
| act_comments.body | Comment | Text | Rep / auditor / admin | — |
| act_user_roles.email | User email | Email | Admin (invite) | Yes |

**File storage:** Yes.
One new **private** bucket `act-files` (no public access, mirroring the portal's private-bucket pattern). Object paths: `audits/{audit_id}/…`, `findings/{finding_id}/…`, `actions/{action_id}/…`. Uploaded by auditors/admin (audit + finding files) and plant reps (action evidence, own plant only). Files must remain retrievable for the life of the record. Storage policies scope reps to objects belonging to their own plant's records (via `act_private` definer helpers resolving the parent row); auditors and admin read all; deletes admin-only; anon nothing.

**Derived or calculated data:** Yes.
Audit score, plant scorecard metrics, and overdue flags — computed in a shared frontend library from RLS-readable data (no stored score column). Formulas in Section 9.

---

## Section 6 — Access and Permissions

### CONDITIONAL: Only complete if Access Model is A2 or A3

**Auth configuration:**

| Detail | Answer |
|--------|--------|
| Authentication method | Magic link — invite-only internal tool; you click a link in your email and you're in, no passwords to manage. Uses the shared project's existing Supabase Auth and its already-configured Resend SMTP. |
| Signup model | Invite-only — the Admin invites users from ACT's Users screen (`act_user_roles` row + `act-invite-user` Edge Function). Supabase "Enable Signups" remains ON project-wide (required for first magic-link sign-in); invite-only is enforced by the membership table + RLS: a signed-in user with no `act_user_roles` row sees zero data and the "Access not provisioned" screen. |

> **Privacy note — include in every A2/A3 spec:** User accounts store email addresses. For internal and client tools this falls under the organization's existing privacy framework rather than a consent flow.

**RLS rules — who can read and write what:**

Plain language: `anon` has no policy on any `act_` table — zero access. An authenticated user with no ACT role sees nothing. Reps are scoped to their plant through `act_private.auth_act_manages_plant(plant_id)` (for child tables: via the parent row's plant). Auditors and admin see all rows. **Status columns are never set by direct table edits — only by the SECURITY DEFINER workflow functions listed below** (the same discipline as the Roadmap's `dr_` functions: self-authorizing, EXECUTE granted to `authenticated` and revoked from `anon`/PUBLIC, `search_path` pinned). A guard trigger enforces field-level locks that RLS cannot: after plan approval, a rep's only writable action field is `progress_notes` (content and due dates change only via extension requests or logged auditor edits); rep updates on `act_capas` are permitted only while status = `awaiting_plan` and the WITH CHECK clause keeps the status unchanged (the Roadmap's restudy pattern).

| Table | User type | Can read | Can insert | Can update | Can delete |
|-------|----------|----------|------------|------------|------------|
| all `act_` tables | Unauthenticated (anon) | No | No | No | No |
| all `act_` tables | Authenticated, no ACT role | No | No | No | No |
| act_user_roles | plant_ehs_rep / ehs_auditor | Own row (reps) / All rows (auditors — needed to route work) | No | No | No |
| act_user_roles | ehs_admin | All rows | Yes | Yes | Yes |
| act_areas | any ACT role | All rows | No | No | No |
| act_areas | ehs_admin | All rows | Yes | Yes (incl. deactivate) | No |
| act_audits | plant_ehs_rep | Own plant only | No | No | No |
| act_audits | ehs_auditor | All rows | Yes | Yes (non-status fields; status via functions; edits logged) | No |
| act_audits | ehs_admin | All rows | Yes | Yes | Archive only (soft delete) |
| act_audit_files | plant_ehs_rep | Own plant | No | No | No |
| act_audit_files | ehs_auditor / ehs_admin | All | Yes | No | Admin only |
| act_findings (+files) | plant_ehs_rep | Own plant, only when parent audit is `issued` | No | No | No |
| act_findings (+files) | ehs_auditor | All | Yes, while parent audit `conducted` | Yes, while parent audit `conducted`; post-issue edits are logged overrides | No |
| act_findings (+files) | ehs_admin | All | As auditor | As auditor | Archive only |
| act_capas | plant_ehs_rep | Own plant | Yes — own plant, standalone only (finding_id NULL), status forced `awaiting_plan`, created_by = self | Own plant, only while status `awaiting_plan` (root cause, title, description, area, origin_reference; status unchanged by WITH CHECK) | No |
| act_capas | ehs_auditor | All | Yes (Mode A direct; Mode B via function) | Yes (logged; status only via functions) | No |
| act_capas | ehs_admin | All | Yes | Yes | Archive only |
| act_actions (+files) | plant_ehs_rep | Own plant | Yes, while parent CAPA `awaiting_plan` | Full edit while parent `awaiting_plan`; `progress_notes` only while `in_progress` (guard trigger); done/verified never by direct edit | Yes, draft actions while parent `awaiting_plan` only |
| act_actions (+files) | ehs_auditor / ehs_admin | All | Yes | Yes (logged) | Admin archive only |
| act_extension_requests | plant_ehs_rep | Own plant | Yes (own plant, status `open`) | No | No |
| act_extension_requests | ehs_auditor / ehs_admin | All | Yes | Via decide function only | No |
| act_comments | plant_ehs_rep | Own plant | Yes (own plant, author = self) | No | No |
| act_comments | ehs_auditor / ehs_admin | All | Yes | No | No |
| act_change_log | plant_ehs_rep | No | No | No | No |
| act_change_log | ehs_auditor / ehs_admin | All | Trigger/function only | No | No |
| act_notification_log | ehs_admin | All | Edge Functions only | No | No |

**Workflow functions (SECURITY DEFINER, self-authorizing — the only path for every status transition):**

| Function | Who may call | What it does |
|----------|--------------|--------------|
| `act_set_audit_status(audit_id, new_status, reason)` | auditor/admin | planned ↔ in_progress; planned → postponed (reason required; back to planned on reschedule); planned → cancelled (reason required, terminal); in_progress → conducted. Logs every transition. |
| `act_issue_audit(audit_id, plan_due_date default today+14)` | auditor/admin | conducted → issued. Locks findings. Creates one CAPA per finding with `requires_capa = true`: code assigned, priority mapped (major→high, minor→medium, observation→low), source = internal_audit or external_audit per audit type, responsible_auditor = the audit's lead auditor (fallback: caller), status `awaiting_plan`, `plan_due_date` set. Recommendations and no-CAPA observations create nothing. Zero-finding audits issue cleanly. Logs. |
| `act_submit_plan(capa_id)` | rep (own plant) or auditor | Requires non-empty root_cause and ≥ 1 action. awaiting_plan → plan_submitted. Logs. |
| `act_approve_plan(capa_id)` | auditor/admin | plan_submitted → in_progress; all draft actions → in_progress (the lock point). Logs. |
| `act_return_plan(capa_id, comment)` | auditor/admin | plan_submitted → awaiting_plan; comment required (raises if blank); writes an act_comments row. Logs. |
| `act_mark_action_done(action_id, note optional)` | rep (own plant) | in_progress → done; sets done_at; appends note to progress_notes. Logs. |
| `act_verify_action(action_id)` | auditor/admin | done → verified. If every sibling action is now verified: parent CAPA in_progress → effectiveness_check, and if no effectiveness_check_date is set, defaults to today + 90 days. Logs. |
| `act_reject_action(action_id, comment)` | auditor/admin | done → in_progress; comment required; stored on the action and written to act_comments. Logs. |
| `act_schedule_effectiveness(capa_id, date)` | auditor/admin | Sets/updates effectiveness_check_date. Logs. |
| `act_record_effectiveness(capa_id, passed, comment)` | auditor/admin | effectiveness_check → closed (passed; closed_at set) or → awaiting_plan (failed; reopen_count + 1; comment required and written to act_comments; previously verified actions keep their verified state and lock; the revised plan adds new actions). Logs. |
| `act_request_extension(action_id, proposed_date, justification)` | rep (own plant) | Creates an open extension request; old_due_date snapshotted. Logs. |
| `act_decide_extension(request_id, approve, comment)` | auditor/admin | Approve: action.due_date := proposed date (original preserved in the request row). Reject: comment required. Logs either way. |
| `act_enter_approved_capa(payload)` | auditor/admin | Mode B: creates a standalone CAPA with root cause + actions in one step, entry_mode `auditor_entered`, status directly `in_progress`. Built for backfilling the currently open Excel CAPAs and for plans already agreed in meetings. Logs. |
| `act_list_plants()` | any ACT role | Read-only definer view of tc_plants (plant_id, plant_name, state) — the zero-touch way for ACT users to see plant names. |
| `act_link_pending_users()` | admin | Backfill linking for invite-after-signup, mirroring `ec_link_pending_users`. |

> Claude Code builds all RLS policies during the build session via Supabase MCP. The Supabase QA skill can be used after the build to verify that policies are correctly applied.

---

## Section 7 — GDPR

### MANDATORY DECISION: Complete this section for every D3 tool.

**GDPR outcome:** Applies — personal data is collected through the tool's forms.

> **Scope rule:** GDPR applies here when the tool collects personal data through its **forms or uploads**. Login emails stored by Supabase Auth alone do not trigger this section; for internal tools those fall under the organization's existing privacy framework (Section 6 privacy note).

**Personal data collected:**
Names of employees entered as `responsible_person` on actions; names appearing inside free-text fields (root cause, descriptions, comments); user emails and role/plant mapping in `act_user_roles` (invite flow); author identities on comments and log entries. All data subjects are The Corporate's employees; data is processed for internal EHS compliance management. Data residency: the Supabase project is in `eu-central-1` (Frankfurt).

**Consent checkpoint on the form:** Adapted for an internal employment-context tool: a consent checkbox is not the lawful-basis mechanism here, because the people named are typically not the people filling the form. Instead, ACT displays a **permanent data note** (footer link, visible on every screen) and relies on The Corporate's existing employee-data privacy framework as the basis.

**Data statement text shown to users:**
> This tool stores audit, finding, and corrective-action records for The Corporate's EHS management system, including names of responsible employees and user emails. Data is stored in the EU (Frankfurt) and used only for EHS compliance management. To correct or request deletion of personal data, contact the EHS Admin.

**Deletion mechanism:**
Correction and deletion requests go to the Admin, who edits or archives the affected records (and removes the `act_user_roles` row / auth account for departing users — foreign keys are ON DELETE SET NULL throughout, so deleting an auth user never breaks records).

**Builder's internal task before rollout (not part of the build):** brief The Corporate's data protection officer, and check works-council expectations — a tool that tracks who does what by when is exactly the category German Betriebsräte expect to review. Recorded in Section 15.

---

## Section 8 — Screen and UI Structure

### Login
- **Purpose:** Magic-link sign-in.
- **What is visible:** Email field, send-link button, ACT name/logo.
- **User actions:** Enter email, receive link, click, land in the app.
- **What happens next:** Role-aware redirect: rep → Plant Dashboard; auditor/admin → Review Queue. No ACT role → Access Not Provisioned screen.

### Access Not Provisioned
- **Purpose:** Dead-end for authenticated users without an `act_user_roles` row.
- **What is visible:** Short explanation; contact-the-admin note.
- **User actions:** None.

### App Shell (all roles)
- **Purpose:** Role-aware navigation.
- **What is visible:** Rep nav: Dashboard, Audits, CAPAs, New CAPA. Auditor nav: Review Queue, Audit Program, CAPA Register, Scorecards, Management Review. Admin nav: auditor nav + Users, Master Data, Change Log. Data-note footer link everywhere.

### Plant Dashboard (rep)
- **Purpose:** One screen answering "what does my plant owe, and what's coming."
- **What is visible:** Upcoming/planned audits (with postponed/cancelled states and reasons); open CAPAs with status, priority, plan/action due dates, overdue flags in red; recommendations list (no dates, clearly marked "no action required"); the plant's latest audit score and CAPA-health numbers.
- **User actions:** Click through to any own-plant audit or CAPA.

### Audit Program (auditor/admin)
- **Purpose:** The annual program across all five plants.
- **What is visible:** All audits, filterable by plant, type, year, status; status badges including postponed/cancelled with reasons; New Audit button.
- **User actions:** Create an audit (plant, type + external body, standard, dates, lead auditor, scope); open any audit.
- **What happens next:** New audit lands as `planned` and appears instantly in that plant's calendar.

### Audit Detail (auditor/admin full; rep read-only for own plant)
- **Purpose:** One audit's life: details, status, findings, files, issue.
- **What is visible:** Header (code, plant, type/body, standard, dates, lead auditor, scope, status + reason); attachments (report + annexes); findings table (no., classification, requires-CAPA marker, clause, area, title); for issued audits, each finding links to its CAPA.
- **User actions:** Auditor: edit details; move status (with reason prompts for postpone/cancel); while `conducted`: add/edit findings (classification picker; observation shows the requires-CAPA toggle; recommendation shows none), attach files; **Issue** — a confirm dialog states exactly which findings will spawn CAPAs and asks for the plan due date (default +14 days). Rep: read everything, findings visible once issued.
- **What happens next:** Issue locks findings, creates the CAPAs, fires the bundled email to the plant rep.

### Review Queue (auditor/admin — the daily screen)
- **Purpose:** Everything waiting on an auditor, oldest first.
- **What is visible:** Four sections with counts: plans awaiting approval; actions marked done awaiting verification; open extension requests; effectiveness checks due (next 30 days + overdue). Each row: reference, plant, age, deep link. Auditors see items where they are the responsible auditor highlighted, with a toggle to view all.
- **User actions:** Click through; approve/verify/decide inline from the detail views.

### CAPA Register (auditor/admin)
- **Purpose:** Every CAPA across the portfolio.
- **What is visible:** Table with capa_code, plant, source, priority, status, responsible auditor, due dates, overdue flags, comment-count indicator; filters (plant, status, source, priority, overdue-only); CSV export button honoring filters.
- **User actions:** Filter, export, open, create a standalone CAPA (Mode A form, or "enter as already approved" Mode B path).

### CAPA Detail (all roles; rep own plant only)
- **Purpose:** The whole CAPA lifecycle on one page.
- **What is visible:** Header (code, plant, source + origin reference, priority, responsible auditor, status, reopen count if > 0, entry-mode marker for auditor-entered records); the originating finding (or standalone context); root cause; actions table (no., description, responsible person, due date, status, evidence files, progress notes, rejection comments); extension requests with outcomes and preserved original dates; effectiveness block (date, result); immutable comment thread with composer.
- **User actions (state-dependent):** Rep while `awaiting_plan`: edit root cause, add/edit/delete actions, upload, **Submit plan**. Rep while `in_progress`: progress notes, upload evidence, **Mark done** per action, **Request extension**. Auditor on `plan_submitted`: **Approve** / **Return with comment**. Auditor on done actions: **Verify** / **Reject with comment**. Auditor on `effectiveness_check`: set/change date, **Record result** (pass → closed; fail → comment required, reopens). Auditor anytime: logged direct edits (override). Everyone in scope: comment.
- **What happens next:** Every transition fires its matrix email and its change-log entry.

### New CAPA (rep own plant; auditor/admin any plant)
- **Purpose:** Standalone CAPA entry.
- **What is visible:** Plant (fixed for reps), source, origin reference, title, problem description, area, priority; auditors additionally see the Mode B switch ("enter root cause + actions and approve immediately") used for backfilling the Excel CAPAs.
- **What happens next:** Mode A → `awaiting_plan`, plan-due default +14 days, assignment email to the plant rep. Mode B → `in_progress`, flagged auditor-entered.

### Plant Scorecards (auditor/admin)
- **Purpose:** The five-plant comparison.
- **What is visible:** Per plant: latest issued internal audit score (with audit code + date), open CAPAs, overdue count, on-time closure rate (trailing 12 months); simple score trend across that plant's issued internal audits. Empty states for plants with no issued audit yet.

### Management Review Summary (auditor/admin)
- **Purpose:** The ISO 14001 clause 9.3 input, on screen.
- **What is visible:** Period selector (year / half-year); per plant: audits conducted, findings by classification, CAPAs opened and closed, currently overdue, on-time closure rate, latest score; portfolio totals; CSV export.

### Users & Roles (admin)
- **Purpose:** Provisioning.
- **What is visible:** Invite form (email, role, plant for reps); provisioned-users table with Active/Invited status (linked user_id present or pending).
- **What happens next:** Insert `act_user_roles` row → `act-invite-user` sends the auth invite (gracefully handles already-registered colleagues) → link on first sign-in, `act_link_pending_users()` as backfill.

### Master Data (admin)
- **Purpose:** The areas list.
- **User actions:** Add, rename, deactivate areas (deactivated areas keep history, leave the dropdowns).

### Change Log (admin; auditors read too)
- **Purpose:** The defense-in-an-audit screen.
- **What is visible:** Filterable log (entity, event, actor, date) including every status transition, every override edit with field diffs, every extension decision.

---

## Section 9 — Logic and Calculations

### CONDITIONAL: Only complete if the tool calculates, scores, or applies decision rules

**What is calculated or scored:** audit scores, plant scorecard metrics, overdue logic, CAPA-creation rules, priority mapping, and the full notification matrix.

**Inputs:** findings (classification), actions (due dates, done/verified timestamps), CAPA statuses and dates.

**Formula or rules:**

1. **Audit score** (per issued audit): `score = max(0, 100 − 15 × majors − 5 × minors − 1 × observations)`. Recommendations don't count. Weights are fixed in v1 and live in one shared config constant.
2. **Plant scorecard:** latest issued **internal** audit's score; open CAPAs (status ≠ closed); overdue count (open actions with due_date < today, plus CAPAs past plan_due_date still awaiting a plan); on-time closure rate = verified actions with `done_at ≤ due_date` ÷ all verified actions, trailing 12 months. Due-date comparisons use the date approved via extension (the current due_date); originals stay visible in the request history.
3. **CAPA creation at issue:** major_nc and minor_nc → CAPA, always. observation → CAPA only if the auditor's toggle set requires_capa. recommendation → never. One finding → at most one CAPA.
4. **Priority mapping:** major→high, minor→medium, observation→low; auditor-adjustable afterward. Standalone: set at creation.
5. **Defaults:** plan_due_date = issue date + 14 days (auditor-editable at issue); effectiveness_check_date = +90 days when the last action is verified, unless already set.
6. **Notification matrix — instant** (all sends via `act-notify`; one purpose, one link, code in subject):

| Event | Recipient |
|---|---|
| Audit issued (one bundled email listing all new CAPAs + plan due date) | Plant rep |
| Standalone CAPA assigned (Mode A) | Plant rep |
| Plan returned (comment in body) | Plant rep |
| Plan approved | Plant rep |
| Action rejected (comment in body) | Plant rep |
| Extension approved (new date) / rejected (comment) | Plant rep |
| CAPA reopened after failed effectiveness (reason in body) | Plant rep |
| New comment | The other side of that CAPA (rep ↔ responsible auditor) |
| Plan submitted | Responsible auditor |
| Extension requested | Responsible auditor |

Deliberately **not** instant: action marked done (lands in the review queue + digest — no email storm on a productive Friday).

7. **Weekly digest** — Mondays 07:00 Europe/Berlin; empty digest = no email. Rep: actions due ≤ 14 days, overdue items, items waiting on the auditor, audits in the next 60 days. Auditor: their review queue (plans, verifications, extensions), effectiveness checks due ≤ 30 days, overdue per plant. Admin: cross-plant totals + full escalation list.
8. **Daily job** — 06:30 Europe/Berlin: plan-due reminder at −3 days (rep); action-due reminder at −7 days (rep); effectiveness-check reminder at −7 days (responsible auditor); **quiet-overdue rule** — days 1–6 overdue: red flags in-app and in the digest, no email; at overdue **+7 days**: one bundled escalation email per recipient (responsible auditor + admin) listing newly escalated items. `act_notification_log` guarantees nothing is sent twice.
9. **Reference codes:** `AUD-###` and `CAPA-###`, global zero-padded sequences via trigger (the Roadmap's `DC-###` pattern; widens past 999 naturally). Simplified from the interview's illustrative `AUD-2026-P2-03` format — build decision for reliability; year and plant are always visible fields alongside the code.
10. **Responsible-auditor routing for rep-created CAPAs:** until an auditor opens the record and takes/assigns responsibility, "responsible auditor" notifications for that CAPA go to both auditors; first touch assigns.

**Output:** scores 0–100, counts, rates as percentages, red overdue flags, routed emails.

**Edge cases:** plant with no issued internal audit → scorecard shows "no audit yet", no score; audit issued with zero CAPA-spawning findings → issues cleanly, logged, no email storm (rep still gets the issue notice listing zero CAPAs and any recommendations); effectiveness fail → reopen keeps verified actions locked as history and requires new/revised actions before resubmission; paused Supabase project (Free plan) → jobs silently stop — first debugging step is the dashboard wake; deleted auth user → all references SET NULL, records intact; digest/reminder run with nothing due → no sends.

---

## Section 10 — Brand and Visual Direction

**Brand reference:** Brand skill file — `the-corporate-brand` — uploaded flat to the repo root; Claude Code installs it to `.claude/skills/` in the first session and applies it to all UI.

**Visual feel:** Professional and corporate, per the brand skill (The Corporate's existing tools set the precedent: restrained surfaces, hairline borders, disciplined accent use). Status colors for workflow states must remain distinguishable within the brand's constraints; overdue flags must read unmistakably as warnings.

**Reference or inspiration:** The Corporate's Emissions Platform and Decarbonization Roadmap — ACT should feel like their sibling.

---

## Section 11 — API and Credentials

| Service | What it does in this tool | Key required | Where key is stored |
|---------|--------------------------|-------------|-------------------|
| Supabase | Database, Auth, file storage | Anon key (public, browser-safe — RLS is the boundary) | Netlify environment variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) |
| Supabase (server-side) | `act-invite-user`, `act-notify`, scheduled jobs | Service role key | Injected by Supabase at runtime inside Edge Functions only — never in Netlify, the repo, or the browser |
| Resend | Email arm (notifications, digests, escalations) | `RESEND_API_KEY` | Supabase Edge Function secret (all email functions are Edge Functions) |

> **Security rule — no exceptions:** No API key, token, password, or credential may appear in any HTML file, any JavaScript file, or any file committed to GitHub. Key storage follows function placement: keys used by Netlify Functions and the frontend are stored as **Netlify environment variables**; keys used by Supabase Edge Functions (database-triggered arms) are stored as **Supabase Edge Function secrets** — Edge Functions cannot read Netlify environment variables. Claude Code must enforce this regardless of tier or context.

**Credentials readiness:**

| Credential | Status | Where to get it |
|-----------|--------|----------------|
| Supabase anon key | Available (existing project) | Supabase dashboard → Project Settings → API |
| Supabase service role key | Available (runtime-injected in Edge Functions) | Supabase dashboard → Project Settings → API |
| Resend API key | Available — builder confirmed the account is ready | Resend dashboard |

---

## Section 12 — Out of Scope — Phase 2

| Deferred feature | Reason it is deferred |
|-----------------|----------------------|
| In-tool audit checklists (executing the audit inside ACT) | Validate planning + findings + CAPA loop first; checklist execution is its own build |
| Individual action-owner accounts | Rep-only at plant level in v1; responsible_person stays a text field |
| Read-only viewer role (plant managers, global director) | Not needed for the 8-user test phase |
| Formal dispute workflow on findings | Comment thread + logged auditor override covers v1 |
| CSV/bulk historical import | Backfill happens manually via Mode B for currently open CAPAs only |
| Designed PDF reports (management review pack) | On-screen + CSV first; PDF is a designed output with its own intent |
| File versioning on attachments | Replace + change log is enough for v1 |
| Configurable reminder cadences / per-user notification preferences | Fixed offsets (−7/−3/+7) in v1 |
| Teams or Slack integration | Email only in v1 |
| Additional standards (ISO 45001/50001/9001) activation | Structure ready (standard field); one value live |
| Audit scoring weights editable in the UI | Fixed constants in v1, changeable in one code location |

---

## Section 13 — Acceptance Criteria

| # | What to verify | Expected result | Done? |
|---|---------------|-----------------|-------|
| 1 | Anon and no-ACT-role users | Zero rows readable on every `act_` table and the `act-files` bucket; signed-in user without a role lands on Access Not Provisioned | [ ] |
| 2 | Rep plant isolation | Rep for plant A reads zero rows of plant B across audits, findings, CAPAs, actions, files, comments, extensions | [ ] |
| 3 | Existing tools untouched | Post-build re-run of the shared-project verification matrix: `esg_admin` / `plant_manager` / `sourcing_manager` behavior on `ec_`/`tc_`/`dr_` data unchanged; ACT roles read zero `ec_`/`dr_` rows; no existing object modified (schema diff clean beyond `act_` additions) | [ ] |
| 4 | Audit lifecycle | planned → in_progress → conducted → issued works; postpone and cancel require reasons; cancelled is terminal and stays visible; all transitions in the change log | [ ] |
| 5 | Issue spawns CAPAs correctly | Fixture audit (2 major, 1 minor, 1 obs-with-toggle, 1 obs-without, 1 recommendation) issues → exactly 4 CAPAs with priorities high/high/medium/low, plan due date set, findings locked, one bundled email to the rep | [ ] |
| 6 | Plan loop | Rep must supply root cause + ≥1 action to submit; return requires a comment and reopens editing; approve locks the plan and flips actions to in_progress; post-approval rep edits to locked fields are blocked by the guard trigger | [ ] |
| 7 | Execution + verification gate | Mark-done requires rep of that plant; evidence upload lands in `act-files` under the action path; reject requires a comment and returns the action to in_progress; verifying the last action moves the CAPA to effectiveness_check with a default date +90 days | [ ] |
| 8 | Effectiveness gate | Pass closes with closed_at; fail requires a comment, reopens to awaiting_plan, increments reopen_count, keeps verified actions locked | [ ] |
| 9 | Extensions | Rep request snapshots the old date; approval updates the action due date while the original stays visible; rejection requires a comment | [ ] |
| 10 | Standalone CAPAs | Rep can create only for their own plant, Mode A, forced awaiting_plan; auditor Mode B lands directly in_progress flagged auditor_entered | [ ] |
| 11 | Comments immutable | No role can edit or delete a comment; system comments appear on return/reject/fail | [ ] |
| 12 | Override trail | A direct auditor edit to a locked CAPA/action writes a change-log row with the field diff | [ ] |
| 13 | Score formula | Fixture from criterion 5 scores 100 − 30 − 5 − 2 = 63; scorecard shows it with correct open/overdue/on-time numbers; plant without issued audits shows the empty state | [ ] |
| 14 | CSV exports | Register export honors active filters; management review export matches the on-screen numbers | [ ] |
| 15 | Instant emails | Each matrix event sends exactly one correctly-routed email with code in subject and deep link; responsible-auditor routing (not all-auditors) verified; action-done sends nothing | [ ] |
| 16 | Scheduled jobs | Daily job at 06:30 Europe/Berlin sends −7/−3/−7 reminders once (idempotent via act_notification_log); overdue days 1–6 silent; +7 escalation bundles to responsible auditor + admin. Monday 07:00 digests per role; empty digest not sent | [ ] |
| 17 | Users & invites | Admin invite creates the role row + auth invite via `act-invite-user`; already-registered colleague handled gracefully; link-on-first-sign-in and backfill both work; non-admin caller gets 403 | [ ] |
| 18 | Deploy | Live on Netlify; magic-link sign-in works on the deployed domain (redirect URL added); role-aware routing correct on desktop and mobile; GDPR data note visible | [ ] |

---

## Section 14 — Build Path

**This tool's tier:** Tier 3

---

### Pre-build steps — complete these before opening Claude Code

- [ ] Tool Architect skill — interview complete, this spec is written and confirmed by the builder
- [ ] Project Governor skill — CLAUDE.md and PROGRESS.md produced from this spec (**the Governor session needs `supabase-setup.md` as an input — existing project**)
- [ ] GitHub repo created by the builder
- [ ] product-spec.md uploaded to the GitHub repo root
- [ ] CLAUDE.md uploaded to the GitHub repo root
- [ ] PROGRESS.md uploaded to the GitHub repo root
- [ ] Brand skill file (`the-corporate-brand`) uploaded to the GitHub repo root
- [ ] Current `supabase-setup.md` (Roadmap build, through migration 0021) uploaded to the GitHub repo root
- [ ] Netlify connected to the GitHub repo (Netlify MCP not active)
- [ ] All credentials identified and ready to enter as environment variables — not written in any file (see Section 11)

> Claude Code organizes these files into the correct folder structure (docs/, .claude/skills/) automatically at the start of the first session.

---

### Tier 3 — build session

- [ ] Open Claude Code in the project folder
- [ ] Claude Code runs First Session Setup: creates docs/, moves reference files, installs the brand skill
- [ ] Claude Code reads product-spec.md, CLAUDE.md, and PROGRESS.md
- [ ] **Supabase — existing project:** Claude Code reads docs/supabase-setup.md AND verifies the live schema via MCP before making any changes; then builds only additive `act_` objects per Section 4's coexistence rules
- [ ] Claude Code builds all tables, RLS policies, workflow functions, triggers, the `act-files` bucket, Edge Functions (`act-invite-user`, `act-notify`, two scheduled jobs), and Auth-side ACT plumbing via Supabase MCP
- [ ] Claude Code updates docs/supabase-setup.md with a new ACT section at every database save point
- [ ] Claude Code builds the frontend
- [ ] Test locally before deploying
- [ ] **Netlify MCP not active:** push to main → Netlify deploys; builder adds the two `VITE_` environment variables in the Netlify dashboard; builder adds the ACT domain to Supabase Auth Redirect URLs
- [ ] Re-run the existing-tools verification matrix (acceptance criterion 3)
- [ ] Optional post-build: run Supabase QA skill to verify schema, RLS, and auth configuration

---

## Section 15 — Open Questions

| Question | Who answers it | Blocking? |
|----------|---------------|-----------|
| Upgrade The Corporate Space to Supabase Pro before production rollout (Free confirmed for testing; pause breaks scheduled jobs and all four tools) | Builder | No for the build — Yes before rollout |
| DPO briefing and works-council check for a task-tracking internal tool | Builder (internal, before rollout) | No for the build — Yes before rollout |
| Resend sender address/domain for ACT notifications (e.g. act@…) | Builder, during build session | No — resolve during build |
| Admin headcount assumed 1 (the global EHS lead); confirm whether one of the two auditors doubles as admin (role rows make either trivial) | Builder | No |
| Exact wording/branding of notification email templates | Builder reviews Claude Code's drafts during build | No |

---

## Section 16 — Tool Version History

> This section tracks changes to the tool being built — not to this template.

| Version | Date | What changed in the tool |
|---------|------|--------------------------|
| v1.0 | 07 August 2026 | Initial build |

---

*This spec is written for Claude Code. It assumes zero prior context. Every decision, rule, and requirement must be explicit enough that the builder can hand this document to Claude Code without a single verbal explanation.*
