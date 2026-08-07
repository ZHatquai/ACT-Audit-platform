// Scorecard + overdue metrics (spec Section 9.2) — one shared implementation
// so the Plant Dashboard, Scorecards, and Management Review always agree.
import { auditScore } from './config';
import { todayISO } from './format';

// Latest issued INTERNAL audit for a plant, with its score.
// findingsByAudit: Map(audit_id -> findings[])
export function latestInternalScore(plantId, audits, findingsByAudit) {
  const issued = audits
    .filter((a) => a.plant_id === plantId && a.audit_type === 'internal' && a.status === 'issued')
    .sort((a, b) => (a.issued_at ?? '').localeCompare(b.issued_at ?? ''));
  if (issued.length === 0) return null;
  const latest = issued[issued.length - 1];
  return {
    audit: latest,
    score: auditScore(findingsByAudit.get(latest.id) ?? []),
  };
}

// Score trend across a plant's issued internal audits, oldest first.
export function scoreTrend(plantId, audits, findingsByAudit) {
  return audits
    .filter((a) => a.plant_id === plantId && a.audit_type === 'internal' && a.status === 'issued')
    .sort((a, b) => (a.issued_at ?? '').localeCompare(b.issued_at ?? ''))
    .map((a) => ({ audit: a, score: auditScore(findingsByAudit.get(a.id) ?? []) }));
}

// Overdue count: open actions past due + CAPAs past plan_due_date still
// awaiting a plan. Due-date comparisons use the current due date (extensions
// already applied); originals live in the extension request rows.
export function overdueItems(plantId, capas, actions) {
  const today = todayISO();
  const plantCapas = capas.filter((c) => c.plant_id === plantId);
  const capaIds = new Set(plantCapas.map((c) => c.id));
  const overdueActions = actions.filter(
    (a) => capaIds.has(a.capa_id) && (a.status === 'in_progress' || a.status === 'done') && a.due_date < today,
  );
  const overduePlans = plantCapas.filter(
    (c) => c.status === 'awaiting_plan' && c.plan_due_date && c.plan_due_date < today,
  );
  return { overdueActions, overduePlans, count: overdueActions.length + overduePlans.length };
}

// On-time closure rate: verified actions with done_at <= due_date ÷ all
// verified actions, trailing 12 months (by verified_at).
export function onTimeClosureRate(plantId, capas, actions) {
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - 12);
  const capaIds = new Set(capas.filter((c) => c.plant_id === plantId).map((c) => c.id));
  const verified = actions.filter(
    (a) =>
      capaIds.has(a.capa_id) &&
      a.status === 'verified' &&
      a.verified_at &&
      new Date(a.verified_at) >= cutoff,
  );
  if (verified.length === 0) return null;
  const onTime = verified.filter(
    (a) => a.done_at && String(a.done_at).slice(0, 10) <= a.due_date,
  ).length;
  return Math.round((onTime / verified.length) * 100);
}

export function openCapas(plantId, capas) {
  return capas.filter((c) => c.plant_id === plantId && c.status !== 'closed');
}

// Group a findings list by audit_id into a Map.
export function groupFindings(findings) {
  const map = new Map();
  for (const f of findings) {
    if (!map.has(f.audit_id)) map.set(f.audit_id, []);
    map.get(f.audit_id).push(f);
  }
  return map;
}
