# PROGRESS — ACT — Audit & CAPA Tracker

> Claude Code: read this file at the start of every session, before touching
> anything. Update it at every save point. Replace content — do not append.
> History lives in git.

**Session:** 0 — build not started
**Last updated:** 07 August 2026 — by Project Governor, pre-build
**Live URL:** none yet [Rule: fill in after the first successful deploy]

## Current state
Nothing built. Repo contains CLAUDE.md, PROGRESS.md, product-spec.md, supabase-setup.md (current through the Roadmap build, migration 0021), the-corporate-brand SKILL.md (brand skill — installed in session 1). GitHub repo created by the builder; Netlify connection not yet confirmed.
[Rule: this section describes what exists and works right now — never what is planned. Completed checklist items get absorbed here in compressed form.]

## Last session
None — the first build session has not happened yet.
[Rule: 3–5 lines maximum. Replace each session — what was built, changed, or fixed.]

## Remaining work
- [ ] First Session Setup: create docs/, move product-spec.md and supabase-setup.md, install the the-corporate-brand skill, commit (see CLAUDE.md Session Protocol)
- [ ] Connect to Supabase project "The Corporate Space", read docs/supabase-setup.md, and verify the live schema via MCP before any database work
- [ ] Create ACT auth plumbing + all act_ tables, RLS policies, guard/audit triggers, and code sequences; append the ACT section to docs/supabase-setup.md
- [ ] Build the workflow functions and the private act-files bucket with storage policies; deploy act-invite-user
- [ ] Re-run the existing-tools verification matrix — Supplier Portal, Emissions Platform, and Roadmap behavior unchanged (spec acceptance criterion 3)
- [ ] Build Login — magic-link sign-in with role-aware redirect
- [ ] Build Access Not Provisioned — dead-end for users without an ACT role
- [ ] Build App Shell — role-aware navigation with the GDPR data-note footer link
- [ ] Build Plant Dashboard — rep's own-plant audits, CAPAs, overdue flags, score
- [ ] Build Audit Program — all-plants audit list, filters, New Audit
- [ ] Build Audit Detail — details, status moves, findings entry, files, Issue flow
- [ ] Build Review Queue — plans, verifications, extensions, effectiveness checks
- [ ] Build CAPA Register — portfolio table, filters, CSV export button
- [ ] Build CAPA Detail — full lifecycle: draft, submit, approve/return, execute, verify, effectiveness, extensions, comments
- [ ] Build New CAPA — standalone entry, rep own-plant Mode A, auditor Mode B
- [ ] Build Plant Scorecards — five-plant comparison with score trend and empty states
- [ ] Build Management Review Summary — per-plant period summary with CSV export
- [ ] Build Users & Roles — admin invite flow and provisioned-users table
- [ ] Build Master Data — areas list management (add, rename, deactivate)
- [ ] Build Change Log — filterable override/audit trail view
- [ ] Wire CSV exports: register (filtered) and management review summary
- [ ] Wire instant email matrix via act-notify — bundled issue email, routed events, idempotent sends
- [ ] Wire the daily 06:30 Europe/Berlin job — reminders, quiet-overdue flags, +7 escalations
- [ ] Wire the Monday 07:00 Europe/Berlin digest job — per-user digests, empty digests skipped
- [ ] Add the permanent GDPR data note with the confirmed statement to the footer
- [ ] Local test pass — full walkthrough of every view before deploying
- [ ] Acceptance criteria pass — verify every criterion in spec Section "Acceptance Criteria" (18) before deploy
- [ ] Deploy to Netlify — builder connects the repo, adds environment variables in the Netlify dashboard, and adds the ACT domain to Supabase Auth Redirect URLs
[Rule: completed items leave this list and are absorbed into Current state. This list only shrinks.]

## Build decisions
None yet.
[Rule: one line per decision made during the build that is not in the spec — prompt structures, field formats, naming choices, library picks. Future sessions depend on these to stay consistent.]

## Known issues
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
