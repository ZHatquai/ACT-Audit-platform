import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth, usePlantName, isAuditorRole } from '../lib/AuthContext';
import {
  PageTitle,
  EmptyState,
  Field,
  ErrorNote,
  SuccessNote,
  StatusBadge,
  ClassificationBadge,
  Modal,
} from '../components/ui';
import FileList from '../components/FileList';
import { fmtDate, todayISO, addDaysISO } from '../lib/format';
import { notify } from '../lib/notify';

const EMPTY_FINDING = {
  classification: '',
  requires_capa: false,
  clause: '',
  area_id: '',
  title: '',
  description: '',
};

function Item({ label, value }) {
  return (
    <div>
      <p className="tc-label mb-0.5">{label}</p>
      <p className="text-sm">{value ?? '—'}</p>
    </div>
  );
}

// Audit Detail — one audit's life: details, status, findings, files, issue.
// Auditors/admin act; reps read (findings only once issued — RLS enforces it).
export default function AuditDetail() {
  const { id } = useParams();
  const { profile, plants } = useAuth();
  const plantName = usePlantName();
  const isAuditor = isAuditorRole(profile?.role);
  const isAdmin = profile?.role === 'ehs_admin';

  const [audit, setAudit] = useState(undefined);
  const [auditFiles, setAuditFiles] = useState([]);
  const [findings, setFindings] = useState([]);
  const [findingFiles, setFindingFiles] = useState([]);
  const [capas, setCapas] = useState([]);
  const [areas, setAreas] = useState([]);
  const [leadEmail, setLeadEmail] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [showEdit, setShowEdit] = useState(false);
  const [editForm, setEditForm] = useState(null);
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [auditorOptions, setAuditorOptions] = useState([]);

  const [reasonModal, setReasonModal] = useState(null); // { status: 'postponed' | 'cancelled' }
  const [reasonText, setReasonText] = useState('');
  const [reasonError, setReasonError] = useState('');

  const [findingModal, setFindingModal] = useState(null); // { mode, finding }
  const [findingForm, setFindingForm] = useState(EMPTY_FINDING);
  const [findingError, setFindingError] = useState('');
  const [savingFinding, setSavingFinding] = useState(false);

  const [showIssue, setShowIssue] = useState(false);
  const [issueDate, setIssueDate] = useState('');
  const [issueError, setIssueError] = useState('');
  const [issuing, setIssuing] = useState(false);

  const load = useCallback(async () => {
    setError('');
    const { data: a, error: aErr } = await supabase
      .from('act_audits')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (aErr) {
      setError(aErr.message);
      setAudit(null);
      return;
    }
    setAudit(a ?? null);
    if (!a) return;

    const [filesRes, findingsRes, areasRes] = await Promise.all([
      supabase.from('act_audit_files').select('*').eq('audit_id', id).order('created_at'),
      supabase.from('act_findings').select('*').eq('audit_id', id).order('finding_no'),
      supabase.from('act_areas').select('*').order('name'),
    ]);
    const listErr = filesRes.error ?? findingsRes.error ?? areasRes.error;
    if (listErr) setError(listErr.message);
    setAuditFiles(filesRes.data ?? []);
    const rows = findingsRes.data ?? [];
    setFindings(rows);
    setAreas(areasRes.data ?? []);

    const findingIds = rows.map((f) => f.id);
    if (findingIds.length > 0) {
      const [ffRes, capaRes] = await Promise.all([
        supabase.from('act_finding_files').select('*').in('finding_id', findingIds).order('created_at'),
        a.status === 'issued'
          ? supabase.from('act_capas').select('id, capa_code, finding_id, status').in('finding_id', findingIds)
          : Promise.resolve({ data: [], error: null }),
      ]);
      if (ffRes.error) setError(ffRes.error.message);
      if (capaRes.error) setError(capaRes.error.message);
      setFindingFiles(ffRes.data ?? []);
      setCapas(capaRes.data ?? []);
    } else {
      setFindingFiles([]);
      setCapas([]);
    }

    if (a.lead_auditor) {
      const { data: email } = await supabase.rpc('act_user_email', { p_user_id: a.lead_auditor });
      setLeadEmail(email ?? '');
    } else {
      setLeadEmail('');
    }
  }, [id]);

  useEffect(() => {
    setAudit(undefined);
    setNotice('');
    load();
  }, [load]);

  // Lead-auditor choices for the edit form (auditor-readable rows only).
  useEffect(() => {
    if (!isAuditor) return;
    supabase
      .from('act_user_roles')
      .select('email, user_id, role')
      .in('role', ['ehs_auditor', 'ehs_admin'])
      .not('user_id', 'is', null)
      .order('email')
      .then(({ data }) => setAuditorOptions(data ?? []));
  }, [isAuditor]);

  const capaByFinding = useMemo(() => {
    const map = new Map();
    for (const c of capas) map.set(c.finding_id, c);
    return map;
  }, [capas]);

  const areaName = useCallback(
    (areaId) => areas.find((a) => a.id === areaId)?.name ?? '—',
    [areas],
  );

  const canEditFindings = isAuditor && audit?.status === 'conducted';
  const spawning = useMemo(() => findings.filter((f) => f.requires_capa), [findings]);

  // ----- status moves (workflow function only — never a direct edit) -----
  async function moveStatus(newStatus, reason) {
    setBusy(true);
    setError('');
    setNotice('');
    const { error: err } = await supabase.rpc('act_set_audit_status', {
      p_audit_id: id,
      p_new_status: newStatus,
      p_reason: reason ?? null,
    });
    setBusy(false);
    if (err) {
      setError(err.message);
      return false;
    }
    await load();
    return true;
  }

  function openReason(status) {
    setReasonText('');
    setReasonError('');
    setReasonModal({ status });
  }

  async function submitReason(e) {
    e.preventDefault();
    if (!reasonText.trim()) {
      setReasonError('A reason is required.');
      return;
    }
    await moveStatus(reasonModal.status, reasonText.trim());
    setReasonModal(null);
  }

  // ----- edit details (direct update — non-status fields; edits are logged) -----
  function openEdit() {
    setEditForm({
      plant_id: audit.plant_id,
      audit_type: audit.audit_type,
      external_body: audit.external_body ?? '',
      scheduled_start: audit.scheduled_start ?? '',
      scheduled_end: audit.scheduled_end ?? '',
      lead_auditor: audit.lead_auditor ?? '',
      scope: audit.scope ?? '',
    });
    setEditError('');
    setShowEdit(true);
  }

  async function saveEdit(e) {
    e.preventDefault();
    setEditError('');
    if (editForm.audit_type === 'external' && !editForm.external_body.trim()) {
      setEditError('An external audit needs the certification body.');
      return;
    }
    if (editForm.scheduled_end && editForm.scheduled_end < editForm.scheduled_start) {
      setEditError('The end date cannot be before the start date.');
      return;
    }
    setSavingEdit(true);
    const { error: err } = await supabase
      .from('act_audits')
      .update({
        plant_id: editForm.plant_id,
        audit_type: editForm.audit_type,
        external_body: editForm.audit_type === 'external' ? editForm.external_body.trim() : null,
        scheduled_start: editForm.scheduled_start,
        scheduled_end: editForm.scheduled_end || null,
        lead_auditor: editForm.lead_auditor || null,
        scope: editForm.scope.trim() || null,
      })
      .eq('id', id);
    setSavingEdit(false);
    if (err) {
      setEditError(err.message);
      return;
    }
    setShowEdit(false);
    load();
  }

  // ----- findings -----
  function openFinding(finding) {
    setFindingError('');
    if (finding) {
      setFindingModal({ mode: canEditFindings ? 'edit' : 'view', finding });
      setFindingForm({
        classification: finding.classification,
        requires_capa: finding.requires_capa,
        clause: finding.clause ?? '',
        area_id: finding.area_id ?? '',
        title: finding.title,
        description: finding.description ?? '',
      });
    } else {
      setFindingModal({ mode: 'new', finding: null });
      setFindingForm(EMPTY_FINDING);
    }
  }

  async function saveFinding(e) {
    e.preventDefault();
    setFindingError('');
    if (!findingForm.classification) {
      setFindingError('Pick a classification.');
      return;
    }
    if (!findingForm.title.trim()) {
      setFindingError('A title is required.');
      return;
    }
    setSavingFinding(true);
    const row = {
      classification: findingForm.classification,
      requires_capa:
        findingForm.classification === 'observation'
          ? findingForm.requires_capa
          : findingForm.classification !== 'recommendation',
      clause: findingForm.clause.trim() || null,
      area_id: findingForm.area_id || null,
      title: findingForm.title.trim(),
      description: findingForm.description.trim() || null,
    };
    const res = findingModal.finding
      ? await supabase.from('act_findings').update(row).eq('id', findingModal.finding.id)
      : await supabase.from('act_findings').insert({ ...row, audit_id: id });
    setSavingFinding(false);
    if (res.error) {
      setFindingError(res.error.message);
      return;
    }
    setFindingModal(null);
    load();
  }

  // ----- issue -----
  function openIssue() {
    setIssueDate(addDaysISO(todayISO(), 14));
    setIssueError('');
    setShowIssue(true);
  }

  async function issueAudit(e) {
    e.preventDefault();
    setIssuing(true);
    setIssueError('');
    const { data, error: err } = await supabase.rpc('act_issue_audit', {
      p_audit_id: id,
      p_plan_due_date: issueDate,
    });
    setIssuing(false);
    if (err) {
      setIssueError(err.message);
      return;
    }
    notify('audit_issued', id);
    setShowIssue(false);
    const n = data?.capas?.length ?? 0;
    setNotice(
      n === 0
        ? 'Audit issued. No CAPAs were created.'
        : `Audit issued. ${n} CAPA${n === 1 ? '' : 's'} created, plans due ${fmtDate(data?.plan_due_date)}.`,
    );
    load();
  }

  // ----- render -----
  if (audit === undefined) {
    return <p className="tc-label">Loading…</p>;
  }
  if (audit === null) {
    return (
      <div>
        <ErrorNote>{error}</ErrorNote>
        <EmptyState>Audit not found.</EmptyState>
      </div>
    );
  }

  const findingsVisibleToRep = audit.status === 'issued';
  const currentArea = areas.find((a) => a.id === findingForm.area_id);
  const areaOptions = areas.filter((a) => a.active || a.id === currentArea?.id);
  const modalFinding = findingModal?.finding;
  const modalFindingFiles = modalFinding
    ? findingFiles.filter((f) => f.finding_id === modalFinding.id)
    : [];

  return (
    <div>
      <Link to="/audits" className="tc-label inline-block mb-4">
        ← Audit Program
      </Link>
      <PageTitle kicker={plantName(audit.plant_id)} title={audit.audit_code ?? 'Audit'}>
        <StatusBadge status={audit.status} />
        {isAuditor && (
          <>
            <button className="tc-btn-small" onClick={openEdit} disabled={busy}>
              Edit details
            </button>
            {audit.status === 'planned' && (
              <>
                <button className="tc-btn-small" onClick={() => moveStatus('in_progress')} disabled={busy}>
                  Start audit
                </button>
                <button className="tc-btn-small" onClick={() => openReason('postponed')} disabled={busy}>
                  Postpone
                </button>
                <button className="tc-btn-small" onClick={() => openReason('cancelled')} disabled={busy}>
                  Cancel
                </button>
              </>
            )}
            {audit.status === 'in_progress' && (
              <>
                <button className="tc-btn-small" onClick={() => moveStatus('conducted')} disabled={busy}>
                  Mark conducted
                </button>
                <button className="tc-btn-small" onClick={() => moveStatus('planned')} disabled={busy}>
                  Back to planned
                </button>
              </>
            )}
            {audit.status === 'postponed' && (
              <button className="tc-btn-small" onClick={() => moveStatus('planned')} disabled={busy}>
                Reschedule
              </button>
            )}
            {audit.status === 'conducted' && (
              <button className="tc-btn-primary" onClick={openIssue} disabled={busy}>
                Issue audit
              </button>
            )}
          </>
        )}
      </PageTitle>

      <ErrorNote>{error}</ErrorNote>
      <SuccessNote>{notice}</SuccessNote>

      <div className="tc-card mb-10">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-4">
          <Item label="Plant" value={plantName(audit.plant_id)} />
          <Item
            label="Type"
            value={
              audit.audit_type === 'external'
                ? `External${audit.external_body ? ` — ${audit.external_body}` : ''}`
                : 'Internal'
            }
          />
          <Item label="Standard" value={audit.standard} />
          <Item
            label="Scheduled"
            value={
              audit.scheduled_end && audit.scheduled_end !== audit.scheduled_start
                ? `${fmtDate(audit.scheduled_start)} – ${fmtDate(audit.scheduled_end)}`
                : fmtDate(audit.scheduled_start)
            }
          />
          <Item label="Lead auditor" value={leadEmail || '—'} />
          {audit.issued_at && <Item label="Issued" value={fmtDate(audit.issued_at)} />}
        </div>
        {audit.scope && (
          <div className="mt-4">
            <p className="tc-label mb-0.5">Scope</p>
            <p className="text-sm whitespace-pre-wrap">{audit.scope}</p>
          </div>
        )}
        {(audit.status === 'postponed' || audit.status === 'cancelled') && audit.status_reason && (
          <div className="mt-4">
            <p className="tc-label mb-0.5">
              {audit.status === 'postponed' ? 'Postponed — reason' : 'Cancelled — reason'}
            </p>
            <p className={`text-sm ${audit.status === 'cancelled' ? 'text-error' : ''}`}>
              {audit.status_reason}
            </p>
          </div>
        )}
      </div>

      <div className="mb-10">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <h2 className="tc-h3">Findings{findings.length > 0 ? ` (${findings.length})` : ''}</h2>
          {canEditFindings && (
            <button className="tc-btn-small" onClick={() => openFinding(null)}>
              Add finding
            </button>
          )}
        </div>
        {!isAuditor && !findingsVisibleToRep ? (
          <EmptyState>Findings become visible once the audit is issued.</EmptyState>
        ) : findings.length === 0 ? (
          <EmptyState>
            {canEditFindings
              ? 'No findings recorded yet. Add the first one, or issue the audit with zero findings.'
              : 'No findings recorded.'}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="tc-table">
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Classification</th>
                  <th>CAPA</th>
                  <th>Clause</th>
                  <th>Area</th>
                  <th>Title</th>
                </tr>
              </thead>
              <tbody>
                {findings.map((f) => {
                  const capa = capaByFinding.get(f.id);
                  return (
                    <tr key={f.id} className="tc-row-link" onClick={() => openFinding(f)}>
                      <td className="whitespace-nowrap">#{f.finding_no}</td>
                      <td>
                        <ClassificationBadge classification={f.classification} />
                      </td>
                      <td className="whitespace-nowrap">
                        {audit.status === 'issued' && f.requires_capa ? (
                          capa ? (
                            <Link to={`/capas/${capa.id}`} onClick={(e) => e.stopPropagation()}>
                              {capa.capa_code}
                            </Link>
                          ) : (
                            'Yes'
                          )
                        ) : f.requires_capa ? (
                          'Yes'
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="whitespace-nowrap">{f.clause ?? '—'}</td>
                      <td>{areaName(f.area_id)}</td>
                      <td>{f.title}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="mb-10">
        <h2 className="tc-h3 mb-3">Attachments</h2>
        <div className="tc-card">
          <FileList
            kind="audits"
            parentId={id}
            table="act_audit_files"
            fkColumn="audit_id"
            files={auditFiles}
            onChange={load}
            canUpload={isAuditor}
            canDelete={isAdmin}
          />
        </div>
      </div>

      {showEdit && editForm && (
        <Modal title="Edit audit details" onClose={() => setShowEdit(false)}>
          <form onSubmit={saveEdit} className="space-y-4">
            <Field label="Plant" required>
              <select
                className="tc-input"
                value={editForm.plant_id}
                onChange={(e) => setEditForm({ ...editForm, plant_id: e.target.value })}
                required
              >
                {plants.map((p) => (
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
                  value={editForm.audit_type}
                  onChange={(e) => setEditForm({ ...editForm, audit_type: e.target.value })}
                >
                  <option value="internal">Internal</option>
                  <option value="external">External</option>
                </select>
              </Field>
              <Field label="Standard">
                <input className="tc-input" value={audit.standard} disabled readOnly />
              </Field>
            </div>
            {editForm.audit_type === 'external' && (
              <Field label="Certification body" required>
                <input
                  className="tc-input"
                  value={editForm.external_body}
                  onChange={(e) => setEditForm({ ...editForm, external_body: e.target.value })}
                  required
                />
              </Field>
            )}
            <div className="grid grid-cols-2 gap-4">
              <Field label="Scheduled start" required>
                <input
                  type="date"
                  className="tc-input"
                  value={editForm.scheduled_start}
                  onChange={(e) => setEditForm({ ...editForm, scheduled_start: e.target.value })}
                  required
                />
              </Field>
              <Field label="Scheduled end">
                <input
                  type="date"
                  className="tc-input"
                  value={editForm.scheduled_end}
                  onChange={(e) => setEditForm({ ...editForm, scheduled_end: e.target.value })}
                />
              </Field>
            </div>
            <Field label="Lead auditor">
              <select
                className="tc-input"
                value={editForm.lead_auditor}
                onChange={(e) => setEditForm({ ...editForm, lead_auditor: e.target.value })}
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
                value={editForm.scope}
                onChange={(e) => setEditForm({ ...editForm, scope: e.target.value })}
              />
            </Field>
            <ErrorNote>{editError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={savingEdit}>
                {savingEdit ? 'Saving…' : 'Save changes'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setShowEdit(false)}>
                Back
              </button>
            </div>
            <p className="text-xs text-stone">
              Status changes only through the workflow buttons. Edits to an issued audit are logged.
            </p>
          </form>
        </Modal>
      )}

      {reasonModal && (
        <Modal
          title={reasonModal.status === 'postponed' ? 'Postpone audit' : 'Cancel audit'}
          onClose={() => setReasonModal(null)}
        >
          <form onSubmit={submitReason} className="space-y-4">
            <p className="text-sm">
              {reasonModal.status === 'postponed'
                ? 'The audit returns to Planned when it is rescheduled.'
                : 'Cancelling is terminal. The audit stays visible in the program.'}
            </p>
            <Field label="Reason" required>
              <textarea
                className="tc-input"
                rows={3}
                value={reasonText}
                onChange={(e) => setReasonText(e.target.value)}
                required
                autoFocus
              />
            </Field>
            <ErrorNote>{reasonError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={busy}>
                {reasonModal.status === 'postponed' ? 'Postpone' : 'Cancel audit'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setReasonModal(null)}>
                Back
              </button>
            </div>
          </form>
        </Modal>
      )}

      {findingModal && findingModal.mode === 'view' && modalFinding && (
        <Modal title={`Finding #${modalFinding.finding_no}`} onClose={() => setFindingModal(null)}>
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <ClassificationBadge classification={modalFinding.classification} />
              {modalFinding.requires_capa ? (
                <span className="tc-label">Requires CAPA</span>
              ) : (
                <span className="tc-label">No action required</span>
              )}
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Item label="Clause" value={modalFinding.clause ?? '—'} />
              <Item label="Area" value={areaName(modalFinding.area_id)} />
            </div>
            <Item label="Title" value={modalFinding.title} />
            {modalFinding.description && (
              <div>
                <p className="tc-label mb-0.5">Description</p>
                <p className="text-sm whitespace-pre-wrap">{modalFinding.description}</p>
              </div>
            )}
            {audit.status === 'issued' && modalFinding.requires_capa && (
              <div>
                <p className="tc-label mb-0.5">CAPA</p>
                {capaByFinding.get(modalFinding.id) ? (
                  <Link to={`/capas/${capaByFinding.get(modalFinding.id).id}`} className="text-sm">
                    {capaByFinding.get(modalFinding.id).capa_code}
                  </Link>
                ) : (
                  <p className="text-sm">—</p>
                )}
              </div>
            )}
            <div>
              <p className="tc-label mb-1">Files</p>
              <FileList
                kind="findings"
                parentId={modalFinding.id}
                table="act_finding_files"
                fkColumn="finding_id"
                files={modalFindingFiles}
                onChange={load}
                canUpload={false}
                canDelete={false}
              />
            </div>
          </div>
        </Modal>
      )}

      {findingModal && findingModal.mode !== 'view' && (
        <Modal
          title={modalFinding ? `Edit finding #${modalFinding.finding_no}` : 'Add finding'}
          onClose={() => setFindingModal(null)}
        >
          <form onSubmit={saveFinding} className="space-y-4">
            <Field label="Classification" required>
              <select
                className="tc-input"
                value={findingForm.classification}
                onChange={(e) => setFindingForm({ ...findingForm, classification: e.target.value })}
                required
              >
                <option value="">Select a classification</option>
                <option value="major_nc">Major NC</option>
                <option value="minor_nc">Minor NC</option>
                <option value="observation">Observation</option>
                <option value="recommendation">Recommendation</option>
              </select>
            </Field>
            {(findingForm.classification === 'major_nc' || findingForm.classification === 'minor_nc') && (
              <p className="text-xs text-stone">Non-conformities always spawn a CAPA at issue.</p>
            )}
            {findingForm.classification === 'observation' && (
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={findingForm.requires_capa}
                  onChange={(e) => setFindingForm({ ...findingForm, requires_capa: e.target.checked })}
                />
                This observation requires a CAPA
              </label>
            )}
            {findingForm.classification === 'recommendation' && (
              <p className="text-xs text-stone">Recorded only — no CAPA, no actions, no dates.</p>
            )}
            <div className="grid grid-cols-2 gap-4">
              <Field label="Clause">
                <input
                  className="tc-input"
                  value={findingForm.clause}
                  onChange={(e) => setFindingForm({ ...findingForm, clause: e.target.value })}
                  placeholder="e.g. 8.1"
                />
              </Field>
              <Field label="Area">
                <select
                  className="tc-input"
                  value={findingForm.area_id}
                  onChange={(e) => setFindingForm({ ...findingForm, area_id: e.target.value })}
                >
                  <option value="">Not set</option>
                  {areaOptions.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {a.active ? '' : ' (inactive)'}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Title" required>
              <input
                className="tc-input"
                value={findingForm.title}
                onChange={(e) => setFindingForm({ ...findingForm, title: e.target.value })}
                required
              />
            </Field>
            <Field label="Description">
              <textarea
                className="tc-input"
                rows={4}
                value={findingForm.description}
                onChange={(e) => setFindingForm({ ...findingForm, description: e.target.value })}
              />
            </Field>
            {modalFinding ? (
              <div>
                <p className="tc-label mb-1">Files</p>
                <FileList
                  kind="findings"
                  parentId={modalFinding.id}
                  table="act_finding_files"
                  fkColumn="finding_id"
                  files={modalFindingFiles}
                  onChange={load}
                  canUpload={canEditFindings}
                  canDelete={isAdmin}
                />
              </div>
            ) : (
              <p className="text-xs text-stone">Save the finding first, then reopen it to attach files.</p>
            )}
            <ErrorNote>{findingError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={savingFinding}>
                {savingFinding ? 'Saving…' : modalFinding ? 'Save changes' : 'Add finding'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setFindingModal(null)}>
                Back
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showIssue && (
        <Modal title={`Issue ${audit.audit_code}`} onClose={() => setShowIssue(false)}>
          <form onSubmit={issueAudit} className="space-y-4">
            {spawning.length > 0 ? (
              <div>
                <p className="text-sm mb-2">
                  Issuing creates one CAPA for each of these {spawning.length} finding
                  {spawning.length === 1 ? '' : 's'}:
                </p>
                <ul className="space-y-1.5">
                  {spawning.map((f) => (
                    <li key={f.id} className="flex items-baseline gap-2 text-sm">
                      <span className="tc-label whitespace-nowrap">#{f.finding_no}</span>
                      <ClassificationBadge classification={f.classification} />
                      <span>{f.title}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-sm">
                No finding requires a CAPA. The audit issues cleanly with zero CAPAs.
              </p>
            )}
            {findings.length - spawning.length > 0 && (
              <p className="text-xs text-stone">
                {findings.length - spawning.length} further finding
                {findings.length - spawning.length === 1 ? ' is' : 's are'} recorded without a CAPA
                (recommendations and observations without the toggle).
              </p>
            )}
            <Field label="Plan due date" required>
              <input
                type="date"
                className="tc-input"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                required
              />
            </Field>
            <p className="text-xs text-stone">
              Issuing locks the findings and sends the plant rep one bundled email.
            </p>
            <ErrorNote>{issueError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={issuing}>
                {issuing
                  ? 'Issuing…'
                  : `Issue and create ${spawning.length} CAPA${spawning.length === 1 ? '' : 's'}`}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setShowIssue(false)}>
                Back
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
