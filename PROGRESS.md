# PROGRESS — ACT — Audit & CAPA Tracker

> Claude Code: read this file at the start of every session, before touching
> anything. Update it at every save point. Replace content — do not append.
> History lives in git.

**Session:** 2
**Last updated:** 07 August 2026 — by Claude Code, session 2
**Live URL:** none yet [Rule: fill in after the first successful deploy]

## Current state
Database live and verified: migrations 0022–0029 applied to "The Corporate Space" via MCP — act_private helpers, act_user_roles (admin seeded), all 13 act_ tables with explicit RLS, guard/audit/immutability triggers, code sequences, the 15 workflow functions, the private act-files bucket with scoped storage policies, and the 0029 trigger-function grant hardening. Verified live: anon fully denied, unprovisioned authenticated users read zero rows, both auth triggers coexist, all shared objects untouched (policy counts + RLS confirmed on every protected table — acceptance criterion 3 pass). All four Edge Functions deployed and ACTIVE (act-invite-user, act-notify, act-daily, act-digest, verify_jwt on); pg_cron + pg_net enabled and the four cron slots scheduled and active. Frontend: all 15 views implemented (untested), full notify matrix wired after each workflow RPC, CSV exports (register filtered + management review), GDPR data-note footer, brand system; `npm run build` passes. docs/supabase-setup.md carries the full ACT section (0022–0030). Demo dataset loaded: migration 0030 seeded 8 audits, 23 findings, 18 CAPAs, 28 actions, 4 extension requests, 5 comments and 110 backfilled change-log rows from docs/seed-data.md; every "Expected outcomes" line in that file verified live (scorecards 89/79/89/empty/93, review queue, overdue set, digest window, status mix, next codes AUD-009 / CAPA-019).
[Rule: this section describes what exists and works right now — never what is planned. Completed checklist items get absorbed here in compressed form.]

## Last session
Session 2: added docs/seed-data.md to the repo and loaded it as migration 0030 (removable demo data) — plant aliases resolved live, all 18 CAPAs / 8 audits seeded with their stated statuses and dates, change log backfilled, sequences left at AUD-009 / CAPA-019. Verified the whole "Expected outcomes" block against the live database.
[Rule: 3–5 lines maximum. Replace each session — what was built, changed, or fixed.]

## Remaining work
- [ ] Builder: set Supabase Edge Function secrets — RESEND_API_KEY (required) and ACT_SITE_URL (after the Netlify URL exists); emails fail with a clear 500 until set
- [ ] Local test pass — full walkthrough of every view before deploying
- [ ] Acceptance criteria pass — verify every criterion in spec Section "Acceptance Criteria" (18) before deploy
- [ ] Deploy to Netlify — builder connects the repo, adds the two VITE_ environment variables in the Netlify dashboard, and adds the ACT domain to Supabase Auth Redirect URLs (magic links fail without it)
[Rule: completed items leave this list and are absorbed into Current state. This list only shrinks.]

## Build decisions
- This session develops on branch claude/details-review-meepo8 per the session's explicit branch instruction; the builder merges to main to trigger Netlify. CLAUDE.md's push-to-main applies once work is merged.
- The brand skill file was not in the repo root; it was installed into .claude/skills/the-corporate-brand/ from the builder's user-level skill of the same name (identical content).
- docs/supabase-setup.md is regenerated from the live schema (verified via MCP) because the seeded copy was never uploaded; pre-ACT state is documented as observed live, through migration 0021.
- The cron schedules live in supabase/jobs/act_cron.sql with an __ANON_KEY__ placeholder and are applied via SQL, not a migration — no key ever sits in the repo's migration history. Both-slot UTC scheduling + in-function Berlin-time gate makes the jobs DST-proof.
- 0029 revokes RPC-surface EXECUTE on all 16 ACT trigger functions (security-advisor WARNs; mirrors the ec_ 0013 hardening). Remaining advisor WARNs on act_ workflow RPCs are the intentional self-authorizing pattern shared with ec_/dr_.
- act_notification_log dedupe is a UNIQUE index (kind, coalesce(entity_id), recipient); notification kinds carry an occurrence discriminator so legitimate repeats are distinct kinds.
- Seed 0030 resolves plant aliases at run time (P1 = the unique active Poland plant; P2–P5 = the next four active plants by plant_id ascending) rather than hardcoding ids — this also excludes the junk TC-FAC-006 row naturally. Resolved: P1=TC-FAC-004 (Poland), P2=TC-FAC-001 (Vietnam), P3=TC-FAC-002 (Mexico), P4=TC-FAC-003 (China), P5=TC-FAC-005 (India).
- Seed 0030 inserts row-by-row in ordered loops and cross-references by audit_code / capa_code: codes come from sequences and finding_no / action_no from max+1 triggers, so insertion order is the numbering and no uuid is ever hardcoded.
- Seed 0030 files each extension request BEFORE moving the action's due date, because act_extension_requests_before_insert snapshots old_due_date from the action row server-side and ignores the supplied value.
- Seed 0030 backfills act_change_log (110 rows) so the Change Log view is not empty; every event is derived from a fact already stated in docs/seed-data.md — no invented transitions.
- The seed dataset gives no titles for the two standalone CAPAs (017, 018), so titles and problem descriptions were composed from their stated origin_reference, root cause and actions, and both were filed under the Outdoor Areas area.
[Rule: one line per decision made during the build that is not in the spec — prompt structures, field formats, naming choices, library picks. Future sessions depend on these to stay consistent.]

## Known issues
- The database currently holds the demo dataset from migration 0030. It is removable (removal SQL is in docs/supabase-setup.md, "Demo data (0030)") and must be cleared before real audit data is entered — its CAPA/audit codes occupy AUD-001..008 and CAPA-001..018.
- RESEND_API_KEY is not yet confirmed as a Supabase Edge Function secret (secrets are not readable via MCP) — no ACT email sends until the builder sets it. ACT_SITE_URL should be set at the same time once the Netlify URL exists.
- supabase-setup.md (Roadmap build, through migration 0021) was never uploaded to the repo despite the pre-build checklist — regenerated from the live schema this session; builder should compare with the Roadmap's copy if discrepancies surface.
- tc_plants contains a sixth row, TC-FAC-006 "TEst" (state Active) — a leftover test plant from another tool's build. It will appear in ACT plant dropdowns via act_list_plants. tc_plants is protected (no writes by ACT); builder should clean it up from whichever tool owns plant management.
- Supabase plan is Free (builder decision for testing): the project pauses after ~1 week idle, which stops the scheduled jobs and breaks all four tools — wake it in the dashboard if REST calls fail.
- Builder pre-rollout task: upgrade "The Corporate Space" to Pro before production use (manual billing step).
- Builder pre-rollout task: brief the DPO and check works-council expectations for a task-tracking internal tool.
- The ec_user_roles compatibility view is a pending-deletion bridge for the Emissions Platform (unification lives in that tool's repo) — ACT must never depend on it.
- Admin headcount assumed 1 (the global EHS lead); confirm whether one of the two auditors doubles as admin.
- Netlify not yet connected to the repo — builder step before the first deploy.
[Rule: bugs, edge cases, and deferred fixes. One line each. Remove when resolved.]

## Notes for next session
None.
[Rule: the builder writes here between sessions. Claude Code reads these aloud at session start, acts on them, then clears this section.]
