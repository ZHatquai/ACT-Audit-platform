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
  PriorityBadge,
  ClassificationBadge,
  OverdueFlag,
  Modal,
} from '../components/ui';
import FileList from '../components/FileList';
import { SOURCE_LABELS } from '../lib/config';
import { fmtDate, fmtDateTime, todayISO, addDaysISO, isOverdue, daysOverdue } from '../lib/format';
import { notify } from '../lib/notify';

const EMPTY_ACTION = { description: '', responsible_person: '', due_date: '' };

function Item({ label, value }) {
  return (
    <div>
      <p className="tc-label mb-0.5">{label}</p>
      <p className="text-sm">{value ?? '—'}</p>
    </div>
  );
}

// CAPA Detail — the whole CAPA lifecycle on one page. Reps act on their own
// plant's CAPAs (RLS enforces it); auditors/admin review, verify, and close.
// Every status transition goes through an act_ workflow function.
export default function CapaDetail() {
  const { id } = useParams();
  const { profile } = useAuth();
  const plantName = usePlantName();
  const isAuditor = isAuditorRole(profile?.role);
  const isAdmin = profile?.role === 'ehs_admin';
  const isRep = profile?.role === 'plant_ehs_rep';

  const [capa, setCapa] = useState(undefined);
  const [finding, setFinding] = useState(null);
  const [audit, setAudit] = useState(null);
  const [actions, setActions] = useState([]);
  const [actionFiles, setActionFiles] = useState([]);
  const [extRequests, setExtRequests] = useState([]);
  const [comments, setComments] = useState([]);
  const [areas, setAreas] = useState([]);
  const [emails, setEmails] = useState({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // Root cause draft
  const [rootDraft, setRootDraft] = useState('');
  const [savingRoot, setSavingRoot] = useState(false);

  // Per-action progress-note drafts (rep, in_progress)
  const [notesDraft, setNotesDraft] = useState({});
  const [savingNoteId, setSavingNoteId] = useState(null);

  // Modals
  const [actionModal, setActionModal] = useState(null); // { action | null }
  const [actionForm, setActionForm] = useState(EMPTY_ACTION);
  const [actionError, setActionError] = useState('');
  const [savingAction, setSavingAction] = useState(false);

  const [doneModal, setDoneModal] = useState(null); // action
  const [doneNote, setDoneNote] = useState('');
  const [doneError, setDoneError] = useState('');
  const [savingDone, setSavingDone] = useState(false);

  const [extModal, setExtModal] = useState(null); // action
  const [extForm, setExtForm] = useState({ proposed_date: '', justification: '' });
  const [extError, setExtError] = useState('');
  const [savingExt, setSavingExt] = useState(false);

  const [returnModal, setReturnModal] = useState(false);
  const [returnText, setReturnText] = useState('');
  const [returnError, setReturnError] = useState('');
  const [savingReturn, setSavingReturn] = useState(false);

  const [rejectModal, setRejectModal] = useState(null); // action
  const [rejectText, setRejectText] = useState('');
  const [rejectError, setRejectError] = useState('');
  const [savingReject, setSavingReject] = useState(false);

  const [effModal, setEffModal] = useState(false);
  const [effForm, setEffForm] = useState({ result: 'passed', comment: '' });
  const [effError, setEffError] = useState('');
  const [savingEff, setSavingEff] = useState(false);
  const [effDate, setEffDate] = useState('');
  const [savingEffDate, setSavingEffDate] = useState(false);

  const [editModal, setEditModal] = useState(false);
  const [editForm, setEditForm] = useState(null);
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [decideModal, setDecideModal] = useState(null); // extension request (reject path)
  const [decideText, setDecideText] = useState('');
  const [decideError, setDecideError] = useState('');
  const [savingDecide, setSavingDecide] = useState(false);

  const [commentText, setCommentText] = useState('');
  const [commentError, setCommentError] = useState('');
  const [savingComment, setSavingComment] = useState(false);

  const loadAll = useCallback(async () => {
    setError('');
    const { data: c, error: cErr } = await supabase
      .from('act_capas')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (cErr) {
      setError(cErr.message);
      setCapa(null);
      return;
    }
    setCapa(c ?? null);
    if (!c) return;
    setRootDraft(c.root_cause ?? '');
    setEffDate(c.effectiveness_check_date ?? addDaysISO(todayISO(), 90));

    const [actionsRes, commentsRes, areasRes] = await Promise.all([
      supabase.from('act_actions').select('*').eq('capa_id', id).order('action_no'),
      supabase.from('act_comments').select('*').eq('capa_id', id).order('created_at'),
      supabase.from('act_areas').select('*').order('name'),
    ]);
    const listErr = actionsRes.error ?? commentsRes.error ?? areasRes.error;
    if (listErr) setError(listErr.message);
    const acts = actionsRes.data ?? [];
    setActions(acts);
    setComments(commentsRes.data ?? []);
    setAreas(areasRes.data ?? []);
    setNotesDraft(Object.fromEntries(acts.map((a) => [a.id, a.progress_notes ?? ''])));

    let extRows = [];
    if (acts.length > 0) {
      const actionIds = acts.map((a) => a.id);
      const [filesRes, extRes] = await Promise.all([
        supabase.from('act_action_files').select('*').in('action_id', actionIds).order('created_at'),
        supabase
          .from('act_extension_requests')
          .select('*')
          .in('action_id', actionIds)
          .order('created_at', { ascending: false }),
      ]);
      if (filesRes.error) setError(filesRes.error.message);
      if (extRes.error) setError(extRes.error.message);
      setActionFiles(filesRes.data ?? []);
      extRows = extRes.data ?? [];
      setExtRequests(extRows);
    } else {
      setActionFiles([]);
      setExtRequests([]);
    }

    if (c.finding_id) {
      const { data: f } = await supabase
        .from('act_findings')
        .select('*')
        .eq('id', c.finding_id)
        .maybeSingle();
      setFinding(f ?? null);
      if (f) {
        const { data: a } = await supabase
          .from('act_audits')
          .select('id, audit_code, audit_type, external_body, issued_at')
          .eq('id', f.audit_id)
          .maybeSingle();
        setAudit(a ?? null);
      } else {
        setAudit(null);
      }
    } else {
      setFinding(null);
      setAudit(null);
    }

    // Display-name lookups via the controlled RPC.
    const ids = new Set();
    if (c.responsible_auditor) ids.add(c.responsible_auditor);
    for (const cm of commentsRes.data ?? []) if (cm.author) ids.add(cm.author);
    for (const r of extRows) if (r.decided_by) ids.add(r.decided_by);
    for (const a of acts) if (a.verified_by) ids.add(a.verified_by);
    if (ids.size > 0) {
      const entries = await Promise.all(
        [...ids].map(async (uid) => {
          const { data } = await supabase.rpc('act_user_email', { p_user_id: uid });
          return [uid, data ?? ''];
        }),
      );
      setEmails(Object.fromEntries(entries));
    } else {
      setEmails({});
    }
  }, [id]);

  useEffect(() => {
    setCapa(undefined);
    setNotice('');
    loadAll();
  }, [loadAll]);

  const filesByAction = useMemo(() => {
    const map = new Map();
    for (const f of actionFiles) {
      if (!map.has(f.action_id)) map.set(f.action_id, []);
      map.get(f.action_id).push(f);
    }
    return map;
  }, [actionFiles]);

  const actionByRequest = useMemo(() => {
    const map = new Map();
    for (const a of actions) map.set(a.id, a);
    return map;
  }, [actions]);

  const areaName = useCallback(
    (areaId) => areas.find((a) => a.id === areaId)?.name ?? '—',
    [areas],
  );
  const email = (uid) => (uid ? emails[uid] || '—' : '—');

  // ----- workflow helpers -----
  async function runRpc(fn, params) {
    setBusy(true);
    setError('');
    setNotice('');
    const { data, error: err } = await supabase.rpc(fn, params);
    setBusy(false);
    if (err) {
      setError(err.message);
      return { ok: false };
    }
    return { ok: true, data };
  }

  async function submitPlan() {
    const { ok } = await runRpc('act_submit_plan', { p_capa_id: id });
    if (!ok) return;
    notify('plan_submitted', id);
    setNotice('Plan submitted for auditor review.');
    loadAll();
  }

  async function approvePlan() {
    const { ok } = await runRpc('act_approve_plan', { p_capa_id: id });
    if (!ok) return;
    notify('plan_approved', id);
    setNotice('Plan approved. Actions are now in progress and the plan is locked.');
    loadAll();
  }

  async function submitReturn(e) {
    e.preventDefault();
    if (!returnText.trim()) {
      setReturnError('A comment is required to return a plan.');
      return;
    }
    setSavingReturn(true);
    setReturnError('');
    const { error: err } = await supabase.rpc('act_return_plan', {
      p_capa_id: id,
      p_comment: returnText.trim(),
    });
    setSavingReturn(false);
    if (err) {
      setReturnError(err.message);
      return;
    }
    notify('plan_returned', id);
    setReturnModal(false);
    setNotice('Plan returned to the plant rep.');
    loadAll();
  }

  async function submitDone(e) {
    e.preventDefault();
    setSavingDone(true);
    setDoneError('');
    const { error: err } = await supabase.rpc('act_mark_action_done', {
      p_action_id: doneModal.id,
      p_note: doneNote.trim() || null,
    });
    setSavingDone(false);
    if (err) {
      setDoneError(err.message);
      return;
    }
    // Deliberately no email — done actions land in the review queue and digest.
    setDoneModal(null);
    setNotice('Action marked done. It now waits in the auditor review queue.');
    loadAll();
  }

  async function verifyAction(action) {
    const { ok, data } = await runRpc('act_verify_action', { p_action_id: action.id });
    if (!ok) return;
    if (data?.all_verified) {
      setNotice(
        `Action ${action.action_no} verified — all actions are now verified. The CAPA moved to effectiveness check, scheduled for ${fmtDate(data.effectiveness_check_date)}.`,
      );
    } else {
      setNotice(`Action ${action.action_no} verified.`);
    }
    loadAll();
  }

  async function submitReject(e) {
    e.preventDefault();
    if (!rejectText.trim()) {
      setRejectError('A comment is required to reject an action.');
      return;
    }
    setSavingReject(true);
    setRejectError('');
    const { error: err } = await supabase.rpc('act_reject_action', {
      p_action_id: rejectModal.id,
      p_comment: rejectText.trim(),
    });
    setSavingReject(false);
    if (err) {
      setRejectError(err.message);
      return;
    }
    notify('action_rejected', rejectModal.id);
    setRejectModal(null);
    setNotice('Action rejected and returned to in progress.');
    loadAll();
  }

  async function saveEffDate() {
    setSavingEffDate(true);
    setError('');
    setNotice('');
    const { error: err } = await supabase.rpc('act_schedule_effectiveness', {
      p_capa_id: id,
      p_date: effDate,
    });
    setSavingEffDate(false);
    if (err) {
      setError(err.message);
      return;
    }
    setNotice(`Effectiveness check scheduled for ${fmtDate(effDate)}.`);
    loadAll();
  }

  async function submitEffectiveness(e) {
    e.preventDefault();
    const passed = effForm.result === 'passed';
    if (!passed && !effForm.comment.trim()) {
      setEffError('A comment is required when the effectiveness check fails.');
      return;
    }
    setSavingEff(true);
    setEffError('');
    const { error: err } = await supabase.rpc('act_record_effectiveness', {
      p_capa_id: id,
      p_passed: passed,
      p_comment: effForm.comment.trim() || null,
    });
    setSavingEff(false);
    if (err) {
      setEffError(err.message);
      return;
    }
    if (!passed) notify('capa_reopened', id);
    setEffModal(false);
    setNotice(
      passed
        ? 'Effectiveness check passed. The CAPA is closed.'
        : 'Effectiveness check failed. The CAPA reopened for a revised plan; verified actions stay locked as history.',
    );
    loadAll();
  }

  async function submitExtension(e) {
    e.preventDefault();
    if (!extForm.proposed_date || extForm.proposed_date <= extModal.due_date) {
      setExtError(`The proposed date must be after the current due date (${fmtDate(extModal.due_date)}).`);
      return;
    }
    if (!extForm.justification.trim()) {
      setExtError('A justification is required.');
      return;
    }
    setSavingExt(true);
    setExtError('');
    const { data, error: err } = await supabase.rpc('act_request_extension', {
      p_action_id: extModal.id,
      p_proposed_date: extForm.proposed_date,
      p_justification: extForm.justification.trim(),
    });
    setSavingExt(false);
    if (err) {
      setExtError(err.message);
      return;
    }
    if (data) notify('extension_requested', data);
    setExtModal(null);
    setNotice('Extension requested. The responsible auditor decides; the original date stays on record.');
    loadAll();
  }

  async function approveExtension(request) {
    const { ok } = await runRpc('act_decide_extension', {
      p_request_id: request.id,
      p_approve: true,
      p_comment: null,
    });
    if (!ok) return;
    notify('extension_decided', request.id);
    setNotice(`Extension approved. The action's due date moved to ${fmtDate(request.proposed_due_date)}.`);
    loadAll();
  }

  async function submitDecideReject(e) {
    e.preventDefault();
    if (!decideText.trim()) {
      setDecideError('A comment is required to reject an extension request.');
      return;
    }
    setSavingDecide(true);
    setDecideError('');
    const { error: err } = await supabase.rpc('act_decide_extension', {
      p_request_id: decideModal.id,
      p_approve: false,
      p_comment: decideText.trim(),
    });
    setSavingDecide(false);
    if (err) {
      setDecideError(err.message);
      return;
    }
    notify('extension_decided', decideModal.id);
    setDecideModal(null);
    setNotice('Extension request rejected. The original due date stands.');
    loadAll();
  }

  // ----- direct (non-status) edits — logged server-side as overrides -----
  async function takeResponsibility() {
    setBusy(true);
    setError('');
    const { error: err } = await supabase
      .from('act_capas')
      .update({ responsible_auditor: profile.user_id })
      .eq('id', id);
    setBusy(false);
    if (err) {
      setError(err.message);
      return;
    }
    setNotice('You are now the responsible auditor for this CAPA.');
    loadAll();
  }

  async function saveRootCause() {
    setSavingRoot(true);
    setError('');
    const { error: err } = await supabase
      .from('act_capas')
      .update({ root_cause: rootDraft.trim() || null })
      .eq('id', id);
    setSavingRoot(false);
    if (err) {
      setError(err.message);
      return;
    }
    setNotice('Root cause saved.');
    loadAll();
  }

  async function saveProgressNotes(action) {
    setSavingNoteId(action.id);
    setError('');
    const { error: err } = await supabase
      .from('act_actions')
      .update({ progress_notes: (notesDraft[action.id] ?? '').trim() || null })
      .eq('id', action.id);
    setSavingNoteId(null);
    if (err) {
      setError(err.message);
      return;
    }
    setNotice(`Progress notes saved for action ${action.action_no}.`);
    loadAll();
  }

  function openEdit() {
    setEditForm({
      title: capa.title,
      problem_description: capa.problem_description ?? '',
      area_id: capa.area_id ?? '',
      priority: capa.priority,
      origin_reference: capa.origin_reference ?? '',
      plan_due_date: capa.plan_due_date ?? '',
    });
    setEditError('');
    setEditModal(true);
  }

  async function saveEdit(e) {
    e.preventDefault();
    if (!editForm.title.trim()) {
      setEditError('A title is required.');
      return;
    }
    setSavingEdit(true);
    setEditError('');
    const { error: err } = await supabase
      .from('act_capas')
      .update({
        title: editForm.title.trim(),
        problem_description: editForm.problem_description.trim() || null,
        area_id: editForm.area_id || null,
        priority: editForm.priority,
        origin_reference: editForm.origin_reference.trim() || null,
        plan_due_date: editForm.plan_due_date || null,
      })
      .eq('id', id);
    setSavingEdit(false);
    if (err) {
      setEditError(err.message);
      return;
    }
    setEditModal(false);
    setNotice('Details saved. The edit is logged.');
    loadAll();
  }

  // ----- action drafting (rep, awaiting_plan) -----
  function openAction(action) {
    setActionError('');
    setActionModal({ action });
    setActionForm(
      action
        ? {
            description: action.description,
            responsible_person: action.responsible_person,
            due_date: action.due_date,
          }
        : EMPTY_ACTION,
    );
  }

  async function saveAction(e) {
    e.preventDefault();
    if (!actionForm.description.trim() || !actionForm.responsible_person.trim() || !actionForm.due_date) {
      setActionError('Description, responsible person, and due date are all required.');
      return;
    }
    setSavingAction(true);
    setActionError('');
    const row = {
      description: actionForm.description.trim(),
      responsible_person: actionForm.responsible_person.trim(),
      due_date: actionForm.due_date,
    };
    const res = actionModal.action
      ? await supabase.from('act_actions').update(row).eq('id', actionModal.action.id)
      : await supabase.from('act_actions').insert({ ...row, capa_id: id });
    setSavingAction(false);
    if (res.error) {
      setActionError(res.error.message);
      return;
    }
    setActionModal(null);
    loadAll();
  }

  async function deleteAction(action) {
    if (!window.confirm(`Delete action ${action.action_no}? This cannot be undone.`)) return;
    setBusy(true);
    setError('');
    const { error: err } = await supabase.from('act_actions').delete().eq('id', action.id);
    setBusy(false);
    if (err) {
      setError(err.message);
      return;
    }
    loadAll();
  }

  // ----- comments -----
  async function submitComment(e) {
    e.preventDefault();
    if (!commentText.trim()) {
      setCommentError('Write a comment first.');
      return;
    }
    setSavingComment(true);
    setCommentError('');
    const { data: row, error: err } = await supabase
      .from('act_comments')
      .insert({ capa_id: id, body: commentText.trim(), author: profile.user_id })
      .select('id')
      .single();
    setSavingComment(false);
    if (err) {
      setCommentError(err.message);
      return;
    }
    notify('comment_new', row.id);
    setCommentText('');
    loadAll();
  }

  // ----- render -----
  if (capa === undefined) {
    return <p className="tc-label">Loading…</p>;
  }
  if (capa === null) {
    return (
      <div>
        <ErrorNote>{error}</ErrorNote>
        <EmptyState>CAPA not found.</EmptyState>
      </div>
    );
  }

  const capaOpen = capa.status !== 'closed';
  const repDrafting = isRep && capa.status === 'awaiting_plan';
  const repExecuting = isRep && capa.status === 'in_progress';
  const canEditRoot = repDrafting || isAuditor;
  const planOverdue = capa.status === 'awaiting_plan' && isOverdue(capa.plan_due_date);
  const editArea = areas.find((a) => a.id === editForm?.area_id);
  const areaOptions = areas.filter((a) => a.active || a.id === editArea?.id);

  return (
    <div>
      <Link to={isAuditor ? '/capas' : '/dashboard'} className="tc-label inline-block mb-4">
        ← {isAuditor ? 'CAPA Register' : 'Plant Dashboard'}
      </Link>
      <PageTitle kicker={plantName(capa.plant_id)} title={capa.capa_code ?? 'CAPA'}>
        <StatusBadge status={capa.status} />
        <PriorityBadge priority={capa.priority} />
        {capa.reopen_count > 0 && (
          <span className="tc-label text-error">Reopened ×{capa.reopen_count}</span>
        )}
        {capa.entry_mode === 'auditor_entered' && <span className="tc-label">Auditor-entered</span>}
        {isAuditor && (
          <button className="tc-btn-small" onClick={openEdit} disabled={busy}>
            Edit details
          </button>
        )}
      </PageTitle>

      <ErrorNote>{error}</ErrorNote>
      <SuccessNote>{notice}</SuccessNote>

      <div className="tc-card mb-6">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-4">
          <Item label="Title" value={capa.title} />
          <Item
            label="Source"
            value={
              (SOURCE_LABELS[capa.source] ?? capa.source) +
              (capa.origin_reference ? ` — ${capa.origin_reference}` : '')
            }
          />
          <Item label="Area" value={areaName(capa.area_id)} />
          <div>
            <p className="tc-label mb-0.5">Responsible auditor</p>
            <p className="text-sm flex items-center gap-3">
              <span>{capa.responsible_auditor ? email(capa.responsible_auditor) : 'Unassigned'}</span>
              {isAuditor &&
                capaOpen &&
                (capa.responsible_auditor == null || capa.responsible_auditor !== profile.user_id) && (
                  <button className="tc-btn-small" onClick={takeResponsibility} disabled={busy}>
                    Take responsibility
                  </button>
                )}
            </p>
          </div>
          <div>
            <p className="tc-label mb-0.5">Plan due</p>
            <p className="text-sm flex items-center gap-2">
              <span>{fmtDate(capa.plan_due_date)}</span>
              {planOverdue && <OverdueFlag days={daysOverdue(capa.plan_due_date)} />}
            </p>
          </div>
          <Item label="Opened" value={fmtDate(capa.created_at)} />
          {capa.closed_at && <Item label="Closed" value={fmtDate(capa.closed_at)} />}
        </div>
        {capa.problem_description && (
          <div className="mt-4">
            <p className="tc-label mb-0.5">Problem description</p>
            <p className="text-sm whitespace-pre-wrap">{capa.problem_description}</p>
          </div>
        )}
      </div>

      {isAuditor && capa.status === 'plan_submitted' && (
        <div className="tc-card-elevated mb-6 flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm">The action plan is submitted and waits for your review.</p>
          <div className="flex gap-3">
            <button className="tc-btn-primary" onClick={approvePlan} disabled={busy}>
              Approve plan
            </button>
            <button
              className="tc-btn-secondary"
              onClick={() => {
                setReturnText('');
                setReturnError('');
                setReturnModal(true);
              }}
              disabled={busy}
            >
              Return with comment
            </button>
          </div>
        </div>
      )}

      <div className="mb-10">
        <h2 className="tc-h3 mb-3">Origin</h2>
        <div className="tc-card">
          {finding && audit ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="tc-label">Finding #{finding.finding_no}</span>
                <ClassificationBadge classification={finding.classification} />
                {finding.clause && <span className="text-sm">Clause {finding.clause}</span>}
                <Link to={`/audits/${audit.id}`} className="text-sm">
                  {audit.audit_code}
                </Link>
              </div>
              <p className="text-sm font-normal">{finding.title}</p>
              {finding.description && (
                <p className="text-sm whitespace-pre-wrap">{finding.description}</p>
              )}
              <p className="text-xs text-stone">
                {audit.audit_type === 'external'
                  ? `External audit${audit.external_body ? ` — ${audit.external_body}` : ''}`
                  : 'Internal audit'}
                {audit.issued_at ? `, issued ${fmtDate(audit.issued_at)}` : ''}
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              <p className="text-sm">
                Standalone CAPA — {SOURCE_LABELS[capa.source] ?? capa.source}
                {capa.origin_reference ? `, ${capa.origin_reference}` : ''}.
              </p>
              <p className="text-xs text-stone">Opened {fmtDate(capa.created_at)}.</p>
            </div>
          )}
        </div>
      </div>

      <div className="mb-10">
        <h2 className="tc-h3 mb-3">Root cause</h2>
        <div className="tc-card">
          {canEditRoot ? (
            <div className="space-y-3">
              <textarea
                className="tc-input"
                rows={4}
                value={rootDraft}
                onChange={(e) => setRootDraft(e.target.value)}
                placeholder="Why did this happen? A root cause is required before the plan can be submitted."
              />
              <div className="flex items-center gap-3">
                <button className="tc-btn-small" onClick={saveRootCause} disabled={savingRoot}>
                  {savingRoot ? 'Saving…' : 'Save root cause'}
                </button>
                {isAuditor && !repDrafting && (
                  <span className="text-xs text-stone">Auditor edits are logged as overrides.</span>
                )}
              </div>
            </div>
          ) : capa.root_cause ? (
            <p className="text-sm whitespace-pre-wrap">{capa.root_cause}</p>
          ) : (
            <p className="text-stone text-sm">No root cause recorded yet.</p>
          )}
        </div>
      </div>

      <div className="tc-divider" />

      <div className="mb-10">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <h2 className="tc-h3">Actions{actions.length > 0 ? ` (${actions.length})` : ''}</h2>
          {repDrafting && (
            <button className="tc-btn-small" onClick={() => openAction(null)}>
              Add action
            </button>
          )}
        </div>
        {actions.length === 0 ? (
          <EmptyState>
            {repDrafting
              ? 'No actions yet. Add at least one action, then submit the plan.'
              : 'No actions recorded.'}
          </EmptyState>
        ) : (
          <div className="overflow-x-auto">
            <table className="tc-table min-w-[900px]">
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Description</th>
                  <th>Responsible</th>
                  <th>Due date</th>
                  <th>Status</th>
                  <th>Progress notes</th>
                  <th>Evidence</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {actions.map((a) => {
                  const actionOverdue =
                    (a.status === 'in_progress' || a.status === 'done') && isOverdue(a.due_date);
                  const repEditsNotes = repExecuting && a.status === 'in_progress';
                  return (
                    <tr key={a.id}>
                      <td className="whitespace-nowrap">#{a.action_no}</td>
                      <td className="min-w-[200px]">
                        <p className="whitespace-pre-wrap">{a.description}</p>
                        {a.last_rejection_comment && (
                          <p className="text-error text-xs mt-1">
                            Rejected: {a.last_rejection_comment}
                          </p>
                        )}
                      </td>
                      <td className="whitespace-nowrap">{a.responsible_person}</td>
                      <td className="whitespace-nowrap">
                        {fmtDate(a.due_date)}
                        {actionOverdue && (
                          <span className="block mt-0.5">
                            <OverdueFlag days={daysOverdue(a.due_date)} />
                          </span>
                        )}
                      </td>
                      <td>
                        <StatusBadge status={a.status} />
                        {a.done_at && (
                          <p className="text-xs text-stone mt-1 whitespace-nowrap">
                            Done {fmtDate(a.done_at)}
                          </p>
                        )}
                        {a.verified_at && (
                          <p className="text-xs text-stone mt-1 whitespace-nowrap">
                            Verified {fmtDate(a.verified_at)}
                          </p>
                        )}
                      </td>
                      <td className="min-w-[190px]">
                        {repEditsNotes ? (
                          <div className="space-y-2">
                            <textarea
                              className="tc-input"
                              rows={3}
                              value={notesDraft[a.id] ?? ''}
                              onChange={(e) =>
                                setNotesDraft({ ...notesDraft, [a.id]: e.target.value })
                              }
                            />
                            <button
                              className="tc-btn-small"
                              onClick={() => saveProgressNotes(a)}
                              disabled={savingNoteId === a.id}
                            >
                              {savingNoteId === a.id ? 'Saving…' : 'Save notes'}
                            </button>
                          </div>
                        ) : a.progress_notes ? (
                          <p className="whitespace-pre-wrap text-sm">{a.progress_notes}</p>
                        ) : (
                          <span className="text-stone">—</span>
                        )}
                      </td>
                      <td className="min-w-[170px]">
                        <FileList
                          kind="actions"
                          parentId={a.id}
                          table="act_action_files"
                          fkColumn="action_id"
                          files={filesByAction.get(a.id) ?? []}
                          onChange={loadAll}
                          canUpload={isRep && capaOpen}
                          canDelete={isAdmin}
                        />
                      </td>
                      <td className="whitespace-nowrap">
                        <div className="flex flex-col items-start gap-2">
                          {repDrafting && a.status === 'draft' && (
                            <>
                              <button className="tc-btn-small" onClick={() => openAction(a)}>
                                Edit
                              </button>
                              <button
                                className="tc-btn-small"
                                onClick={() => deleteAction(a)}
                                disabled={busy}
                              >
                                Delete
                              </button>
                            </>
                          )}
                          {repExecuting && a.status === 'in_progress' && (
                            <>
                              <button
                                className="tc-btn-small"
                                onClick={() => {
                                  setDoneNote('');
                                  setDoneError('');
                                  setDoneModal(a);
                                }}
                              >
                                Mark done
                              </button>
                              <button
                                className="tc-btn-small"
                                onClick={() => {
                                  setExtForm({
                                    proposed_date: addDaysISO(a.due_date, 14),
                                    justification: '',
                                  });
                                  setExtError('');
                                  setExtModal(a);
                                }}
                              >
                                Request extension
                              </button>
                            </>
                          )}
                          {isAuditor && a.status === 'done' && (
                            <>
                              <button
                                className="tc-btn-small"
                                onClick={() => verifyAction(a)}
                                disabled={busy}
                              >
                                Verify
                              </button>
                              <button
                                className="tc-btn-small"
                                onClick={() => {
                                  setRejectText('');
                                  setRejectError('');
                                  setRejectModal(a);
                                }}
                                disabled={busy}
                              >
                                Reject
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {repDrafting && (
          <div className="mt-5 flex flex-wrap items-center gap-4">
            <button className="tc-btn-primary" onClick={submitPlan} disabled={busy}>
              {busy ? 'Working…' : 'Submit plan'}
            </button>
            <p className="text-xs text-stone">
              Submitting requires a saved root cause and at least one action. The responsible
              auditor is notified.
            </p>
          </div>
        )}
      </div>

      {extRequests.length > 0 && (
        <>
          <div className="tc-divider" />
          <div className="mb-10">
            <h2 className="tc-h3 mb-3">Extension requests</h2>
            <div className="space-y-4">
              {extRequests.map((r) => {
                const a = actionByRequest.get(r.action_id);
                return (
                  <div key={r.id} className="tc-card">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                      <div className="flex flex-wrap items-center gap-3">
                        <span className="tc-label">
                          Action {a ? `#${a.action_no}` : '—'}
                        </span>
                        <StatusBadge status={r.status} />
                        <span className="text-sm">
                          {fmtDate(r.old_due_date)} → {fmtDate(r.proposed_due_date)}
                        </span>
                      </div>
                      {isAuditor && r.status === 'open' && (
                        <div className="flex gap-2">
                          <button
                            className="tc-btn-small"
                            onClick={() => approveExtension(r)}
                            disabled={busy}
                          >
                            Approve
                          </button>
                          <button
                            className="tc-btn-small"
                            onClick={() => {
                              setDecideText('');
                              setDecideError('');
                              setDecideModal(r);
                            }}
                            disabled={busy}
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                    <p className="text-sm whitespace-pre-wrap">{r.justification}</p>
                    {r.decision_comment && (
                      <p className={`text-sm mt-2 ${r.status === 'rejected' ? 'text-error' : ''}`}>
                        Decision: {r.decision_comment}
                      </p>
                    )}
                    <p className="text-xs text-stone mt-2">
                      Requested {fmtDate(r.created_at)}
                      {r.decided_at
                        ? ` · decided ${fmtDate(r.decided_at)} by ${email(r.decided_by)}`
                        : ''}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}

      {(capa.status === 'effectiveness_check' ||
        capa.status === 'closed' ||
        capa.effectiveness_check_date ||
        capa.effectiveness_result) && (
        <>
          <div className="tc-divider" />
          <div className="mb-10">
            <h2 className="tc-h3 mb-3">Effectiveness check</h2>
            <div className="tc-card">
              <div className="grid sm:grid-cols-2 gap-x-8 gap-y-4">
                <Item label="Check date" value={fmtDate(capa.effectiveness_check_date)} />
                <Item
                  label="Result"
                  value={
                    capa.effectiveness_result === 'passed'
                      ? 'Passed'
                      : capa.effectiveness_result === 'failed'
                        ? 'Failed'
                        : 'Not recorded'
                  }
                />
              </div>
              {isAuditor && capa.status === 'effectiveness_check' && (
                <div className="mt-5 flex flex-wrap items-end gap-3">
                  <Field label="Check date">
                    <input
                      type="date"
                      className="tc-input"
                      value={effDate}
                      onChange={(e) => setEffDate(e.target.value)}
                    />
                  </Field>
                  <button className="tc-btn-small" onClick={saveEffDate} disabled={savingEffDate}>
                    {savingEffDate ? 'Saving…' : 'Set date'}
                  </button>
                  <button
                    className="tc-btn-primary"
                    onClick={() => {
                      setEffForm({ result: 'passed', comment: '' });
                      setEffError('');
                      setEffModal(true);
                    }}
                    disabled={busy}
                  >
                    Record result
                  </button>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      <div className="tc-divider" />

      <div className="mb-10">
        <h2 className="tc-h3 mb-3">Comments{comments.length > 0 ? ` (${comments.length})` : ''}</h2>
        {comments.length === 0 ? (
          <p className="text-stone text-sm mb-4">No comments yet.</p>
        ) : (
          <div className="space-y-4 mb-6">
            {comments.map((cm) => (
              <div key={cm.id} className="tc-card">
                <p className="tc-label mb-1">
                  {cm.author ? email(cm.author) : 'System'} · {fmtDateTime(cm.created_at)}
                </p>
                <p className="text-sm whitespace-pre-wrap">{cm.body}</p>
              </div>
            ))}
          </div>
        )}
        <form onSubmit={submitComment} className="space-y-3">
          <textarea
            className="tc-input"
            rows={3}
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            placeholder="Write a comment. The thread is permanent — comments cannot be edited or deleted."
          />
          <ErrorNote>{commentError}</ErrorNote>
          <button type="submit" className="tc-btn-secondary" disabled={savingComment}>
            {savingComment ? 'Posting…' : 'Post comment'}
          </button>
        </form>
      </div>

      {actionModal && (
        <Modal
          title={actionModal.action ? `Edit action #${actionModal.action.action_no}` : 'Add action'}
          onClose={() => setActionModal(null)}
        >
          <form onSubmit={saveAction} className="space-y-4">
            <Field label="Description" required>
              <textarea
                className="tc-input"
                rows={3}
                value={actionForm.description}
                onChange={(e) => setActionForm({ ...actionForm, description: e.target.value })}
                required
                autoFocus
              />
            </Field>
            <Field label="Responsible person" required>
              <input
                className="tc-input"
                value={actionForm.responsible_person}
                onChange={(e) =>
                  setActionForm({ ...actionForm, responsible_person: e.target.value })
                }
                placeholder="Colleague's name"
                required
              />
            </Field>
            <Field label="Due date" required>
              <input
                type="date"
                className="tc-input"
                value={actionForm.due_date}
                onChange={(e) => setActionForm({ ...actionForm, due_date: e.target.value })}
                required
              />
            </Field>
            <ErrorNote>{actionError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={savingAction}>
                {savingAction ? 'Saving…' : actionModal.action ? 'Save changes' : 'Add action'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setActionModal(null)}>
                Back
              </button>
            </div>
          </form>
        </Modal>
      )}

      {doneModal && (
        <Modal title={`Mark action #${doneModal.action_no} done`} onClose={() => setDoneModal(null)}>
          <form onSubmit={submitDone} className="space-y-4">
            <p className="text-sm">
              The action moves to the auditor's review queue for verification. No email is sent.
            </p>
            <Field label="Note (optional)">
              <textarea
                className="tc-input"
                rows={3}
                value={doneNote}
                onChange={(e) => setDoneNote(e.target.value)}
                placeholder="Appended to the progress notes."
                autoFocus
              />
            </Field>
            <ErrorNote>{doneError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={savingDone}>
                {savingDone ? 'Working…' : 'Mark done'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setDoneModal(null)}>
                Back
              </button>
            </div>
          </form>
        </Modal>
      )}

      {extModal && (
        <Modal
          title={`Request extension — action #${extModal.action_no}`}
          onClose={() => setExtModal(null)}
        >
          <form onSubmit={submitExtension} className="space-y-4">
            <p className="text-sm">
              Current due date: {fmtDate(extModal.due_date)}. The original date stays on record in
              the request.
            </p>
            <Field label="Proposed due date" required>
              <input
                type="date"
                className="tc-input"
                value={extForm.proposed_date}
                min={addDaysISO(extModal.due_date, 1)}
                onChange={(e) => setExtForm({ ...extForm, proposed_date: e.target.value })}
                required
              />
            </Field>
            <Field label="Justification" required>
              <textarea
                className="tc-input"
                rows={3}
                value={extForm.justification}
                onChange={(e) => setExtForm({ ...extForm, justification: e.target.value })}
                required
              />
            </Field>
            <ErrorNote>{extError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={savingExt}>
                {savingExt ? 'Sending…' : 'Request extension'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setExtModal(null)}>
                Back
              </button>
            </div>
          </form>
        </Modal>
      )}

      {returnModal && (
        <Modal title="Return plan" onClose={() => setReturnModal(false)}>
          <form onSubmit={submitReturn} className="space-y-4">
            <p className="text-sm">
              The CAPA returns to Awaiting plan and the rep is notified with your comment.
            </p>
            <Field label="Comment" required>
              <textarea
                className="tc-input"
                rows={3}
                value={returnText}
                onChange={(e) => setReturnText(e.target.value)}
                required
                autoFocus
              />
            </Field>
            <ErrorNote>{returnError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={savingReturn}>
                {savingReturn ? 'Working…' : 'Return plan'}
              </button>
              <button
                type="button"
                className="tc-btn-secondary"
                onClick={() => setReturnModal(false)}
              >
                Back
              </button>
            </div>
          </form>
        </Modal>
      )}

      {rejectModal && (
        <Modal
          title={`Reject action #${rejectModal.action_no}`}
          onClose={() => setRejectModal(null)}
        >
          <form onSubmit={submitReject} className="space-y-4">
            <p className="text-sm">
              The action returns to In progress and the rep is notified with your comment.
            </p>
            <Field label="Comment" required>
              <textarea
                className="tc-input"
                rows={3}
                value={rejectText}
                onChange={(e) => setRejectText(e.target.value)}
                required
                autoFocus
              />
            </Field>
            <ErrorNote>{rejectError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={savingReject}>
                {savingReject ? 'Working…' : 'Reject action'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setRejectModal(null)}>
                Back
              </button>
            </div>
          </form>
        </Modal>
      )}

      {effModal && (
        <Modal title="Record effectiveness result" onClose={() => setEffModal(false)}>
          <form onSubmit={submitEffectiveness} className="space-y-4">
            <Field label="Result" required>
              <div className="space-y-2 mt-1">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="eff-result"
                    checked={effForm.result === 'passed'}
                    onChange={() => setEffForm({ ...effForm, result: 'passed' })}
                  />
                  Passed — the CAPA closes
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="eff-result"
                    checked={effForm.result === 'failed'}
                    onChange={() => setEffForm({ ...effForm, result: 'failed' })}
                  />
                  Failed — the CAPA reopens for a revised plan
                </label>
              </div>
            </Field>
            <Field label="Comment" required={effForm.result === 'failed'}>
              <textarea
                className="tc-input"
                rows={3}
                value={effForm.comment}
                onChange={(e) => setEffForm({ ...effForm, comment: e.target.value })}
                placeholder={
                  effForm.result === 'failed'
                    ? 'Required — written to the comment thread and sent to the rep.'
                    : 'Optional.'
                }
              />
            </Field>
            {effForm.result === 'failed' && (
              <p className="text-xs text-stone">
                Reopening increments the reopen count and keeps verified actions locked as history.
              </p>
            )}
            <ErrorNote>{effError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={savingEff}>
                {savingEff ? 'Working…' : 'Record result'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setEffModal(false)}>
                Back
              </button>
            </div>
          </form>
        </Modal>
      )}

      {decideModal && (
        <Modal title="Reject extension request" onClose={() => setDecideModal(null)}>
          <form onSubmit={submitDecideReject} className="space-y-4">
            <p className="text-sm">
              {fmtDate(decideModal.old_due_date)} → {fmtDate(decideModal.proposed_due_date)}. The
              original due date stands and the rep is notified with your comment.
            </p>
            <Field label="Comment" required>
              <textarea
                className="tc-input"
                rows={3}
                value={decideText}
                onChange={(e) => setDecideText(e.target.value)}
                required
                autoFocus
              />
            </Field>
            <ErrorNote>{decideError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={savingDecide}>
                {savingDecide ? 'Working…' : 'Reject request'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setDecideModal(null)}>
                Back
              </button>
            </div>
          </form>
        </Modal>
      )}

      {editModal && editForm && (
        <Modal title={`Edit ${capa.capa_code}`} onClose={() => setEditModal(false)}>
          <form onSubmit={saveEdit} className="space-y-4">
            <Field label="Title" required>
              <input
                className="tc-input"
                value={editForm.title}
                onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                required
              />
            </Field>
            <Field label="Problem description">
              <textarea
                className="tc-input"
                rows={3}
                value={editForm.problem_description}
                onChange={(e) =>
                  setEditForm({ ...editForm, problem_description: e.target.value })
                }
              />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Area">
                <select
                  className="tc-input"
                  value={editForm.area_id}
                  onChange={(e) => setEditForm({ ...editForm, area_id: e.target.value })}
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
              <Field label="Priority" required>
                <select
                  className="tc-input"
                  value={editForm.priority}
                  onChange={(e) => setEditForm({ ...editForm, priority: e.target.value })}
                >
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </Field>
            </div>
            <Field label="Origin reference">
              <input
                className="tc-input"
                value={editForm.origin_reference}
                onChange={(e) => setEditForm({ ...editForm, origin_reference: e.target.value })}
                placeholder="e.g. TÜV surveillance May 2026, finding 4"
              />
            </Field>
            <Field label="Plan due date">
              <input
                type="date"
                className="tc-input"
                value={editForm.plan_due_date}
                onChange={(e) => setEditForm({ ...editForm, plan_due_date: e.target.value })}
              />
            </Field>
            <ErrorNote>{editError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={savingEdit}>
                {savingEdit ? 'Saving…' : 'Save changes'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setEditModal(false)}>
                Back
              </button>
            </div>
            <p className="text-xs text-stone">
              Status changes only through the workflow buttons. Edits are logged as overrides.
            </p>
          </form>
        </Modal>
      )}
    </div>
  );
}
