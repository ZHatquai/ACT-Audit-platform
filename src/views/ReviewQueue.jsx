import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth, usePlantName } from '../lib/AuthContext';
import {
  PageTitle,
  EmptyState,
  ErrorNote,
  PriorityBadge,
  OverdueFlag,
} from '../components/ui';
import { fmtDate, todayISO, addDaysISO, isOverdue, daysOverdue, plantShort } from '../lib/format';

// Review Queue (auditor/admin) — the daily screen. Four sections, oldest
// first: plans awaiting approval, actions done awaiting verification, open
// extension requests, effectiveness checks due within 30 days or overdue.
// Rows only link — approve/verify/decide happen in the CAPA detail view.

function ageDays(ts) {
  if (!ts) return 0;
  return Math.max(0, Math.floor((Date.now() - new Date(ts).getTime()) / 86400000));
}

function daysUntil(dateIso) {
  if (!dateIso) return null;
  const due = new Date(`${String(dateIso).slice(0, 10)}T00:00:00`);
  const now = new Date(`${todayISO()}T00:00:00`);
  return Math.round((due - now) / 86400000);
}

// Section header with its count in one consistent treatment.
function SectionHead({ title, count }) {
  return (
    <div className="flex items-baseline gap-3 mb-4">
      <h2 className="tc-h3">{title}</h2>
      <span className="tc-label border-hairline border-stone px-2 py-0.5">{count}</span>
    </div>
  );
}

