import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth, isAuditorRole } from '../lib/AuthContext';
import { PageTitle, EmptyState, ErrorNote } from '../components/ui';
import { fmtDate, fmtDateTime } from '../lib/format';
import {
  CAPA_STATUS_LABELS,
  AUDIT_STATUS_LABELS,
  ACTION_STATUS_LABELS,
  CLASSIFICATION_LABELS,
  PRIORITY_LABELS,
} from '../lib/config';

const LIMIT = 500;

const ENTITY_LABELS = {
  audit: 'Audit',
  finding: 'Finding',
  capa: 'CAPA',
  action: 'Action',
  extension_request: 'Extension request',
};

const EVENT_LABELS = {
  status_change: 'Status change',
  audit_issued: 'Audit issued',
  capa_created: 'CAPA created',
  plan_submitted: 'Plan submitted',
  plan_approved: 'Plan approved',
  plan_returned: 'Plan returned',
  action_done: 'Action done',
  action_verified: 'Action verified',
  action_rejected: 'Action rejected',
  effectiveness_scheduled: 'Effectiveness scheduled',
  effectiveness_passed: 'Effectiveness passed',
  capa_reopened: 'CAPA reopened',
  extension_requested: 'Extension requested',
  extension_approved: 'Extension approved',
  extension_rejected: 'Extension rejected',
  override_edit: 'Override edit',
};

// Known enum values render as their app labels inside details payloads.
const VALUE_LABELS = {
  ...CAPA_STATUS_LABELS,
  ...AUDIT_STATUS_LABELS,
  ...ACTION_STATUS_LABELS,
  ...CLASSIFICATION_LABELS,
  ...PRIORITY_LABELS,
};

function humanize(s) {
  const words = String(s).replaceAll('_', ' ');
  const cased = words.charAt(0).toUpperCase() + words.slice(1);
  return cased.replaceAll(/\bcapa\b/gi, 'CAPA');
}

function entityLabel(t) {
  return ENTITY_LABELS[t] ?? humanize(t);
}

function eventLabel(e) {
  return EVENT_LABELS[e] ?? humanize(e);
}

function fmtVal(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}-\d{2}/.test(v)) return fmtDate(v);
    return VALUE_LABELS[v] ?? v;
  }
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// Compact details cell. override_edit payloads are {field: {old, new}} diffs
// from the audit trigger; workflow events carry flat key facts
// (capa_code, from/to, comment, dates).
function Details({ event, details }) {
  if (!details || typeof details !== 'object' || Object.keys(details).length === 0) {
    return <span className="text-stone">—</span>;
  }
  if (event === 'override_edit') {
    return (
      <div className="space-y-0.5">
        {Object.entries(details).map(([field, d]) => (
          <p key={field} className="text-xs">
            <span className="text-stone">{humanize(field)}:</span> {fmtVal(d?.old)} → {fmtVal(d?.new)}
          </p>
        ))}
      </div>
    );
  }
  const entries = Object.entries(details).filter(([, v]) => v === null || typeof v !== 'object');
  if (entries.length === 0) return <span className="text-stone">—</span>;
  return (
    <div className="space-y-0.5">
      {entries.map(([key, value]) => (
        <p key={key} className="text-xs">
          <span className="text-stone">{humanize(key)}:</span> {fmtVal(value)}
        </p>
      ))}
    </div>
  );
}

const EMPTY_FILTERS = { entity: '', event: '', actor: '', from: '', to: '' };

