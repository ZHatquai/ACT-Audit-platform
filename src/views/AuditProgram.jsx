import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth, usePlantName, isAuditorRole } from '../lib/AuthContext';
import { PageTitle, EmptyState, Field, ErrorNote, StatusBadge, Modal } from '../components/ui';
import { fmtDate } from '../lib/format';
import { AUDIT_STATUS_LABELS } from '../lib/config';

const EMPTY_FORM = {
  plant_id: '',
  audit_type: 'internal',
  external_body: '',
  scheduled_start: '',
  scheduled_end: '',
  lead_auditor: '',
  scope: '',
};

// Audit Program — the annual program across all five plants (auditor/admin);
// reps reach the same route and RLS scopes them to their own plant.
export default function AuditProgram() {
  const { profile, plants } = useAuth();
  const plantName = usePlantName();
  const navigate = useNavigate();
  const isAuditor = isAuditorRole(profile?.role);

  const [audits, setAudits] = useState(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState({ plant: '', type: '', year: '', status: '' });

  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [auditorOptions, setAuditorOptions] = useState([]);

  async function load() {
    const { data, error: err } = await supabase
      .from('act_audits')
      .select('*')
      .order('scheduled_start', { ascending: false });
    if (err) setError(err.message);
    else setAudits(data ?? []);
  }

  useEffect(() => {
    load();
  }, []);

  // Lead-auditor choices: auditors and the admin (readable by auditor roles).
  useEffect(() => {
    if (!isAuditor) return;
    supabase
      .from('act_user_roles')
      .select('email, user_id, role')
      .in('role', ['ehs_auditor', 'ehs_admin'])
      .not('user_id', 'is', null)
      .order('email')
      .then(({ data, error: err }) => {
        if (err) setError(err.message);
        else setAuditorOptions(data ?? []);
      });
  }, [isAuditor]);

  const years = useMemo(() => {
    const set = new Set((audits ?? []).map((a) => String(a.scheduled_start ?? '').slice(0, 4)).filter(Boolean));
    return [...set].sort((a, b) => b.localeCompare(a));
  }, [audits]);

  const filtered = useMemo(
    () =>
      (audits ?? []).filter(
        (a) =>
          (!filters.plant || a.plant_id === filters.plant) &&
          (!filters.type || a.audit_type === filters.type) &&
          (!filters.year || String(a.scheduled_start ?? '').slice(0, 4) === filters.year) &&
          (!filters.status || a.status === filters.status),
      ),
    [audits, filters],
  );

  // New audits are planned for active plants only; the filter still lists all.
  const activePlants = useMemo(() => {
    const act = plants.filter((p) => String(p.state ?? '').toLowerCase() === 'active');
    return act.length > 0 ? act : plants;
  }, [plants]);

  function openNew() {
    setForm(EMPTY_FORM);
    setFormError('');
    setShowNew(true);
  }

  async function createAudit(e) {
    e.preventDefault();
    setFormError('');
    if (form.audit_type === 'external' && !form.external_body.trim()) {
      setFormError('An external audit needs the certification body.');
      return;
    }
    if (form.scheduled_end && form.scheduled_end < form.scheduled_start) {
      setFormError('The end date cannot be before the start date.');
      return;
    }
    setSaving(true);
    const { error: err } = await supabase.from('act_audits').insert({
      plant_id: form.plant_id,
      audit_type: form.audit_type,
      external_body: form.audit_type === 'external' ? form.external_body.trim() : null,
      standard: 'ISO 14001',
      scheduled_start: form.scheduled_start,
      scheduled_end: form.scheduled_end || null,
      lead_auditor: form.lead_auditor || null,
      scope: form.scope.trim() || null,
    });
    setSaving(false);
    if (err) {
      setFormError(err.message);
      return;
    }
    setShowNew(false);
    load();
  }

  return (
    <div>
      <PageTitle
        kicker={isAuditor ? 'All plants' : plantName(profile?.plant_id)}
        title={isAuditor ? 'Audit Program' : 'Audits'}
      >
        {isAuditor && (
          <button className="tc-btn-primary" onClick={openNew}>
            New audit
          </button>
        )}
      </PageTitle>

      <ErrorNote>{error}</ErrorNote>

      <div className="flex flex-wrap gap-3 mb-6">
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
          value={filters.type}
          onChange={(e) => setFilters({ ...filters, type: e.target.value })}
          aria-label="Filter by type"
        >
          <option value="">All types</option>
          <option value="internal">Internal</option>
          <option value="external">External</option>
        </select>
        <select
          className="tc-input w-auto"
          value={filters.year}
          onChange={(e) => setFilters({ ...filters, year: e.target.value })}
          aria-label="Filter by year"
        >
          <option value="">All years</option>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <select
          className="tc-input w-auto"
          value={filters.status}
          onChange={(e) => setFilters({ ...filters, status: e.target.value })}
          aria-label="Filter by status"
        >
          <option value="">All statuses</option>
          {Object.entries(AUDIT_STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {audits === null && !error ? (
        <p className="tc-label">Loading…</p>
      ) : filtered.length === 0 ? (
        <EmptyState>
          {(audits ?? []).length === 0
            ? isAuditor
              ? 'No audits planned yet. Create the first one with New audit.'
              : 'No audits are planned for your plant yet.'
            : 'No audits match the current filters.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="tc-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Plant</th>
                <th>Type</th>
                <th>Scheduled</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((a) => (
                <tr key={a.id} className="tc-row-link" onClick={() => navigate(`/audits/${a.id}`)}>
                  <td className="font-normal whitespace-nowrap">{a.audit_code}</td>
                  <td>{plantName(a.plant_id)}</td>
                  <td>
                    {a.audit_type === 'external' ? `External${a.external_body ? ` — ${a.external_body}` : ''}` : 'Internal'}
                  </td>
                  <td className="whitespace-nowrap">
                    {fmtDate(a.scheduled_start)}
                    {a.scheduled_end && a.scheduled_end !== a.scheduled_start
                      ? ` – ${fmtDate(a.scheduled_end)}`
                      : ''}
                  </td>
                  <td>
                    <StatusBadge status={a.status} />
                    {(a.status === 'postponed' || a.status === 'cancelled') && a.status_reason && (
                      <p className="text-xs text-stone mt-1 max-w-xs">{a.status_reason}</p>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showNew && (
        <Modal title="New audit" onClose={() => setShowNew(false)}>
          <form onSubmit={createAudit} className="space-y-4">
            <Field label="Plant" required>
              <select
                className="tc-input"
                value={form.plant_id}
                onChange={(e) => setForm({ ...form, plant_id: e.target.value })}
                required
              >
                <option value="">Select a plant</option>
                {activePlants.map((p) => (
                  <option key={p.plant_id} value={p.plant_id}>
                    {p.plant_name}
                  </option>
                ))}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Type" required>
                <select
                  className="tc-input"
                  value={form.audit_type}
                  onChange={(e) => setForm({ ...form, audit_type: e.target.value })}
                >
                  <option value="internal">Internal</option>
                  <option value="external">External</option>
                </select>
              </Field>
              <Field label="Standard">
                <input className="tc-input" value="ISO 14001" disabled readOnly />
              </Field>
            </div>
            {form.audit_type === 'external' && (
              <Field label="Certification body" required>
                <input
                  className="tc-input"
                  value={form.external_body}
                  onChange={(e) => setForm({ ...form, external_body: e.target.value })}
                  placeholder="e.g. TÜV SÜD"
                  required
                />
              </Field>
            )}
            <div className="grid grid-cols-2 gap-4">
              <Field label="Scheduled start" required>
                <input
                  type="date"
                  className="tc-input"
                  value={form.scheduled_start}
                  onChange={(e) => setForm({ ...form, scheduled_start: e.target.value })}
                  required
                />
              </Field>
              <Field label="Scheduled end">
                <input
                  type="date"
                  className="tc-input"
                  value={form.scheduled_end}
                  onChange={(e) => setForm({ ...form, scheduled_end: e.target.value })}
                />
              </Field>
            </div>
            <Field label="Lead auditor">
              <select
                className="tc-input"
                value={form.lead_auditor}
                onChange={(e) => setForm({ ...form, lead_auditor: e.target.value })}
              >
                <option value="">Not set</option>
                {auditorOptions.map((u) => (
                  <option key={u.user_id} value={u.user_id}>
                    {u.email}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Scope">
              <textarea
                className="tc-input"
                rows={3}
                value={form.scope}
                onChange={(e) => setForm({ ...form, scope: e.target.value })}
                placeholder="Sites, processes, and clauses covered"
              />
            </Field>
            <ErrorNote>{formError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={saving}>
                {saving ? 'Creating…' : 'Create audit'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setShowNew(false)}>
                Back
              </button>
            </div>
            <p className="text-xs text-stone">The audit is created as Planned. Its AUD code is assigned automatically.</p>
          </form>
        </Modal>
      )}
    </div>
  );
}
