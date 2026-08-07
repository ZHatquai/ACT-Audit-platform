// Shared scoring configuration — the single place the fixed v1 weights live
// (spec Section 9.1: score = max(0, 100 − 15×major − 5×minor − 1×observation)).
export const SCORE_WEIGHTS = {
  major_nc: 15,
  minor_nc: 5,
  observation: 1,
  recommendation: 0,
};

export function auditScore(findings) {
  const penalty = findings.reduce(
    (sum, f) => sum + (SCORE_WEIGHTS[f.classification] ?? 0),
    0,
  );
  return Math.max(0, 100 - penalty);
}

// Trailing window for the on-time closure rate, in months.
export const ON_TIME_WINDOW_MONTHS = 12;

export const CLASSIFICATION_LABELS = {
  major_nc: 'Major NC',
  minor_nc: 'Minor NC',
  observation: 'Observation',
  recommendation: 'Recommendation',
};

export const CAPA_STATUS_LABELS = {
  awaiting_plan: 'Awaiting plan',
  plan_submitted: 'Plan submitted',
  in_progress: 'In progress',
  effectiveness_check: 'Effectiveness check',
  closed: 'Closed',
};

export const AUDIT_STATUS_LABELS = {
  planned: 'Planned',
  in_progress: 'In progress',
  conducted: 'Conducted',
  issued: 'Issued',
  postponed: 'Postponed',
  cancelled: 'Cancelled',
};

export const ACTION_STATUS_LABELS = {
  draft: 'Draft',
  in_progress: 'In progress',
  done: 'Done',
  verified: 'Verified',
};

export const SOURCE_LABELS = {
  internal_audit: 'Internal audit',
  external_audit: 'External audit',
  authority_inspection: 'Authority inspection',
  incident: 'Incident',
  management_review: 'Management review',
  other: 'Other',
};

export const PRIORITY_LABELS = { high: 'High', medium: 'Medium', low: 'Low' };

// GDPR data note (spec Section 7) — rendered by the footer on every screen.
export const DATA_NOTE =
  "This tool stores audit, finding, and corrective-action records for The Corporate's EHS management system, including names of responsible employees and user emails. Data is stored in the EU (Frankfurt) and used only for EHS compliance management. To correct or request deletion of personal data, contact the EHS Admin.";