// Change Log — the defense-in-an-audit screen (admin; auditors read too).
// Every status transition, override edit with field diffs, and extension
// decision, newest first. The table is immutable by design.
export default function ChangeLog() {
  const { profile } = useAuth();
  const canRead = isAuditorRole(profile?.role);

  const [rows, setRows] = useState(null);
  const [actors, setActors] = useState({});
  const [error, setError] = useState('');
  const [filters, setFilters] = useState(EMPTY_FILTERS);

  useEffect(() => {
    if (!canRead) return;
    let cancelled = false;
    (async () => {
      const { data, error: err } = await supabase
        .from('act_change_log')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(LIMIT);
      if (cancelled) return;
      if (err) {
        setError(err.message);
        return;
      }
      setRows(data ?? []);
      // Resolve actor emails through the controlled lookup (a handful of
      // users at most; no widened read on act_user_roles).
      const ids = [...new Set((data ?? []).map((r) => r.actor).filter(Boolean))];
      const entries = await Promise.all(
        ids.map(async (id) => {
          const { data: email } = await supabase.rpc('act_user_email', { p_user_id: id });
          return [id, email ?? null];
        }),
      );
      if (!cancelled) setActors(Object.fromEntries(entries));
    })();
    return () => {
      cancelled = true;
    };
  }, [canRead]);

  const actorLabel = (id) => {
    if (!id) return 'System';
    return actors[id] ?? 'Former user';
  };

  const entityOptions = useMemo(
    () => [...new Set((rows ?? []).map((r) => r.entity_type))].sort(),
    [rows],
  );
  const eventOptions = useMemo(
    () => [...new Set((rows ?? []).map((r) => r.event))].sort(),
    [rows],
  );
  const actorOptions = useMemo(() => {
    const ids = [...new Set((rows ?? []).map((r) => r.actor).filter(Boolean))];
    ids.sort((a, b) => actorLabel(a).localeCompare(actorLabel(b)));
    const hasSystem = (rows ?? []).some((r) => !r.actor);
    return { ids, hasSystem };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, actors]);

  const filtered = useMemo(
    () =>
      (rows ?? []).filter(
        (r) =>
          (!filters.entity || r.entity_type === filters.entity) &&
          (!filters.event || r.event === filters.event) &&
          (!filters.actor ||
            (filters.actor === '__system' ? !r.actor : r.actor === filters.actor)) &&
          (!filters.from || String(r.created_at).slice(0, 10) >= filters.from) &&
          (!filters.to || String(r.created_at).slice(0, 10) <= filters.to),
      ),
    [rows, filters],
  );

  const filtersActive = Object.values(filters).some(Boolean);

  if (!canRead) {
    return (
      <div>
        <PageTitle kicker="Audit trail" title="Change Log" />
        <EmptyState>The change log is available to auditors and the EHS Admin.</EmptyState>
      </div>
    );
  }

  return (
    <div>
      <PageTitle kicker="Audit trail" title="Change Log" />

      <ErrorNote>{error}</ErrorNote>

      <div className="flex flex-wrap items-center gap-3 mb-6">
        <select
          className="tc-input w-auto"
          value={filters.entity}
          onChange={(e) => setFilters({ ...filters, entity: e.target.value })}
          aria-label="Filter by entity"
        >
          <option value="">All entities</option>
          {entityOptions.map((t) => (
            <option key={t} value={t}>
              {entityLabel(t)}
            </option>
          ))}
        </select>
        <select
          className="tc-input w-auto"
          value={filters.event}
          onChange={(e) => setFilters({ ...filters, event: e.target.value })}
          aria-label="Filter by event"
        >
          <option value="">All events</option>
          {eventOptions.map((ev) => (
            <option key={ev} value={ev}>
              {eventLabel(ev)}
            </option>
          ))}
        </select>
        <select
          className="tc-input w-auto"
          value={filters.actor}
          onChange={(e) => setFilters({ ...filters, actor: e.target.value })}
          aria-label="Filter by actor"
        >
          <option value="">All actors</option>
          {actorOptions.ids.map((id) => (
            <option key={id} value={id}>
              {actorLabel(id)}
            </option>
          ))}
          {actorOptions.hasSystem && <option value="__system">System</option>}
        </select>
        <input
          type="date"
          className="tc-input w-auto"
          value={filters.from}
          onChange={(e) => setFilters({ ...filters, from: e.target.value })}
          aria-label="From date"
        />
        <input
          type="date"
          className="tc-input w-auto"
          value={filters.to}
          onChange={(e) => setFilters({ ...filters, to: e.target.value })}
          aria-label="To date"
        />
        {filtersActive && (
          <button className="tc-btn-small" onClick={() => setFilters(EMPTY_FILTERS)}>
            Reset
          </button>
        )}
      </div>

      {rows === null && !error ? (
        <p className="tc-label">Loading…</p>
      ) : filtered.length === 0 ? (
        <EmptyState>
          {(rows ?? []).length === 0
            ? 'Nothing logged yet. Every status change, override edit, and extension decision lands here.'
            : 'No entries match the current filters.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="tc-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Entity</th>
                <th>Event</th>
                <th>Actor</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap">{fmtDateTime(r.created_at)}</td>
                  <td className="whitespace-nowrap">{entityLabel(r.entity_type)}</td>
                  <td className="whitespace-nowrap font-normal">{eventLabel(r.event)}</td>
                  <td className="whitespace-nowrap">{actorLabel(r.actor)}</td>
                  <td className="max-w-md">
                    <Details event={r.event} details={r.details} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(rows ?? []).length === LIMIT && (
        <p className="text-xs text-stone mt-3">Showing the most recent {LIMIT} entries.</p>
      )}
    </div>
  );
}
