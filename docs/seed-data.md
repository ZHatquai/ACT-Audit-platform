# ACT — Seed Dataset (Demo / Backfill)

**Purpose:** populate ACT with a realistic three-year audit history so every feature is visible on first sign-in: the audit program across all five plants, findings of every classification, CAPAs in every lifecycle state, an overdue escalation, a reopened CAPA, extensions, a return loop, and a live review queue.
**Author:** Zyad Hatquai · **Date:** 07 August 2026 · **"Today" for all state logic:** 07 August 2026

---

## Instructions for Claude Code

1. **Load order:** seed only AFTER the full `act_` schema, RLS, triggers, and sequences exist and the existing-tools verification matrix has passed. Load as ONE removable migration (`seed_act_demo_data`), mirroring the Roadmap's removable-demo precedent (its migration 0020).
2. **Direct inserts are sanctioned here.** This is historical backfill: insert rows with their stated statuses and dates directly, bypassing the workflow functions. Everywhere else, statuses move only through the functions — this migration is the single exception, and it must say so in a comment.
3. **Plant aliases.** Resolve before inserting and print the mapping to the builder:
   - `P1` = the Poland plant — resolve from `tc_plants` by `country` matching Poland (case-insensitive). If no unique match, STOP and ask the builder for the mapping.
   - `P2`–`P5` = the four remaining active plants, ordered by `plant_id` ascending.
