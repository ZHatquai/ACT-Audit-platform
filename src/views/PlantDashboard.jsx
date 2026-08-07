import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth, usePlantName } from '../lib/AuthContext';
import {
  PageTitle,
  EmptyState,
  ErrorNote,
  StatusBadge,
  PriorityBadge,
  OverdueFlag,
  Stat,
} from '../components/ui';
import { fmtDate, isOverdue, daysOverdue } from '../lib/format';
import {
  latestInternalScore,
  overdueItems,
  onTimeClosureRate,
  openCapas,
  groupFindings,
} from '../lib/metrics';

// Plant Dashboard (rep) — one screen answering "what does my plant owe, and
// what's coming." RLS already scopes every read to the rep's own plant.
export default function PlantDashboard() {
  const { profile } = useAuth();
  const plantName = usePlantName();
  const navigate = useNavigate();

  const [audits, setAudits] = useState([]);
  const [capas, setCapas] = useState([]);
  const [actions, setActions] = useState([]);
  const [findings, setFindings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const plantId = profile?.plant_id;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      const [auditsRes, capasRes, actionsRes, findingsRes] = await Promise.all([
        supabase.from('act_audits').select('*').order('scheduled_start', { ascending: true }),
        supabase.from('act_capas').select('*').order('created_at', { ascending: true }),
        supabase.from('act_actions').select('*'),
        supabase.from('act_findings').select('*'),
      ]);
      if (cancelled) return;
      const firstError =
        auditsRes.error || capasRes.error || actionsRes.error || findingsRes.error;
      if (firstError) setError(firstError.message);
      setAudits(auditsRes.data ?? []);
      setCapas(capasRes.data ?? []);
      setActions(actionsRes.data ?? []);
      setFindings(findingsRes.data ?? []);
      setLoading(false);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  // Findings restricted to issued audits (RLS already does this for reps;
  // the client-side filter keeps the metrics honest regardless).
  const issuedAuditIds = useMemo(
    () => new Set(audits.filter((a) => a.status === 'issued').map((a) => a.id)),
    [audits],
  );
  const issuedFindings = useMemo(
    () => findings.filter((f) => issuedAuditIds.has(f.audit_id)),
    [findings, issuedAuditIds],
  );

  const latest = useMemo(
    () => latestInternalScore(plantId, audits, groupFindings(issuedFindings)),
    [plantId, audits, issuedFindings],
  );
  const open = useMemo(() => openCapas(plantId, capas), [plantId, capas]);
  const overdue = useMemo(
    () => overdueItems(plantId, capas, actions),
    [plantId, capas, actions],
  );
  const closureRate = useMemo(
    () => onTimeClosureRate(plantId, capas, actions),
    [plantId, capas, actions],
  );

  // Upcoming program: everything not yet issued — planned, in progress,
  // conducted, plus postponed/cancelled with their reasons.
  const upcomingAudits = useMemo(
    () => audits.filter((a) => a.status !== 'issued'),
    [audits],
  );

  const auditById = useMemo(() => new Map(audits.map((a) => [a.id, a])), [audits]);

  const recommendations = useMemo(() => {
    const recs = issuedFindings.filter((f) => f.classification === 'recommendation');
    return recs.sort((a, b) => {
      const codeA = auditById.get(a.audit_id)?.audit_code ?? '';
      const codeB = auditById.get(b.audit_id)?.audit_code ?? '';
      return codeA.localeCompare(codeB) || (a.finding_no ?? 0) - (b.finding_no ?? 0);
    });
  }, [issuedFindings, auditById]);

  // Open (in_progress / done) actions per CAPA — for next-due and overdue flags.
  const openActionsByCapa = useMemo(() => {
    const map = new Map();
    for (const a of actions) {
      if (a.status !== 'in_progress' && a.status !== 'done') continue;
      if (!map.has(a.capa_id)) map.set(a.capa_id, []);
      map.get(a.capa_id).push(a);
    }
    return map;
  }, [actions]);

  function nextActionDue(capaId) {
    const acts = openActionsByCapa.get(capaId) ?? [];
    if (acts.length === 0) return null;
    return acts.reduce((min, a) => (a.due_date < min ? a.due_date : min), acts[0].due_date);
  }

  // Worst overdue on a CAPA: plan past due while awaiting a plan, or the most
  // overdue open action. 0 = nothing overdue.
  function capaOverdueDays(capa) {
    let days = 0;
    if (capa.status === 'awaiting_plan' && capa.plan_due_date && isOverdue(capa.plan_due_date)) {
      days = daysOverdue(capa.plan_due_date);
    }
    for (const a of openActionsByCapa.get(capa.id) ?? []) {
      if (isOverdue(a.due_date)) days = Math.max(days, daysOverdue(a.due_date));
    }
    return days;
  }

  function auditTypeLabel(a) {
    if (a.audit_type === 'external') {
      return a.external_body ? `External — ${a.external_body}` : 'External';
    }
    return 'Internal';
  }

  function auditDates(a) {
    return a.scheduled_end && a.scheduled_end !== a.scheduled_start
      ? `${fmtDate(a.scheduled_start)} – ${fmtDate(a.scheduled_end)}`
      : fmtDate(a.scheduled_start);
  }

  if (loading) {
    return (
      <div>
        <PageTitle kicker={plantName(plantId)} title="Plant Dashboard" />
        <p className="tc-label">Loading…</p>
      </div>
    );
  }

  return (
    <div>
      <PageTitle kicker={plantName(plantId)} title="Plant Dashboard" />
      <ErrorNote>{error}</ErrorNote>

      {/* CAPA health + latest score */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-12">
        <div className="tc-card-elevated">
          <p className="tc-label mb-1">Latest internal audit score</p>
          <p className="font-display text-3xl text-ink">{latest ? latest.score : '—'}</p>
          <p className="text-xs text-stone mt-1">
            {latest
              ? `${latest.audit.audit_code} — issued ${fmtDate(latest.audit.issued_at)}`
              : 'No issued internal audit yet'}
          </p>
        </div>
        <Stat label="Open CAPAs" value={open.length} />
        <Stat label="Overdue items" value={overdue.count} warn={overdue.count > 0} />
        <Stat
          label="On-time closure, 12 months"
          value={closureRate === null ? '—' : `${closureRate}%`}
        />
      </div>

      {/* Upcoming and planned audits */}
      <section className="mb-12">
        <h2 className="tc-h3 mb-4">Upcoming audits</h2>
        {upcomingAudits.length === 0 ? (
          <EmptyState>No audits are planned for your plant right now.</EmptyState>
        ) : (
          <div className="tc-card-elevated p-0 overflow-x-auto">
            <table className="tc-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Type</th>
                  <th>Standard</th>
                  <th>Scheduled</th>
                  <th>Status</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {upcomingAudits.map((a) => (
                  <tr
                    key={a.id}
                    className="tc-row-link"
                    onClick={() => navigate(`/audits/${a.id}`)}
                  >
                    <td className="whitespace-nowrap font-normal">{a.audit_code}</td>
                    <td>{auditTypeLabel(a)}</td>
                    <td className="whitespace-nowrap">{a.standard}</td>
                    <td className="whitespace-nowrap">{auditDates(a)}</td>
                    <td>
                      <StatusBadge status={a.status} />
                    </td>
                    <td className="text-stone">
                      {(a.status === 'postponed' || a.status === 'cancelled') && a.status_reason
                        ? a.status_reason
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Open CAPAs */}
      <section className="mb-12">
        <h2 className="tc-h3 mb-4">Open CAPAs</h2>
        {open.length === 0 ? (
          <EmptyState>No open CAPAs. Your plant owes nothing at the moment.</EmptyState>
        ) : (
          <div className="tc-card-elevated p-0 overflow-x-auto">
            <table className="tc-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Title</th>
                  <th>Priority</th>
                  <th>Status</th>
                  <th>Plan due</th>
                  <th>Next action due</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {open.map((c) => {
                  const overdueDays = capaOverdueDays(c);
                  const nextDue = nextActionDue(c.id);
                  const showPlanDue =
                    c.status === 'awaiting_plan' || c.status === 'plan_submitted';
                  return (
                    <tr
                      key={c.id}
                      className="tc-row-link"
                      onClick={() => navigate(`/capas/${c.id}`)}
                    >
                      <td className="whitespace-nowrap font-normal">{c.capa_code}</td>
                      <td>{c.title}</td>
                      <td>
                        <PriorityBadge priority={c.priority} />
                      </td>
                      <td>
                        <StatusBadge status={c.status} />
                      </td>
                      <td className="whitespace-nowrap">
                        {showPlanDue && c.plan_due_date ? fmtDate(c.plan_due_date) : '—'}
                      </td>
                      <td className="whitespace-nowrap">{nextDue ? fmtDate(nextDue) : '—'}</td>
                      <td>{overdueDays > 0 && <OverdueFlag days={overdueDays} />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Recommendations — recorded, never actioned */}
      <section className="mb-12">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
          <h2 className="tc-h3">Recommendations</h2>
          <p className="tc-label">No action required</p>
        </div>
        {recommendations.length === 0 ? (
          <EmptyState>No recommendations recorded from issued audits yet.</EmptyState>
        ) : (
          <div className="tc-card-elevated p-0 overflow-x-auto">
            <table className="tc-table">
              <thead>
                <tr>
                  <th>Audit</th>
                  <th>Title</th>
                  <th>Description</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {recommendations.map((f) => {
                  const audit = auditById.get(f.audit_id);
                  return (
                    <tr
                      key={f.id}
                      className="tc-row-link"
                      onClick={() => navigate(`/audits/${f.audit_id}`)}
                    >
                      <td className="whitespace-nowrap font-normal">
                        {audit?.audit_code ?? '—'}
                      </td>
                      <td>{f.title}</td>
                      <td className="text-stone">{f.description || '—'}</td>
                      <td className="whitespace-nowrap">
                        <span className="tc-label">No action required</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
