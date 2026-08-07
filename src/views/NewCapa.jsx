import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth, usePlantName, isAuditorRole } from '../lib/AuthContext';
import { PageTitle, Field, ErrorNote } from '../components/ui';
import { SOURCE_LABELS, PRIORITY_LABELS } from '../lib/config';
import { notify } from '../lib/notify';

const EMPTY_ACTION = { description: '', responsible_person: '', due_date: '' };

// New CAPA — standalone entry. Reps: own plant only, Mode A, lands
// awaiting_plan. Auditors/admin: any plant; Mode A inserts directly, or the
// Mode B switch enters an already-approved CAPA (root cause + actions) via
// act_enter_approved_capa, landing in_progress and flagged auditor-entered.
export default function NewCapa() {
  const { profile, plants } = useAuth();
  const plantName = usePlantName();
  const navigate = useNavigate();
  const isAuditor = isAuditorRole(profile?.role);

  const [form, setForm] = useState({
    plant_id: '',
    source: '',
    origin_reference: '',
    title: '',
    problem_description: '',
    area_id: '',
    priority: 'medium',
  });
  const [modeB, setModeB] = useState(false);
  const [rootCause, setRootCause] = useState('');
  const [planDueDate, setPlanDueDate] = useState('');
  const [effectivenessDate, setEffectivenessDate] = useState('');
  const [modeActions, setModeActions] = useState([{ ...EMPTY_ACTION }]);

  const [areas, setAreas] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase
      .from('act_areas')
      .select('id, name')
      .eq('active', true)
      .order('name')
      .then(({ data, error: err }) => {
        if (err) setError(err.message);
        else setAreas(data ?? []);
      });
  }, []);

  const activePlants = useMemo(() => {
    const act = plants.filter((p) => String(p.state ?? '').toLowerCase() === 'active');
    return act.length > 0 ? act : plants;
  }, [plants]);

  function setField(name, value) {
    setForm((f) => ({ ...f, [name]: value }));
  }

  function setActionField(index, name, value) {
    setModeActions((rows) => rows.map((r, i) => (i === index ? { ...r, [name]: value } : r)));
  }

  function addAction() {
    setModeActions((rows) => [...rows, { ...EMPTY_ACTION }]);
  }

  function removeAction(index) {
    setModeActions((rows) => rows.filter((_, i) => i !== index));
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    const plantId = isAuditor ? form.plant_id : profile.plant_id;
    if (!plantId) {
      setError('Select a plant.');
      return;
    }

    if (isAuditor && modeB) {
      if (!rootCause.trim()) {
        setError('Mode B requires a root cause.');
        return;
      }
      if (modeActions.length === 0) {
        setError('Mode B requires at least one action.');
        return;
      }
      const incomplete = modeActions.some(
        (a) => !a.description.trim() || !a.responsible_person.trim() || !a.due_date,
      );
      if (incomplete) {
        setError('Each action needs a description, a responsible person, and a due date.');
        return;
      }
      setSaving(true);
      const { data, error: err } = await supabase.rpc('act_enter_approved_capa', {
        p_payload: {
          plant_id: plantId,
          source: form.source,
          origin_reference: form.origin_reference.trim() || null,
          area_id: form.area_id || null,
          title: form.title.trim(),
          problem_description: form.problem_description.trim() || null,
          priority: form.priority,
          root_cause: rootCause.trim(),
          plan_due_date: planDueDate || null,
          effectiveness_check_date: effectivenessDate || null,
          actions: modeActions.map((a) => ({
            description: a.description.trim(),
            responsible_person: a.responsible_person.trim(),
            due_date: a.due_date,
          })),
        },
      });
      setSaving(false);
      if (err) {
        setError(err.message);
        return;
      }
      // Mode B is backfill — deliberately no email.
      navigate(`/capas/${data.id}`);
      return;
    }

    // Mode A — direct insert; the trigger assigns the CAPA code, forces
    // awaiting_plan, and defaults plan_due_date to today + 14 days.
    setSaving(true);
    const { data, error: err } = await supabase
      .from('act_capas')
      .insert({
        plant_id: plantId,
        source: form.source,
        origin_reference: form.origin_reference.trim() || null,
        area_id: form.area_id || null,
        title: form.title.trim(),
        problem_description: form.problem_description.trim() || null,
        priority: form.priority,
        // Reps must leave the responsible auditor open (both auditors are
        // notified until first touch); auditor-created CAPAs take the creator.
        responsible_auditor: isAuditor ? profile.user_id : null,
        created_by: profile.user_id,
      })
      .select('id')
      .single();
    setSaving(false);
    if (err) {
      setError(err.message);
      return;
    }
    notify(isAuditor ? 'capa_assigned' : 'capa_raised', data.id);
    navigate(`/capas/${data.id}`);
  }

  return (
    <div>
      <PageTitle kicker="Standalone entry" title="New CAPA" />

      <form onSubmit={submit} className="tc-card max-w-2xl space-y-4">
        <Field label="Plant" required>
          {isAuditor ? (
            <select
              className="tc-input"
              value={form.plant_id}
              onChange={(e) => setField('plant_id', e.target.value)}
              required
            >
              <option value="">Select a plant</option>
              {activePlants.map((p) => (
                <option key={p.plant_id} value={p.plant_id}>
                  {p.plant_name}
                </option>
              ))}
            </select>
          ) : (
            <input className="tc-input" value={plantName(profile?.plant_id)} disabled readOnly />
          )}
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field label="Source" required>
            <select
              className="tc-input"
              value={form.source}
              onChange={(e) => setField('source', e.target.value)}
              required
            >
              <option value="">Select a source</option>
              {Object.entries(SOURCE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Priority" required>
            <select
              className="tc-input"
              value={form.priority}
              onChange={(e) => setField('priority', e.target.value)}
              required
            >
              {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <Field label="Origin reference">
          <input
            className="tc-input"
            value={form.origin_reference}
            onChange={(e) => setField('origin_reference', e.target.value)}
            placeholder="e.g. TÜV surveillance May 2026, finding 4"
          />
        </Field>

        <Field label="Title" required>
          <input
            className="tc-input"
            value={form.title}
            onChange={(e) => setField('title', e.target.value)}
            required
          />
        </Field>

        <Field label="Problem description">
          <textarea
            className="tc-input"
            rows={4}
            value={form.problem_description}
            onChange={(e) => setField('problem_description', e.target.value)}
            placeholder="What is wrong, where, and since when"
          />
        </Field>

        <Field label="Area">
          <select
            className="tc-input"
            value={form.area_id}
            onChange={(e) => setField('area_id', e.target.value)}
          >
            <option value="">Not set</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>

        {isAuditor && (
          <div className="border-t-hairline border-stone/35 pt-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={modeB} onChange={(e) => setModeB(e.target.checked)} />
              <span className="tc-label">Enter as already approved</span>
            </label>
            <p className="text-xs text-stone mt-1">
              For backfill and plans already agreed. The CAPA lands In progress, flagged
              auditor-entered, and sends no email.
            </p>
          </div>
        )}

        {isAuditor && modeB && (
          <>
            <Field label="Root cause" required>
              <textarea
                className="tc-input"
                rows={3}
                value={rootCause}
                onChange={(e) => setRootCause(e.target.value)}
                required
              />
            </Field>

            <div>
              <p className="tc-label mb-2">Actions *</p>
              <div className="space-y-3">
                {modeActions.map((a, i) => (
                  <div key={i} className="border-hairline border-stone/35 bg-white p-3 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <span className="tc-label">Action {i + 1}</span>
                      {modeActions.length > 1 && (
                        <button
                          type="button"
                          className="tc-btn-small"
                          onClick={() => removeAction(i)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    <Field label="Description" required>
                      <input
                        className="tc-input"
                        value={a.description}
                        onChange={(e) => setActionField(i, 'description', e.target.value)}
                        required
                      />
                    </Field>
                    <div className="grid grid-cols-2 gap-4">
                      <Field label="Responsible person" required>
                        <input
                          className="tc-input"
                          value={a.responsible_person}
                          onChange={(e) => setActionField(i, 'responsible_person', e.target.value)}
                          placeholder="Colleague's name"
                          required
                        />
                      </Field>
                      <Field label="Due date" required>
                        <input
                          type="date"
                          className="tc-input"
                          value={a.due_date}
                          onChange={(e) => setActionField(i, 'due_date', e.target.value)}
                          required
                        />
                      </Field>
                    </div>
                  </div>
                ))}
              </div>
              <button type="button" className="tc-btn-small mt-3" onClick={addAction}>
                Add action
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <Field label="Plan due date">
                <input
                  type="date"
                  className="tc-input"
                  value={planDueDate}
                  onChange={(e) => setPlanDueDate(e.target.value)}
                />
              </Field>
              <Field label="Effectiveness check date">
                <input
                  type="date"
                  className="tc-input"
                  value={effectivenessDate}
                  onChange={(e) => setEffectivenessDate(e.target.value)}
                />
              </Field>
            </div>
          </>
        )}

        <ErrorNote>{error}</ErrorNote>

        <div className="flex gap-3">
          <button type="submit" className="tc-btn-primary" disabled={saving}>
            {saving ? 'Creating…' : modeB ? 'Create approved CAPA' : 'Create CAPA'}
          </button>
          <button type="button" className="tc-btn-secondary" onClick={() => navigate('/capas')}>
            Back
          </button>
        </div>

        <p className="text-xs text-stone">
          {isAuditor && modeB
            ? 'The CAPA is created In progress with its actions. Its CAPA code is assigned automatically.'
            : isAuditor
              ? 'The CAPA is created as Awaiting plan with a plan due date 14 days from today. The plant rep is notified.'
              : 'The CAPA is created as Awaiting plan for your plant. Both auditors are notified; the plan due date defaults to 14 days from today.'}
        </p>
      </form>
    </div>
  );
}