4. **Users.** Seed `act_user_roles`: `z.hatquai@gmail.com`, role `ehs_admin`, plant NULL. Resolve his existing `auth.users` id by email (he is the project's first ESG admin and already exists); use it for `lead_auditor`, `responsible_auditor`, `created_by`, `verified_by`, `decided_by`, and comment `author`. If unlinked, leave `user_id` NULL — the link trigger and backfill handle it.
5. **Responsible persons** on all actions: the literal text `Unknown` (plant assignees to be named later).
6. **Codes and sequences:** insert with the exact codes below, then advance both sequences so the next live records are `AUD-009` and `CAPA-019`.
7. **Files:** no evidence files are seeded. `done` and `verified` actions stand without attachments; note this once in the migration comment.
8. **Comments:** all authored by Zyad (no plant accounts exist yet). System-style comments (return, rejection, effectiveness fail) are inserted directly with the texts below.
9. **Timestamps:** use the dates given; `created_at` may equal the earliest sensible date per row. Dates are DD Month YYYY.

---

## Audit program — 3-year cycle check

Rule: every plant audited at least once every 3 years.

| Plant | 2023 | 2024 | 2025 | 2026 | Cycle status |
|---|---|---|---|---|---|
| P1 (Poland) | AUD-001 Mar | — | — | AUD-007 planned Nov | Due 2026 — planned ✓ |
| P2 | AUD-002 Sep | — | AUD-006 Sep | — | ✓ |
| P3 | — | AUD-003 May | — | AUD-008 postponed | Due 2027 ✓ |
| P4 | — | AUD-004 Oct (external) | — | — | Due 2027 ✓ |
| P5 | — | — | AUD-005 Feb | — | Due 2028 ✓ |

## Audits

| Code | Plant | Type | External body | Dates | Status | Status reason | Issued | Plan due | Scope |
|---|---|---|---|---|---|---|---|---|---|
| AUD-001 | P1 | internal | — | 14–16 Mar 2023 | issued | — | 20 Mar 2023 | 03 Apr 2023 | Full EMS, ISO 14001:2015 all clauses |
| AUD-002 | P2 | internal | — | 19–20 Sep 2023 | issued | — | 26 Sep 2023 | 10 Oct 2023 | Full EMS, focus compliance obligations |
| AUD-003 | P3 | internal | — | 14–15 May 2024 | issued | — | 21 May 2024 | 04 Jun 2024 | Full EMS, focus monitoring & warehouse |
| AUD-004 | P4 | external | TÜV SÜD | 08–09 Oct 2024 | issued | — | 15 Oct 2024 | 29 Oct 2024 | Surveillance audit (transcribed from TÜV report) |
| AUD-005 | P5 | internal | — | 11–12 Feb 2025 | issued | — | 18 Feb 2025 | 04 Mar 2025 | Full EMS, focus utilities & wastewater |
| AUD-006 | P2 | internal | — | 23–24 Sep 2025 | issued | — | 30 Sep 2025 | 14 Oct 2025 | Full EMS + follow-up of AUD-002 themes |
| AUD-007 | P1 | internal | — | 17–18 Nov 2026 | planned | — | — | — | 3-year re-audit; follow-up AUD-001 CAPAs; verify CAPA-017 on site |
| AUD-008 | P3 | internal | — | (was 05–06 May 2026) | postponed | Planned production shutdown moved the audit window; reschedule H1 2027 | — | — | Full EMS |

Lead auditor on all eight: Zyad (z.hatquai@gmail.com).

---

## Findings

Classification values: `major_nc`, `minor_nc`, `observation`, `recommendation`. `Req. CAPA` maps to `requires_capa`.

### AUD-001 — P1, issued 20 Mar 2023 · score 89

| No | Class | Req. CAPA | Clause | Area | Finding |
|---|---|---|---|---|---|
| 1 | minor_nc | yes | 8.1 | Wastewater | pH neutralization step before sewer discharge not logged on night shifts; no record for 11 of 30 sampled nights |
| 2 | minor_nc | yes | 7.5 | Waste Management | Hazardous waste drums in interim store missing accumulation start dates on labels |
| 3 | observation | yes | 8.2 | Outdoor Areas | Tank farm spill kit incomplete: absorbent booms missing, last check tag 8 months old |
| 4 | recommendation | no | 9.1.1 | Utilities & Energy | Consider sub-metering compressed air to quantify leakage losses |

### AUD-002 — P2, issued 26 Sep 2023 · score 79

| No | Class | Req. CAPA | Clause | Area | Finding |
|---|---|---|---|---|---|
| 1 | major_nc | yes | 6.1.3 / 9.1.2 | Production | Air permit condition (annual scrubber stack test) not performed for 2022; legal register not updated with the 2023 permit amendment |
| 2 | minor_nc | yes | 7.2 | Waste Management | Two new operators handling hazardous waste without documented training |
| 3 | observation | no | 6.2 | Offices | Environmental objectives not communicated at shopfloor boards |
| 4 | recommendation | no | 8.1 | Utilities & Energy | Evaluate heat recovery from the purified-water plant |

### AUD-003 — P3, issued 21 May 2024 · score 89

| No | Class | Req. CAPA | Clause | Area | Finding |
|---|---|---|---|---|---|
| 1 | minor_nc | yes | 9.1.1 | Laboratories | Wastewater analyzer calibration overdue by 3 months; no calibration status tag on the instrument |
| 2 | minor_nc | yes | 8.1 | Warehouse & Logistics | Oxidizers staged next to flammables in receiving area during overnight holding |
| 3 | observation | yes | 7.4 | Production | Contractors start shutdown maintenance without an environmental briefing |
| 4 | recommendation | no | 6.1.2 | Waste Management | Pilot solvent recovery for the IPA waste stream |

### AUD-004 — P4, external (TÜV SÜD), issued 15 Oct 2024 · score 94

| No | Class | Req. CAPA | Clause | Area | Finding |
|---|---|---|---|---|---|
| 1 | minor_nc | yes | 8.2 | Outdoor Areas | Annual tank-farm spill drill not performed in 2023 or 2024 |
| 2 | observation | yes | 9.1.2 | Offices | Compliance evaluation records do not state the method or criteria applied |
| 3 | recommendation | no | 6.1.2 | Production | Update the aspects register for the new coating line before the next surveillance |

### AUD-005 — P5, issued 18 Feb 2025 · score 93

| No | Class | Req. CAPA | Clause | Area | Finding |
|---|---|---|---|---|---|
| 1 | minor_nc | yes | 8.1 | Utilities & Energy | Refrigerant leak checks on the chiller plant below required F-Gas frequency |
| 2 | observation | yes | 7.5 | Wastewater | Discharge monitoring results kept in a personal spreadsheet outside the controlled system |
| 3 | observation | yes | 8.1 | Maintenance | Waste-oil collection points at two workshops without drip trays |
| 4 | recommendation | no | 7.5 | Laboratories | Digitize SDS access at lab benches |

### AUD-006 — P2, issued 30 Sep 2025 · score 79

| No | Class | Req. CAPA | Clause | Area | Finding |
|---|---|---|---|---|---|
| 1 | major_nc | yes | 9.1.1 / 10.2 | Production | Scrubber differential-pressure monitoring gaps recur on weekend shifts — repeat of the AUD-002 monitoring theme, escalated to major |
| 2 | minor_nc | yes | 6.1.2 | Production | Aspects register not updated after the solvent recovery unit installation |
| 3 | observation | yes | 8.2 | Warehouse & Logistics | Emergency shower in the drum store blocked by pallets during the audit walk |
| 4 | recommendation | no | 9.1.1 | Offices | Join the corporate energy-monitoring rollout early |

---

## CAPAs

Priorities derive from classification (major→high, minor→medium, observation→low) unless noted as auditor-adjusted. `Mode` = entry_mode. Responsible auditor on all: Zyad.

| Code | Plant | Origin | Source | Priority | Status today | Key dates / state detail |
|---|---|---|---|---|---|---|
| CAPA-001 | P1 | AUD-001 F1 | internal_audit | medium | closed | Reopened once: first plan approved 05 Apr 2023, actions verified 26 May 2023, effectiveness FAILED 20 Oct 2023 (night-shift gaps recurred); reopened, second plan approved 10 Nov 2023, actions verified 26 Jan 2024, effectiveness PASSED 15 Apr 2024, closed 15 Apr 2024. reopen_count 1 |
| CAPA-002 | P1 | AUD-001 F2 | internal_audit | medium | closed | Plan approved 12 Apr 2023; verified 22 May 2023; effectiveness passed 12 Sep 2023; closed |
| CAPA-003 | P1 | AUD-001 F3 | internal_audit | low | closed | Plan approved 12 Apr 2023; verified 05 May 2023; effectiveness passed 28 Jul 2023; closed |
| CAPA-004 | P2 | AUD-002 F1 | internal_audit | high | closed | Plan approved 17 Oct 2023; stack-test action extended (see extensions); all verified 21 Dec 2023; effectiveness passed 31 Mar 2024; closed |
| CAPA-005 | P2 | AUD-002 F2 | internal_audit | medium | closed | Plan approved 17 Oct 2023; verified 30 Nov 2023; effectiveness passed 28 Feb 2024; closed |
| CAPA-006 | P3 | AUD-003 F1 | internal_audit | medium | closed | Plan approved 10 Jun 2024; verified 30 Aug 2024; effectiveness passed 29 Nov 2024; closed |
| CAPA-007 | P3 | AUD-003 F2 | internal_audit | medium | effectiveness_check | Plan approved 10 Jun 2024; layout action extended (see extensions); all verified 12 May 2026; effectiveness_check_date 20 Aug 2026 (in the auditor's due-soon queue) |
| CAPA-008 | P3 | AUD-003 F3 | internal_audit | low | closed | Plan approved 10 Jun 2024; verified 15 Jul 2024; effectiveness passed 10 Oct 2024; closed |
| CAPA-009 | P4 | AUD-004 F1 | external_audit | medium | in_progress | Plan approved 09 Dec 2024; drill action extended (see extensions), marked done 10 Jul 2026 — awaiting verification today; second action in progress due 30 Sep 2026 |
| CAPA-010 | P4 | AUD-004 F2 | external_audit | low | closed | Plan approved 09 Dec 2024; verified 20 Jan 2025; effectiveness passed 25 Apr 2025; closed |
| CAPA-011 | P5 | AUD-005 F1 | internal_audit | medium | in_progress | Plan approved 12 Mar 2025; both actions in progress, due 15 Oct 2026 and 30 Nov 2026 — on track |
| CAPA-012 | P5 | AUD-005 F2 | internal_audit | medium (auditor raised from low) | in_progress | Plan approved 12 Mar 2025; action rejected at verification 05 Jun 2026 (see comments), back in progress, due 30 Jun 2026 — OVERDUE 38 days today, escalated; open extension request pending (see extensions) |
| CAPA-013 | P5 | AUD-005 F3 | internal_audit | low | closed | Plan approved 12 Mar 2025; verified 30 Apr 2025; effectiveness passed 31 Jul 2025; closed |
| CAPA-014 | P2 | AUD-006 F1 | internal_audit | high | plan_submitted | Plan overdue for months, first submitted 06 Jul 2026, RETURNED 10 Jul 2026 (see comments), resubmitted 28 Jul 2026 — in the auditor's approval queue today |
| CAPA-015 | P2 | AUD-006 F2 | internal_audit | medium | awaiting_plan | plan_due_date 14 Oct 2025 — plan OVERDUE today, flagged and escalated |
| CAPA-016 | P2 | AUD-006 F3 | internal_audit | low | in_progress | Plan approved 20 Oct 2025; action 1 verified 15 Dec 2025; action 2 in progress due 18 Aug 2026 (inside the next digest's 14-day window) |
| CAPA-017 | P1 | standalone — "WIOŚ inspection, protocol of 05 Mar 2026" | authority_inspection | high | in_progress | Mode A, created 10 Mar 2026, plan approved 24 Mar 2026; action 1 verified 20 Jul 2026; action 2 in progress due 31 Aug 2026; on-site verification slot noted for AUD-007 |
| CAPA-018 | P4 | standalone — "Diesel spill at loading bay 2, 12 Jun 2026" | incident | medium | in_progress | Mode B (auditor_entered) 16 Jun 2026, plan entered and approved same day; action 1 verified 03 Jul 2026; action 2 in progress due 15 Sep 2026 |

Root causes (one line each, stored on the CAPA):
- CAPA-001: SOP lacked a night-shift logging step and no automated capture existed; after reopen: manual logging is unreliable at low staffing — data capture must be automatic.
- CAPA-002: no labeling step at the point of waste generation. · CAPA-003: spill-kit checks had no owner after area reorganisation.
- CAPA-004: compliance calendar died with the departing engineer; no deputy rule. · CAPA-005: onboarding matrix missing the hazardous-waste module.
- CAPA-006: calibration handled ad hoc without contract or tagging. · CAPA-007: receiving area had no segregation layout for overnight staging. · CAPA-008: permit-to-work lacked an environmental briefing step.
- CAPA-009: drill ownership unassigned after security outsourcing. · CAPA-010: evaluation template had no method field.
- CAPA-011: F-Gas schedule not transferred into the maintenance system. · CAPA-012: no controlled home for discharge data; single-person dependency. · CAPA-013: drip trays never specified for satellite collection points.
- CAPA-014: weekend shift handover omits scrubber checks; monitoring rests on one weekday role (root cause of the repeat).
- CAPA-015: management-of-change checklist has no aspects-register trigger. · CAPA-016: drum store used as pallet overflow; no floor marking.
- CAPA-017: outfall access was never engineered; sampling depended on weather-safe improvisation. · CAPA-018: bund joint sealant past service life; contractor refuelling procedure silent on drip control.

---

## Actions

All `responsible_person` = Unknown. Status values: draft / in_progress / done / verified. Verified actions verified by Zyad.

| CAPA | # | Action | Due | Status | Done | Verified |
|---|---|---|---|---|---|---|
| CAPA-001 | 1 | Revise discharge SOP with explicit night-shift pH logging step | 15 May 2023 | verified | 12 May 2023 | 26 May 2023 |
| CAPA-001 | 2 | Retrain all shift operators on the revised SOP | 15 May 2023 | verified | 10 May 2023 | 26 May 2023 |
| CAPA-001 | 3 | (post-reopen) Automate pH data capture to LIMS with out-of-range alarm | 15 Jan 2024 | verified | 20 Jan 2024 | 26 Jan 2024 |
| CAPA-002 | 1 | Pre-printed accumulation-date labels at all generation points | 15 May 2023 | verified | 08 May 2023 | 22 May 2023 |
| CAPA-002 | 2 | Weekly drum-store label check added to EHS round | 15 May 2023 | verified | 08 May 2023 | 22 May 2023 |
| CAPA-003 | 1 | Restock tank farm spill kit; monthly checklist with named owner | 30 Apr 2023 | verified | 28 Apr 2023 | 05 May 2023 |
| CAPA-004 | 1 | Commission the overdue scrubber stack test | 30 Nov 2023 → ext. 20 Dec 2023 | verified | 18 Dec 2023 | 21 Dec 2023 |
| CAPA-004 | 2 | Compliance obligations calendar with deputy rule; update legal register | 30 Nov 2023 | verified | 22 Nov 2023 | 21 Dec 2023 |
| CAPA-005 | 1 | Document hazardous-waste training for both operators; fix onboarding matrix | 15 Nov 2023 | verified | 14 Nov 2023 | 30 Nov 2023 |
| CAPA-006 | 1 | Calibration contract for the analyzer; status tags on all monitored instruments | 31 Jul 2024 | verified | 25 Jul 2024 | 30 Aug 2024 |
| CAPA-007 | 1 | Rebuild receiving layout with segregation zones; floor marking | 30 Nov 2025 → ext. 31 Mar 2026 | verified | 28 Apr 2026 | 12 May 2026 |
| CAPA-007 | 2 | WMS rule blocking oxidizer/flammable co-staging | 31 Mar 2026 | verified | 28 Apr 2026 | 12 May 2026 |
| CAPA-008 | 1 | Environmental briefing added to permit-to-work for contractors | 30 Jun 2024 | verified | 28 Jun 2024 | 15 Jul 2024 |
| CAPA-009 | 1 | Conduct tank-farm spill drill with municipal fire brigade | 30 Jun 2025 → ext. 30 Jun 2026 | done — awaiting verification | 10 Jul 2026 | — |
| CAPA-009 | 2 | Annual drill in EHS calendar with named owner and deputy | 30 Sep 2026 | in_progress | — | — |
| CAPA-010 | 1 | Compliance evaluation template updated with method and criteria fields | 15 Jan 2025 | verified | 10 Jan 2025 | 20 Jan 2025 |
| CAPA-011 | 1 | Load F-Gas leak-check schedule into the maintenance system | 15 Oct 2026 | in_progress | — | — |
| CAPA-011 | 2 | Close 2025 leak-check gaps and file records | 30 Nov 2026 | in_progress | — | — |
| CAPA-012 | 1 | Migrate discharge monitoring records into the controlled system; retire the spreadsheet | 30 Jun 2026 | in_progress (rejected 05 Jun 2026, resubmission pending) | — | — |
| CAPA-013 | 1 | Install drip trays at both waste-oil collection points | 30 Apr 2025 | verified | 25 Apr 2025 | 30 Apr 2025 |
| CAPA-014 | 1 | (submitted plan) Add scrubber ΔP checks to weekend handover; second trained monitor per weekend shift | 31 Oct 2026 | draft | — | — |
| CAPA-014 | 2 | (submitted plan) Auto-alarm on ΔP excursion to shift lead phone | 30 Nov 2026 | draft | — | — |
| CAPA-016 | 1 | Clear and floor-mark the emergency shower zone | 30 Nov 2025 | verified | 10 Dec 2025 | 15 Dec 2025 |
| CAPA-016 | 2 | Weekly drum-store housekeeping check incl. shower access | 18 Aug 2026 | in_progress | — | — |
| CAPA-017 | 1 | Engineer safe access platform at the stormwater outfall | 30 Jun 2026 | verified | 15 Jul 2026 | 20 Jul 2026 |
| CAPA-017 | 2 | Update the sampling plan; recover the two missed 2025 samples via agreed substitute schedule | 31 Aug 2026 | in_progress | — | — |
| CAPA-018 | 1 | Repair bund joint at loading bay 2 | 30 Jun 2026 | verified | 30 Jun 2026 | 03 Jul 2026 |
| CAPA-018 | 2 | Retrain logistics contractors on refuelling drip control | 15 Sep 2026 | in_progress | — | — |

Note: CAPA-016 action 1 was verified late (done 10 Dec vs due 30 Nov 2025) — deliberate, so the on-time closure rate is not 100%.

## Extension requests

| CAPA / action | Old due | Proposed | Justification | Status | Decided |
|---|---|---|---|---|---|
| CAPA-004 / 1 | 30 Nov 2023 | 20 Dec 2023 | Accredited stack-test lab availability | approved | 20 Nov 2023 |
| CAPA-007 / 1 | 30 Nov 2025 | 31 Mar 2026 | Layout rebuild coupled to the warehouse racking project | approved | 18 Nov 2025 |
| CAPA-009 / 1 | 30 Jun 2025 | 30 Jun 2026 | Fire brigade availability and site construction; drill combined with the 2026 emergency exercise | approved | 12 Jun 2025 |
| CAPA-012 / 1 | 30 Jun 2026 | 30 Sep 2026 | LIMS integration slipped to the Q3 vendor release | open | — |

## Comments (all authored by Zyad)

| CAPA | Date | Text |
|---|---|---|
| CAPA-001 | 20 Oct 2023 | Effectiveness check failed: September night-shift logs show the same gaps. Manual logging is not a reliable control at low staffing — reopened; the revised plan must remove the manual dependency. |
| CAPA-012 | 05 Jun 2026 | Verification rejected: screenshot evidence is not sufficient. Resubmit with the controlled-system record and the signed data-transfer log. |
| CAPA-014 | 10 Jul 2026 | Returned: the root cause restates the symptom. Analyze why weekend monitoring differs from weekday — staffing, handover, or competence — and rebuild the actions from that. |
| CAPA-015 | 12 May 2026 | Plan is seven months overdue. This is a register-integrity finding with a repeat risk at the next surveillance — escalating; plan expected within two weeks. |
| CAPA-017 | 24 Mar 2026 | Authority deadline is firm. On-site verification will be part of AUD-007 in November. |

---

## Expected outcomes after seeding (verification aid)

- **Plant scorecards (latest issued internal audit):** P1 = 89 (AUD-001) · P2 = 79 (AUD-006) · P3 = 89 (AUD-003) · P4 = no internal audit yet (empty state; external AUD-004 exists) · P5 = 93 (AUD-005).
- **Review queue today:** approvals: CAPA-014 · verifications: CAPA-009 action 1 · extensions: CAPA-012 (open) · effectiveness due ≤ 30 days: CAPA-007 (20 Aug 2026).
- **Overdue and escalated:** CAPA-012 action 1 (due 30 Jun 2026) and CAPA-015 plan (due 14 Oct 2025).
- **Next Monday digest includes:** CAPA-016 action 2 (due 18 Aug, inside 14 days) for the P2 rep view; the full queue above for the auditor.
- **Status mix:** closed 9 · in_progress 6 · effectiveness_check 1 · plan_submitted 1 · awaiting_plan 1 · reopened history 1 (CAPA-001) · Mode B 1 (CAPA-018) · sources: internal_audit 14, external_audit 2, authority_inspection 1, incident 1.
- **Audit states:** issued 6 · planned 1 (AUD-007) · postponed 1 (AUD-008, with reason).
