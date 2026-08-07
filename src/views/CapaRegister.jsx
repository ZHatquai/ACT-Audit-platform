import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth, usePlantName, isAuditorRole } from '../lib/AuthContext';
import {
  PageTitle,
  EmptyState,
  ErrorNote,
  StatusBadge,
  PriorityBadge,
  OverdueFlag,
} from '../components/ui';
import { fmtDate, isOverdue, daysOverdue } from '../lib/format';
import { CAPA_STATUS_LABELS, SOURCE_LABELS, PRIORITY_LABELS } from '../lib/config';
import { downloadCsv } from '../lib/csv';

// CAPA Register — the full portfolio for auditors/admin; reps reach the same
// route and RLS scopes them to their own plant's CAPAs.
export default function CapaRegister() {
  const { profile, plants } = useAuth();
  const plantName = usePlantName();
  const navigate = useNavigate();
  const isAuditor = isAuditorRole(profile?.role);

  const [capas, setCapas] = useState(null);
  const [actions, setActions] = useState([]);
  const [comments, setComments] = useState([]);
  const [emails, setEmails] = useState({});
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({
    plant: '',
    status: '',
    source: '',
    priority: '',
    overdueOnly: false,
  });

  useEffect(() => {
    async function load() {
      const [capaRes, actionRes, commentRes] = await Promise.all([
        supabase.from('act_capas').select('*').order('created_at', { ascending: false }),
        supabase.from('act_actions').select('capa_id, status, due_date'),
        supabase.from('act_comments').select('capa_id'),
      ]);
      const err = capaRes.error ?? actionRes.error ?? commentRes.error;
      if (err) {
        setError(err.message);
        return;
      }
      setCapas(capaRes.data ?? []);
      setActions(actionRes.data ?? []);
      setComments(commentRes.data ?? []);
    }
    load();
  }, []);

  // Resolve responsible-auditor emails via the controlled lookup function —
  // reps cannot read other rows of act_user_roles directly.
  useEffect(() => {
    if (!capas) return;
    const ids = [...new Set(capas.map((c) => c.responsible_auditor).filter(Boolean))];
    if (ids.length === 0) return;
    Promise.all(
      ids.map(async (id) => {
        const { data, error: err } = await supabase.rpc('act_user_email', { p_user_id: id });
        if (err) {
          setError(err.message);
          return [id, null];
        }
        return [id, data];
      }),
    ).then((pairs) => setEmails((prev) => ({ ...prev, ...Object.fromEntries(pairs) })));
  }, [capas]);

  // Enrich every CAPA with its due picture: open/overdue actions, the next
  // relevant date for its status, and the client-side comment count.
  const enriched = useMemo(() => {
    if (!capas) return null;
    const actionsByCapa = new Map();
    for (const a of actions) {
      if (!actionsByCapa.has(a.capa_id)) actionsByCapa.set(a.capa_id, []);
      actionsByCapa.get(a.capa_id).push(a);
    }
    const commentCounts = new Map();
    for (const c of comments) {
      commentCounts.set(c.capa_id, (commentCounts.get(c.capa_id) ?? 0) + 1);
    }
    return capas.map((c) => {
      const acts = actionsByCapa.get(c.id) ?? [];
      const open = acts.filter((a) => a.status === 'in_progress' || a.status === 'done');
      const overdueActs = open.filter((a) => isOverdue(a.due_date));
      const planOverdue = c.status === 'awaiting_plan' && isOverdue(c.plan_due_date);
      const overdue = planOverdue || overdueActs.length > 0;
      const overdueDays = Math.max(
        planOverdue ? daysOverdue(c.plan_due_date) : 0,
        ...overdueActs.map((a) => daysOverdue(a.due_date)),
        0,
      );
      let nextDue = null;
      let dueLabel = '';
      if (c.status === 'awaiting_plan' || c.status === 'plan_submitted') {
        nextDue = c.plan_due_date;
        dueLabel = 'Plan due';
      } else if (c.status === 'in_progress') {
        const dues = open.map((a) => a.due_date).filter(Boolean).sort();
        nextDue = dues[0] ?? null;
        dueLabel = 'Next action';
      } else if (c.status === 'effectiveness_check') {
        nextDue = c.effectiveness_check_date;
        dueLabel = 'Effectiveness';
      }
      return {
        ...c,
        openCount: open.length,
        overdueCount: overdueActs.length,
        overdue,
        overdueDays,
        nextDue,
        dueLabel,
        commentCount: commentCounts.get(c.id) ?? 0,
      };
    });
  }, [capas, actions, comments]);

  const filtered = useMemo(
    () =>
      (enriched ?? []).filter(
        (c) =>
          (!filters.plant || c.plant_id === filters.plant) &&
          (!filters.status || c.status === filters.status) &&
          (!filters.source || c.source === filters.source) &&
          (!filters.priority || c.priority === filters.priority) &&
          (!filters.overdueOnly || c.overdue),
      ),
    [enriched, filters],
  );

  function auditorLabel(c) {
    if (!c.responsible_auditor) return null;
    return emails[c.responsible_auditor] ?? '…';
  }

  // CSV export honors the active filters (browser-only, spec Export arm).
  function exportCsv() {
    downloadCsv(
      'capa-register.csv',
      [
        'CAPA code',
        'Plant',
        'Source',
        'Priority',
        'Title',
        'Status',
        'Responsible auditor',
        'Plan due date',
        'Open actions',
        'Overdue actions',
        'Created',
        'Closed',
      ],
      filtered.map((c) => [
        c.capa_code,
        plantName(c.plant_id),
        SOURCE_LABELS[c.source] ?? c.source,
        PRIORITY_LABELS[c.priority] ?? c.priority,
        c.title,
        CAPA_STATUS_LABELS[c.status] ?? c.status,
        auditorLabel(c) ?? 'unassigned',
        c.plan_due_date ?? '',
        c.openCount,
        c.overdueCount,
        String(c.created_at ?? '').slice(0, 10),
        c.closed_at ? String(c.closed_at).slice(0, 10) : '',
      ]),
    );
  }

  return (
    <div>
      <PageTitle
        kicker={isAuditor ? 'All plants' : plantName(profile?.plant_id)}
        title={isAuditor ? 'CAPA Register' : 'CAPAs'}
      >
        <button
          className="tc-btn-secondary"
          onClick={exportCsv}
          disabled={!enriched || filtered.length === 0}
        >
          Export CSV
        </button>
        <button className="tc-btn-primary" onClick={() => navigate('/capas/new')}>
          New CAPA
        </button>
      </PageTitle>

      <ErrorNote>{error}</ErrorNote>

      <div className="flex flex-wrap items-center gap-3 mb-6">
        {isAuditor && (
          <select
            className="tc-input w-auto"
            value={filters.plant}
            onChange={(e) => setFilters({ ...filters, plant: e.target.value })}
            aria-label="Filter by plant"
          >
            <option value="">All plants</option>
            {plants.map((p) => (
              <option key={p.plant_id} value={p.plant_id}>
                {p.plant_name}
              </option>
            ))}
          </select>
        )}
        <select
          className="tc-input w-auto"
          value={filters.status}
          onChange={(e) => setFilters({ ...filters, status: e.target.value })}
          aria-label="Filter by status"
        >
          <option value="">All statuses</option>
          {Object.entries(CAPA_STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="tc-input w-auto"
          value={filters.source}
          onChange={(e) => setFilters({ ...filters, source: e.target.value })}
          aria-label="Filter by source"
        >
          <option value="">All sources</option>
          {Object.entries(SOURCE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="tc-input w-auto"
          value={filters.priority}
          onChange={(e) => setFilters({ ...filters, priority: e.target.value })}
          aria-label="Filter by priority"
        >
          <option value="">All priorities</option>
          {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            checked={filters.overdueOnly}
            onChange={(e) => setFilters({ ...filters, overdueOnly: e.target.checked })}
          />
          <span className="tc-label">Overdue only</span>
        </label>
      </div>

      {enriched === null && !error ? (
        <p className="tc-label">Loading…</p>
      ) : filtered.length === 0 ? (
        <EmptyState>
          {(enriched ?? []).length === 0
            ? isAuditor
              ? 'No CAPAs yet. Issue an audit or create a standalone CAPA with New CAPA.'
              : 'No CAPAs for your plant yet.'
            : 'No CAPAs match the current filters.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="tc-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Plant</th>
                <th>Source</th>
                <th>Priority</th>
                <th>Status</th>
                <th>Responsible auditor</th>
                <th>Due</th>
                <th>Comments</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => (
                <tr key={c.id} className="tc-row-link" onClick={() => navigate(`/capas/${c.id}`)}>
                  <td className="font-normal whitespace-nowrap">
                    {c.capa_code}
                    <p className="text-xs text-stone font-light max-w-[16rem] truncate" title={c.title}>
                      {c.title}
                    </p>
                  </td>
                  <td>{plantName(c.plant_id)}</td>
                  <td>{SOURCE_LABELS[c.source] ?? c.source}</td>
                  <td>
                    <PriorityBadge priority={c.priority} />
                  </td>
                  <td>
                    <StatusBadge status={c.status} />
                  </td>
                  <td>
                    {c.responsible_auditor ? (
                      auditorLabel(c)
                    ) : (
                      <span className="text-stone">— unassigned</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap">
                    {c.nextDue ? (
                      <>
                        <span className="tc-label block">{c.dueLabel}</span>
                        {fmtDate(c.nextDue)}
                      </>
                    ) : (
                      '—'
                    )}
                    {c.overdue && (
                      <p className="mt-0.5">
                        <OverdueFlag days={c.overdueDays} />
                      </p>
                    )}
                  </td>
                  <td>{c.commentCount > 0 ? c.commentCount : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
