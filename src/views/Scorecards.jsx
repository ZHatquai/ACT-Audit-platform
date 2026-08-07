import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/AuthContext';
import { PageTitle, EmptyState, ErrorNote } from '../components/ui';
import { fmtDate } from '../lib/format';
import {
  latestInternalScore,
  scoreTrend,
  overdueItems,
  onTimeClosureRate,
  openCapas,
  groupFindings,
} from '../lib/metrics';

// Minimal inline score trend — ink polyline on the linen card, no chart
// library. Y axis is the fixed 0–100 score scale.
function TrendLine({ points }) {
  const W = 240;
  const H = 56;
  const PAD = 8;
  if (points.length === 0) return null;
  const xs = points.map((_, i) =>
    points.length === 1 ? W / 2 : PAD + (i * (W - 2 * PAD)) / (points.length - 1),
  );
  const ys = points.map((p) => PAD + ((100 - p.score) * (H - 2 * PAD)) / 100);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full h-14 block"
      role="img"
      aria-label="Score trend across issued internal audits"
    >
      {points.length > 1 && (
        <polyline
          points={xs.map((x, i) => `${x},${ys[i]}`).join(' ')}
          fill="none"
          stroke="#000000"
          strokeWidth="1.5"
        />
      )}
      {xs.map((x, i) => (
        <circle key={points[i].audit.id} cx={x} cy={ys[i]} r="2.5" fill="#000000">
          <title>{`${points[i].audit.audit_code} — ${points[i].score}`}</title>
        </circle>
      ))}
    </svg>
  );
}

// Plant Scorecards (auditor/admin) — the five-plant comparison. Metrics come
// from lib/metrics so this screen always agrees with the Plant Dashboard.
export default function Scorecards() {
  const { plants } = useAuth();

  const [audits, setAudits] = useState([]);
  const [capas, setCapas] = useState([]);
  const [actions, setActions] = useState([]);
  const [findings, setFindings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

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

  // Scores count findings from issued audits only.
  const findingsByAudit = useMemo(() => {
    const issuedIds = new Set(audits.filter((a) => a.status === 'issued').map((a) => a.id));
    return groupFindings(findings.filter((f) => issuedIds.has(f.audit_id)));
  }, [audits, findings]);

  const cards = useMemo(
    () =>
      activePlants.map((p) => ({
        plant: p,
        latest: latestInternalScore(p.plant_id, audits, findingsByAudit),
        trend: scoreTrend(p.plant_id, audits, findingsByAudit),
        open: openCapas(p.plant_id, capas).length,
        overdue: overdueItems(p.plant_id, capas, actions).count,
        rate: onTimeClosureRate(p.plant_id, capas, actions),
      })),
    [activePlants, audits, capas, actions, findingsByAudit],
  );

  if (loading) {
    return (
      <div>
        <PageTitle kicker="Portfolio" title="Plant Scorecards" />
        <p className="tc-label">Loading…</p>
      </div>
    );
  }

  return (
    <div>
      <PageTitle kicker="Portfolio" title="Plant Scorecards" />
      <ErrorNote>{error}</ErrorNote>

      {activePlants.length === 0 ? (
        <EmptyState>No active plants found in the plant register.</EmptyState>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {cards.map(({ plant, latest, trend, open, overdue, rate }) => (
            <div key={plant.plant_id} className="tc-card">
              <h2 className="tc-h3 mb-4">{plant.plant_name}</h2>

              <div className="mb-5">
                <p className="tc-label mb-1">Latest internal audit score</p>
                {latest ? (
                  <>
                    <p className="font-display text-4xl text-ink leading-none">{latest.score}</p>
                    <p className="text-xs text-stone mt-2">
                      {latest.audit.audit_code} — issued {fmtDate(latest.audit.issued_at)}
                    </p>
                  </>
                ) : (
                  <p className="text-stone text-sm">No audit yet</p>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3 border-t-hairline border-stone/35 pt-4 mb-5">
                <div>
                  <p className="tc-label mb-1">Open CAPAs</p>
                  <p className="font-display text-2xl text-ink">{open}</p>
                </div>
                <div>
                  <p className="tc-label mb-1">Overdue</p>
                  <p className={`font-display text-2xl ${overdue > 0 ? 'text-error' : 'text-ink'}`}>
                    {overdue}
                  </p>
                </div>
                <div>
                  <p className="tc-label mb-1">On-time 12 mo</p>
                  <p className="font-display text-2xl text-ink">
                    {rate === null ? '—' : `${rate}%`}
                  </p>
                </div>
              </div>

              {trend.length > 0 && (
                <div className="border-t-hairline border-stone/35 pt-4">
                  <p className="tc-label mb-2">Score trend — issued internal audits</p>
                  <TrendLine points={trend} />
                  {trend.length > 1 && (
                    <div className="flex justify-between text-xs text-stone mt-1">
                      <span>{fmtDate(trend[0].audit.issued_at)}</span>
                      <span>{fmtDate(trend[trend.length - 1].audit.issued_at)}</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