export default function ReviewQueue() {
  const { profile } = useAuth();
  const plantName = usePlantName();
  const navigate = useNavigate();

  const [plans, setPlans] = useState([]);
  const [doneActions, setDoneActions] = useState([]);
  const [extensions, setExtensions] = useState([]);
  const [effChecks, setEffChecks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [scope, setScope] = useState('my'); // 'my' | 'all'

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError('');
      const [plansRes, actionsRes, extRes, effRes] = await Promise.all([
        supabase
          .from('act_capas')
          .select('id, capa_code, plant_id, title, priority, responsible_auditor, updated_at')
          .eq('status', 'plan_submitted')
          .order('updated_at', { ascending: true }),
        supabase
          .from('act_actions')
          .select(
            'id, action_no, description, done_at, capa:act_capas(id, capa_code, plant_id, responsible_auditor)',
          )
          .eq('status', 'done')
          .order('done_at', { ascending: true }),
        supabase
          .from('act_extension_requests')
          .select(
            'id, created_at, old_due_date, proposed_due_date, justification, action:act_actions(id, action_no, capa:act_capas(id, capa_code, plant_id, responsible_auditor))',
          )
          .eq('status', 'open')
          .order('created_at', { ascending: true }),
        supabase
          .from('act_capas')
          .select('id, capa_code, plant_id, title, responsible_auditor, effectiveness_check_date')
          .eq('status', 'effectiveness_check')
          .order('effectiveness_check_date', { ascending: true, nullsFirst: true }),
      ]);
      if (cancelled) return;
      const firstError = plansRes.error || actionsRes.error || extRes.error || effRes.error;
      if (firstError) setError(firstError.message);
      setPlans(plansRes.data ?? []);
      setDoneActions(actionsRes.data ?? []);
      setExtensions(extRes.data ?? []);
      setEffChecks(effRes.data ?? []);
      setLoading(false);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const myId = profile?.user_id;
  const isMine = (responsibleAuditor) => responsibleAuditor != null && responsibleAuditor === myId;
  // "My items" includes unassigned CAPAs — first touch assigns them.
  const inMyScope = (responsibleAuditor) =>
    responsibleAuditor == null || responsibleAuditor === myId;

  // Effectiveness checks: due within the next 30 days, overdue, or undated.
  const effWindow = useMemo(() => {
    const limit = addDaysISO(todayISO(), 30);
    return effChecks.filter(
      (c) => !c.effectiveness_check_date || c.effectiveness_check_date <= limit,
    );
  }, [effChecks]);

  const visiblePlans = useMemo(
    () => (scope === 'my' ? plans.filter((c) => inMyScope(c.responsible_auditor)) : plans),
    [plans, scope, myId], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const visibleActions = useMemo(
    () =>
      scope === 'my'
        ? doneActions.filter((a) => inMyScope(a.capa?.responsible_auditor))
        : doneActions,
    [doneActions, scope, myId], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const visibleExtensions = useMemo(
    () =>
      scope === 'my'
        ? extensions.filter((r) => inMyScope(r.action?.capa?.responsible_auditor))
        : extensions,
    [extensions, scope, myId], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const visibleEff = useMemo(
    () => (scope === 'my' ? effWindow.filter((c) => inMyScope(c.responsible_auditor)) : effWindow),
    [effWindow, scope, myId], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Row treatment: items where I am the responsible auditor read slightly
  // heavier, with a 2px ink left border on the first cell.
  const rowClass = (mine) => `tc-row-link${mine ? ' [&>td]:font-medium' : ''}`;
  const firstCellClass = (mine) =>
    `whitespace-nowrap font-normal${mine ? ' border-l-2 border-l-ink' : ''}`;

  const plantLabel = (plantId) => plantShort(plantName(plantId)) || '—';

  function emptyLine(base, hiddenCount) {
    if (scope === 'my' && hiddenCount > 0) {
      return `${base} ${hiddenCount} ${hiddenCount === 1 ? 'item is' : 'items are'} assigned to the other auditor — switch to All items.`;
    }
    return base;
  }

  if (loading) {
    return (
      <div>
        <PageTitle kicker="Everything waiting on an auditor" title="Review Queue" />
        <p className="tc-label">Loading…</p>
      </div>
    );
  }

  return (
    <div>
      <PageTitle kicker="Everything waiting on an auditor" title="Review Queue">
        <div className="flex border-hairline border-ink">
          {[
            ['my', 'My items'],
            ['all', 'All items'],
          ].map(([value, label]) => (
            <button
              key={value}
              onClick={() => setScope(value)}
              className={`font-medium uppercase px-4 py-2 text-[11px] tracking-[0.1em] cursor-pointer ${
                scope === value ? 'bg-ink text-chalk' : 'bg-transparent text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </PageTitle>
      <ErrorNote>{error}</ErrorNote>

      {/* 1 — Plans awaiting approval */}
      <section className="mb-12">
        <SectionHead title="Plans awaiting approval" count={visiblePlans.length} />
        {visiblePlans.length === 0 ? (
          <EmptyState>
            {emptyLine(
              'No submitted plans are waiting for approval.',
              plans.length - visiblePlans.length,
            )}
          </EmptyState>
        ) : (
          <div className="tc-card-elevated p-0 overflow-x-auto">
            <table className="tc-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Title</th>
                  <th>Plant</th>
                  <th>Priority</th>
                  <th>Submitted</th>
                  <th>Age</th>
                </tr>
              </thead>
              <tbody>
                {visiblePlans.map((c) => {
                  const mine = isMine(c.responsible_auditor);
                  return (
                    <tr
                      key={c.id}
                      className={rowClass(mine)}
                      onClick={() => navigate(`/capas/${c.id}`)}
                    >
                      <td className={firstCellClass(mine)}>{c.capa_code}</td>
                      <td>{c.title}</td>
                      <td className="whitespace-nowrap">{plantLabel(c.plant_id)}</td>
                      <td>
                        <PriorityBadge priority={c.priority} />
                      </td>
                      <td className="whitespace-nowrap">{fmtDate(c.updated_at)}</td>
                      <td className="whitespace-nowrap">{ageDays(c.updated_at)}d</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 2 — Actions marked done, awaiting verification */}
      <section className="mb-12">
        <SectionHead title="Actions awaiting verification" count={visibleActions.length} />
        {visibleActions.length === 0 ? (
          <EmptyState>
            {emptyLine(
              'No actions are waiting for verification.',
              doneActions.length - visibleActions.length,
            )}
          </EmptyState>
        ) : (
          <div className="tc-card-elevated p-0 overflow-x-auto">
            <table className="tc-table">
              <thead>
                <tr>
                  <th>CAPA</th>
                  <th>Action</th>
                  <th>Plant</th>
                  <th>Marked done</th>
                  <th>Age</th>
                </tr>
              </thead>
              <tbody>
                {visibleActions.map((a) => {
                  const mine = isMine(a.capa?.responsible_auditor);
                  return (
                    <tr
                      key={a.id}
                      className={rowClass(mine)}
                      onClick={() => navigate(`/capas/${a.capa?.id}`)}
                    >
                      <td className={firstCellClass(mine)}>{a.capa?.capa_code ?? '—'}</td>
                      <td>
                        <span className="text-stone">#{a.action_no}</span> {a.description}
                      </td>
                      <td className="whitespace-nowrap">{plantLabel(a.capa?.plant_id)}</td>
                      <td className="whitespace-nowrap">{fmtDate(a.done_at)}</td>
                      <td className="whitespace-nowrap">{ageDays(a.done_at)}d</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 3 — Open extension requests */}
      <section className="mb-12">
        <SectionHead title="Open extension requests" count={visibleExtensions.length} />
        {visibleExtensions.length === 0 ? (
          <EmptyState>
            {emptyLine(
              'No open extension requests.',
              extensions.length - visibleExtensions.length,
            )}
          </EmptyState>
        ) : (
          <div className="tc-card-elevated p-0 overflow-x-auto">
            <table className="tc-table">
              <thead>
                <tr>
                  <th>CAPA</th>
                  <th>Action</th>
                  <th>Plant</th>
                  <th>Current due</th>
                  <th>Proposed</th>
                  <th>Requested</th>
                  <th>Age</th>
                </tr>
              </thead>
              <tbody>
                {visibleExtensions.map((r) => {
                  const capa = r.action?.capa;
                  const mine = isMine(capa?.responsible_auditor);
                  return (
                    <tr
                      key={r.id}
                      className={rowClass(mine)}
                      onClick={() => navigate(`/capas/${capa?.id}`)}
                    >
                      <td className={firstCellClass(mine)}>{capa?.capa_code ?? '—'}</td>
                      <td className="whitespace-nowrap">
                        <span className="text-stone">#{r.action?.action_no}</span>
                      </td>
                      <td className="whitespace-nowrap">{plantLabel(capa?.plant_id)}</td>
                      <td className="whitespace-nowrap">{fmtDate(r.old_due_date)}</td>
                      <td className="whitespace-nowrap">{fmtDate(r.proposed_due_date)}</td>
                      <td className="whitespace-nowrap">{fmtDate(r.created_at)}</td>
                      <td className="whitespace-nowrap">{ageDays(r.created_at)}d</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 4 — Effectiveness checks due next 30 days + overdue */}
      <section className="mb-12">
        <SectionHead title="Effectiveness checks due" count={visibleEff.length} />
        {visibleEff.length === 0 ? (
          <EmptyState>
            {emptyLine(
              'No effectiveness checks are due in the next 30 days.',
              effWindow.length - visibleEff.length,
            )}
          </EmptyState>
        ) : (
          <div className="tc-card-elevated p-0 overflow-x-auto">
            <table className="tc-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Title</th>
                  <th>Plant</th>
                  <th>Check due</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {visibleEff.map((c) => {
                  const mine = isMine(c.responsible_auditor);
                  const overdue = isOverdue(c.effectiveness_check_date);
                  const until = daysUntil(c.effectiveness_check_date);
                  return (
                    <tr
                      key={c.id}
                      className={rowClass(mine)}
                      onClick={() => navigate(`/capas/${c.id}`)}
                    >
                      <td className={firstCellClass(mine)}>{c.capa_code}</td>
                      <td>{c.title}</td>
                      <td className="whitespace-nowrap">{plantLabel(c.plant_id)}</td>
                      <td className="whitespace-nowrap">
                        {c.effectiveness_check_date
                          ? fmtDate(c.effectiveness_check_date)
                          : 'Not set'}
                      </td>
                      <td className="whitespace-nowrap">
                        {overdue ? (
                          <OverdueFlag days={daysOverdue(c.effectiveness_check_date)} />
                        ) : until !== null ? (
                          <span className="tc-label">
                            {until === 0 ? 'Due today' : `Due in ${until}d`}
                          </span>
                        ) : null}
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
