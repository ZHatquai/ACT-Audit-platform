import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/AuthContext';
import { PageTitle, EmptyState, ErrorNote } from '../components/ui';
import { fmtDate } from '../lib/format';
import { downloadCsv } from '../lib/csv';
import {
  latestInternalScore,
  overdueItems,
  onTimeClosureRate,
  groupFindings,
} from '../lib/metrics';

const HALVES = [
  ['full', 'Full year'],
  ['h1', 'H1'],
  ['h2', 'H2'],
];

// Management Review Summary (auditor/admin) — the ISO 14001 clause 9.3 input.
// Period-scoped columns: audits conducted, findings, CAPAs opened/closed.
// Snapshot columns (as of today): currently overdue, on-time closure rate,
// latest score. CSV export matches the on-screen numbers exactly.
export default function ManagementReview() {
  const { plants } = useAuth();

  const [audits, setAudits] = useState([]);
  const [capas, setCapas] = useState([]);
  const [actions, setActions] = useState([]);
  const [findings, setFindings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [half, setHalf] = useState('full');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      const [auditsRes, capasRes, actionsRes, findingsRes] = await Promise.all([
        supabase.from('act_audits').select('*'),
        supabase.from('act_capas').select('*'),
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

  const activePlants = useMemo(
    () => plants.filter((p) => String(p.state ?? '').toLowerCase() === 'active'),
    [plants],
  );

  // Year options come from the audit data (schedule and issue years); the
  // current year is always available.
  const years = useMemo(() => {
    const set = new Set([String(new Date().getFullYear())]);
    for (const a of audits) {
      if (a.scheduled_start) set.add(String(a.scheduled_start).slice(0, 4));
      if (a.issued_at) set.add(String(a.issued_at).slice(0, 4));
    }
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [audits]);

  const period = useMemo(
    () => ({
      start: half === 'h2' ? `${year}-07-01` : `${year}-01-01`,
      end: half === 'h1' ? `${year}-06-30` : `${year}-12-31`,
    }),
    [year, half],
  );

  // Latest score uses findings from issued audits only.
  const findingsByAudit = useMemo(() => {
    const issuedIds = new Set(audits.filter((a) => a.status === 'issued').map((a) => a.id));
    return groupFindings(findings.filter((f) => issuedIds.has(f.audit_id)));
  }, [audits, findings]);

  const rows = useMemo(() => {
    const inPeriod = (iso) => {
      if (!iso) return false;
      const d = String(iso).slice(0, 10);
      return d >= period.start && d <= period.end;
    };
    return activePlants.map((p) => {
      const pid = p.plant_id;
      // An audit counts as conducted in the period when it was issued in the
      // period, or when a conducted/issued audit was scheduled to start in it.
      const periodAudits = audits.filter(
        (a) =>
          a.plant_id === pid &&
          (inPeriod(a.issued_at) ||
            ((a.status === 'conducted' || a.status === 'issued') && inPeriod(a.scheduled_start))),
      );
      const auditIds = new Set(periodAudits.map((a) => a.id));
      const byClass = { major_nc: 0, minor_nc: 0, observation: 0, recommendation: 0 };
      for (const f of findings) {
        if (auditIds.has(f.audit_id) && byClass[f.classification] !== undefined) {
          byClass[f.classification] += 1;
        }
      }
      return {
        plant: p,
        auditsConducted: periodAudits.length,
        byClass,
        opened: capas.filter((c) => c.plant_id === pid && inPeriod(c.created_at)).length,
        closed: capas.filter((c) => c.plant_id === pid && inPeriod(c.closed_at)).length,
        overdueNow: overdueItems(pid, capas, actions).count,
        rate: onTimeClosureRate(pid, capas, actions),
        latest: latestInternalScore(pid, audits, findingsByAudit),
      };
    });
  }, [activePlants, audits, capas, actions, findings, findingsByAudit, period]);

  const totals = useMemo(() => {
    const t = {
      auditsConducted: 0,
      major_nc: 0,
      minor_nc: 0,
      observation: 0,
      recommendation: 0,
      opened: 0,
      closed: 0,
      overdueNow: 0,
      rate: null,
    };
    for (const r of rows) {
      t.auditsConducted += r.auditsConducted;
      t.major_nc += r.byClass.major_nc;
      t.minor_nc += r.byClass.minor_nc;
      t.observation += r.byClass.observation;
      t.recommendation += r.byClass.recommendation;
      t.opened += r.opened;
      t.closed += r.closed;
      t.overdueNow += r.overdueNow;
    }
    // Portfolio on-time rate — same rules as lib/metrics, across all active
    // plants' verified actions in the trailing 12 months.
    const cutoff = new Date();
    cutoff.setMonth(cutoff.getMonth() - 12);
    const plantIds = new Set(activePlants.map((p) => p.plant_id));
    const capaIds = new Set(capas.filter((c) => plantIds.has(c.plant_id)).map((c) => c.id));
    const verified = actions.filter(
      (a) =>
        capaIds.has(a.capa_id) &&
        a.status === 'verified' &&
        a.verified_at &&
        new Date(a.verified_at) >= cutoff,
    );
    if (verified.length > 0) {
      const onTime = verified.filter(
        (a) => a.done_at && String(a.done_at).slice(0, 10) <= a.due_date,
      ).length;
      t.rate = Math.round((onTime / verified.length) * 100);
    }
    return t;
  }, [rows, activePlants, capas, actions]);

  function exportCsv() {
    const headers = [
      'Plant',
      'Audits conducted',
      'Major NC',
      'Minor NC',
      'Observations',
      'Recommendations',
      'CAPAs opened',
      'CAPAs closed',
      'Currently overdue',
      'On-time closure rate (%)',
      'Latest internal score',
    ];
    const csvRows = rows.map((r) => [
      r.plant.plant_name,
      r.auditsConducted,
      r.byClass.major_nc,
      r.byClass.minor_nc,
      r.byClass.observation,
      r.byClass.recommendation,
      r.opened,
      r.closed,
      r.overdueNow,
      r.rate === null ? '—' : r.rate,
      r.latest ? r.latest.score : '—',
    ]);
    csvRows.push([
      'Portfolio total',
      totals.auditsConducted,
      totals.major_nc,
      totals.minor_nc,
      totals.observation,
      totals.recommendation,
      totals.opened,
      totals.closed,
      totals.overdueNow,
      totals.rate === null ? '—' : totals.rate,
      '—',
    ]);
    const suffix = half === 'full' ? year : `${year}-${half.toUpperCase()}`;
    downloadCsv(`management-review-${suffix}.csv`, headers, csvRows);
  }

  if (loading) {
    return (
      <div>
        <PageTitle kicker="ISO 14001 · Clause 9.3" title="Management Review Summary" />
        <p className="tc-label">Loading…</p>
      </div>
    );
  }

  return (
    <div>
      <PageTitle kicker="ISO 14001 · Clause 9.3" title="Management Review Summary">
        <select
          className="tc-input w-auto"
          value={year}
          onChange={(e) => setYear(e.target.value)}
          aria-label="Reporting year"
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <div className="flex">
          {HALVES.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setHalf(key)}
              className={`px-3 py-2.5 text-[10px] uppercase tracking-[0.1em] font-medium border-hairline cursor-pointer ${
                half === key
                  ? 'bg-ink text-chalk border-ink'
                  : 'bg-transparent text-ink border-stone hover:bg-chalk'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="tc-btn-secondary" onClick={exportCsv}>
          Export CSV
        </button>
      </PageTitle>
      <ErrorNote>{error}</ErrorNote>

      <p className="text-sm text-stone mb-6">
        Reporting period: {fmtDate(period.start)} – {fmtDate(period.end)}
      </p>

      {activePlants.length === 0 ? (
        <EmptyState>No active plants found in the plant register.</EmptyState>
      ) : (
        <div className="tc-card-elevated p-0 overflow-x-auto">
          <table className="tc-table">
            <thead>
              <tr>
                <th>Plant</th>
                <th>Audits conducted</th>
                <th>Major NC</th>
                <th>Minor NC</th>
                <th>Observations</th>
                <th>Recommendations</th>
                <th>CAPAs opened</th>
                <th>CAPAs closed</th>
                <th>Currently overdue</th>
                <th>On-time rate</th>
                <th>Latest score</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.plant.plant_id}>
                  <td className="whitespace-nowrap font-normal">{r.plant.plant_name}</td>
                  <td>{r.auditsConducted}</td>
                  <td>{r.byClass.major_nc}</td>
                  <td>{r.byClass.minor_nc}</td>
                  <td>{r.byClass.observation}</td>
                  <td>{r.byClass.recommendation}</td>
                  <td>{r.opened}</td>
                  <td>{r.closed}</td>
                  <td className={r.overdueNow > 0 ? 'text-error font-normal' : ''}>
                    {r.overdueNow}
                  </td>
                  <td>{r.rate === null ? '—' : `${r.rate}%`}</td>
                  <td>{r.latest ? r.latest.score : '—'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="font-medium border-t-hairline border-stone">Portfolio total</td>
                <td className="font-medium border-t-hairline border-stone">
                  {totals.auditsConducted}
                </td>
                <td className="font-medium border-t-hairline border-stone">{totals.major_nc}</td>
                <td className="font-medium border-t-hairline border-stone">{totals.minor_nc}</td>
                <td className="font-medium border-t-hairline border-stone">
                  {totals.observation}
                </td>
                <td className="font-medium border-t-hairline border-stone">
                  {totals.recommendation}
                </td>
                <td className="font-medium border-t-hairline border-stone">{totals.opened}</td>
                <td className="font-medium border-t-hairline border-stone">{totals.closed}</td>
                <td
                  className={`font-medium border-t-hairline border-stone ${
                    totals.overdueNow > 0 ? 'text-error' : ''
                  }`}
                >
                  {totals.overdueNow}
                </td>
                <td className="font-medium border-t-hairline border-stone">
                  {totals.rate === null ? '—' : `${totals.rate}%`}
                </td>
                <td className="font-medium border-t-hairline border-stone">—</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <p className="text-xs text-stone mt-4 max-w-3xl">
        Audits count as conducted when their issue date falls in the period, or when a conducted
        or issued audit was scheduled to start in the period; findings are taken from those
        audits. Currently overdue, on-time closure rate (trailing 12 months), and latest internal
        score are as of today, not the selected period.
      </p>
    </div>
  );
}
