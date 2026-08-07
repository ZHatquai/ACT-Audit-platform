import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/AuthContext';
import { PageTitle, EmptyState, Field, ErrorNote, Modal } from '../components/ui';

// Master Data — the areas list (admin only, spec Section 8). Areas are added,
// renamed, and deactivated; never deleted, so historic findings and CAPAs keep
// their labels. RLS allows no DELETE on act_areas for anyone.
export default function MasterData() {
  const { profile } = useAuth();
  const isAdmin = profile?.role === 'ehs_admin';

  const [areas, setAreas] = useState(null);
  const [error, setError] = useState('');

  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);

  const [renameRow, setRenameRow] = useState(null);
  const [renameError, setRenameError] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [togglingId, setTogglingId] = useState('');

  const load = useCallback(async () => {
    const { data, error: err } = await supabase.from('act_areas').select('*').order('name');
    if (err) setError(err.message);
    else setAreas(data ?? []);
  }, []);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  async function addArea(e) {
    e.preventDefault();
    setError('');
    const name = newName.trim();
    if (!name) return;
    setAdding(true);
    const { error: err } = await supabase.from('act_areas').insert({ name });
    setAdding(false);
    if (err) {
      setError(err.code === '23505' ? `An area named "${name}" already exists.` : err.message);
      return;
    }
    setNewName('');
    load();
  }

  async function saveRename(e) {
    e.preventDefault();
    setRenameError('');
    const name = renameRow.name.trim();
    if (!name) {
      setRenameError('The area needs a name.');
      return;
    }
    setSavingRename(true);
    const { error: err } = await supabase.from('act_areas').update({ name }).eq('id', renameRow.id);
    setSavingRename(false);
    if (err) {
      setRenameError(err.code === '23505' ? `An area named "${name}" already exists.` : err.message);
      return;
    }
    setRenameRow(null);
    load();
  }

  async function toggleActive(area) {
    setError('');
    setTogglingId(area.id);
    const { error: err } = await supabase
      .from('act_areas')
      .update({ active: !area.active })
      .eq('id', area.id);
    setTogglingId('');
    if (err) setError(err.message);
    else load();
  }

  if (!isAdmin) {
    return (
      <div>
        <PageTitle kicker="Master Data" title="Areas" />
        <EmptyState>Only the EHS Admin manages master data.</EmptyState>
      </div>
    );
  }

  return (
    <div>
      <PageTitle kicker="Master Data" title="Areas" />

      <p className="text-sm text-stone mb-6 max-w-2xl">
        Deactivated areas keep their label on existing findings and CAPAs and leave the dropdowns
        for new records; areas are never deleted.
      </p>

      <ErrorNote>{error}</ErrorNote>

      <form onSubmit={addArea} className="flex flex-wrap items-end gap-3 mb-8 max-w-xl">
        <div className="flex-1 min-w-56">
          <Field label="New area" required>
            <input
              className="tc-input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Cooling Systems"
              required
            />
          </Field>
        </div>
        <button type="submit" className="tc-btn-primary" disabled={adding}>
          {adding ? 'Adding…' : 'Add area'}
        </button>
      </form>

      {areas === null && !error ? (
        <p className="tc-label">Loading…</p>
      ) : (areas ?? []).length === 0 ? (
        <EmptyState>No areas yet. Add the first one above.</EmptyState>
      ) : (
        <div className="overflow-x-auto max-w-3xl">
          <table className="tc-table">
            <thead>
              <tr>
                <th>Area</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {areas.map((area) => (
                <tr key={area.id}>
                  <td className={area.active ? 'font-normal' : 'text-stone'}>{area.name}</td>
                  <td>
                    <span
                      className={`inline-block px-2 py-0.5 text-[10px] uppercase tracking-[0.14em] whitespace-nowrap border-hairline ${
                        area.active ? 'text-ink border-stone font-medium' : 'text-stone border-stone'
                      }`}
                    >
                      {area.active ? 'Active' : 'Deactivated'}
                    </span>
                  </td>
                  <td className="whitespace-nowrap">
                    <div className="flex gap-2 justify-end">
                      <button
                        className="tc-btn-small"
                        onClick={() => {
                          setRenameError('');
                          setRenameRow({ id: area.id, name: area.name });
                        }}
                      >
                        Rename
                      </button>
                      <button
                        className="tc-btn-small"
                        onClick={() => toggleActive(area)}
                        disabled={togglingId === area.id}
                      >
                        {togglingId === area.id ? 'Saving…' : area.active ? 'Deactivate' : 'Reactivate'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {renameRow && (
        <Modal title="Rename area" onClose={() => setRenameRow(null)}>
          <form onSubmit={saveRename} className="space-y-4">
            <Field label="Name" required>
              <input
                className="tc-input"
                value={renameRow.name}
                onChange={(e) => setRenameRow({ ...renameRow, name: e.target.value })}
                required
              />
            </Field>
            <p className="text-xs text-stone">
              The new name appears everywhere this area is referenced, including historic records.
            </p>
            <ErrorNote>{renameError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={savingRename}>
                {savingRename ? 'Saving…' : 'Save'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setRenameRow(null)}>
                Back
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
