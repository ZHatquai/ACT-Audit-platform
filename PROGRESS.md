# PROGRESS — ACT — Audit & CAPA Tracker

> Claude Code: read this file at the start of every session, before touching
> anything. Update it at every save point. Replace content — do not append.
> History lives in git.

**Session:** 1 — first build session
**Last updated:** 07 August 2026 — by Claude Code, session 1
**Live URL:** none yet [Rule: fill in after the first successful deploy]

## Current state
Database live and verified: migrations 0022–0029 applied to "The Corporate Space" via MCP — act_private helpers, act_user_roles (admin seeded), all 13 act_ tables with explicit RLS, guard/audit/immutability triggers, code sequences, the 15 workflow functions, the private act-files bucket with scoped storage policies, and the 0029 trigger-function grant hardening. Verified live: anon fully denied, unprovisioned authenticated users read zero rows, both auth triggers coexist, all shared objects untouched (policy counts + RLS confirmed on every protected table — acceptance criterion 3 pass). All four Edge Functions deployed and ACTIVE (act-invite-user, act-notify, act-daily, act-digest, verify_jwt on); pg_cron + pg_net enabled and the four cron slots scheduled and active. Frontend: all 15 views implemented (untested), full notify matrix wired after each workflow RPC, CSV exports (register filtered + management review), GDPR data-note footer, brand system; `npm run build` passes. docs/supabase-setup.md carries the full ACT section (0022–0029).
[Rule: this section describes what exists and works right now — never what is planned. Completed checklist items get absorbed here in compressed form.]

## Last session
Session 1 (in progress): First Session Setup; authored, adversarially reviewed, applied, and live-verified all ACT migrations; deployed the four Edge Functions and scheduled the cron jobs; implemented all 15 views; build passes.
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
[Rule: one line per decision made during the build that is not in the spec — prompt structures, field formats, naming choices, library picks. Future sessions depend on these to stay consistent.]

## Known issues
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
