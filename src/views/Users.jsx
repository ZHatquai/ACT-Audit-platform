import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth, usePlantName } from '../lib/AuthContext';
import { PageTitle, EmptyState, Field, ErrorNote, SuccessNote, Modal } from '../components/ui';

const ROLE_LABELS = {
  ehs_admin: 'EHS Admin',
  ehs_auditor: 'EHS Auditor',
  plant_ehs_rep: 'Plant EHS Rep',
};

const EMPTY_INVITE = { email: '', role: 'plant_ehs_rep', plant_id: '' };

// Active = the auth account exists and is linked; Invited = row waits for the
// first magic-link sign-in (or the link backfill).
function AccessChip({ active }) {
  return (
    <span
      className={`inline-block px-2 py-0.5 text-[10px] uppercase tracking-[0.14em] font-medium whitespace-nowrap border-hairline ${
        active ? 'bg-ink text-chalk border-ink' : 'text-ink border-stone'
      }`}
    >
      {active ? 'Active' : 'Invited'}
    </span>
  );
}

// The Edge Function replies with a JSON body even on non-2xx; surface it
// instead of the generic FunctionsHttpError message.
async function readInviteError(err) {
  try {
    if (err?.context && typeof err.context.json === 'function') {
      const body = await err.context.json();
      if (body?.error) return body.error;
      if (body?.message) return body.message;
    }
  } catch {
    // fall through to the generic message
  }
  return err?.message ?? 'The invite could not be sent.';
}

// Users & Roles — admin-only provisioning (spec Section 8). Inserting the
// act_user_roles row and sending the auth invite both happen inside the
// act-invite-user Edge Function; linking happens on first sign-in or via the
// act_link_pending_users backfill.
export default function Users() {
  const { profile, plants } = useAuth();
  const plantName = usePlantName();
  const isAdmin = profile?.role === 'ehs_admin';

  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');

  const [invite, setInvite] = useState(EMPTY_INVITE);
  const [inviting, setInviting] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const [inviteMsg, setInviteMsg] = useState('');

  const [linking, setLinking] = useState(false);
  const [linkMsg, setLinkMsg] = useState('');

  const [editRow, setEditRow] = useState(null);
  const [editError, setEditError] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [removingEmail, setRemovingEmail] = useState('');

  // Invites go to active plants; the table still renders any historic plant.
  const activePlants = useMemo(() => {
    const act = plants.filter((p) => String(p.state ?? '').toLowerCase() === 'active');
    return act.length > 0 ? act : plants;
  }, [plants]);

  const load = useCallback(async () => {
    const { data, error: err } = await supabase
      .from('act_user_roles')
      .select('email, user_id, role, plant_id, created_at')
      .order('email');
    if (err) setError(err.message);
    else setRows(data ?? []);
  }, []);

  useEffect(() => {
    if (isAdmin) load();
  }, [isAdmin, load]);

  async function sendInvite(e) {
    e.preventDefault();
    setInviteError('');
    setInviteMsg('');
    const email = invite.email.trim().toLowerCase();
    if (invite.role === 'plant_ehs_rep' && !invite.plant_id) {
      setInviteError('A plant EHS rep needs a plant.');
      return;
    }
    setInviting(true);
    const { data, error: err } = await supabase.functions.invoke('act-invite-user', {
      body: {
        email,
        role: invite.role,
        plant_id: invite.role === 'plant_ehs_rep' ? invite.plant_id : null,
      },
    });
    setInviting(false);
    if (err) {
      setInviteError(await readInviteError(err));
      return;
    }
    setInviteMsg(data?.message ?? `Invitation processed for ${email}.`);
    setInvite(EMPTY_INVITE);
    load();
  }

  async function linkPending() {
    setError('');
    setLinkMsg('');
    setLinking(true);
    const { data, error: err } = await supabase.rpc('act_link_pending_users');
    setLinking(false);
    if (err) {
      setError(err.message);
      return;
    }
    const n = data ?? 0;
    setLinkMsg(n === 0 ? 'No pending users to link.' : `Linked ${n} pending user${n === 1 ? '' : 's'}.`);
    if (n > 0) load();
  }

  function openEdit(row) {
    setEditError('');
    setEditRow({ email: row.email, role: row.role, plant_id: row.plant_id ?? '' });
  }

  async function saveEdit(e) {
    e.preventDefault();
    setEditError('');
    if (editRow.role === 'plant_ehs_rep' && !editRow.plant_id) {
      setEditError('A plant EHS rep needs a plant.');
      return;
    }
    setSavingEdit(true);
    const { error: err } = await supabase
      .from('act_user_roles')
      .update({
        role: editRow.role,
        plant_id: editRow.role === 'plant_ehs_rep' ? editRow.plant_id : null,
      })
      .eq('email', editRow.email);
    setSavingEdit(false);
    if (err) {
      setEditError(err.message);
      return;
    }
    setEditRow(null);
    load();
  }

  async function removeUser(row) {
    const ok = window.confirm(
      `Remove ACT access for ${row.email}? Their audits, CAPAs, comments, and log entries stay intact — this only revokes access to the tool.`,
    );
    if (!ok) return;
    setError('');
    setRemovingEmail(row.email);
    const { error: err } = await supabase.from('act_user_roles').delete().eq('email', row.email);
    setRemovingEmail('');
    if (err) setError(err.message);
    else load();
  }

  if (!isAdmin) {
    return (
      <div>
        <PageTitle kicker="Provisioning" title="Users & Roles" />
        <EmptyState>Only the EHS Admin manages users and roles.</EmptyState>
      </div>
    );
  }

  return (
    <div>
      <PageTitle kicker="Provisioning" title="Users & Roles" />

      <ErrorNote>{error}</ErrorNote>

      <div className="tc-card max-w-2xl mb-10">
        <h2 className="tc-h3 mb-4">Invite a user</h2>
        <form onSubmit={sendInvite} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Email" required>
              <input
                type="email"
                className="tc-input"
                value={invite.email}
                onChange={(e) => setInvite({ ...invite, email: e.target.value })}
                placeholder="name@thecorporate.com"
                required
              />
            </Field>
            <Field label="Role" required>
              <select
                className="tc-input"
                value={invite.role}
                onChange={(e) =>
                  setInvite({
                    ...invite,
                    role: e.target.value,
                    plant_id: e.target.value === 'plant_ehs_rep' ? invite.plant_id : '',
                  })
                }
              >
                {Object.entries(ROLE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          {invite.role === 'plant_ehs_rep' && (
            <Field label="Plant" required>
              <select
                className="tc-input"
                value={invite.plant_id}
                onChange={(e) => setInvite({ ...invite, plant_id: e.target.value })}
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
          )}
          <ErrorNote>{inviteError}</ErrorNote>
          <SuccessNote>{inviteMsg}</SuccessNote>
          <button type="submit" className="tc-btn-primary" disabled={inviting}>
            {inviting ? 'Sending…' : 'Send invite'}
          </button>
          <p className="text-xs text-stone">
            The invite email carries a magic link. Colleagues who already have an account are linked
            without a second invite.
          </p>
        </form>
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <h2 className="tc-h3">Provisioned users</h2>
        <button className="tc-btn-small" onClick={linkPending} disabled={linking}>
          {linking ? 'Linking…' : 'Link pending users'}
        </button>
        {linkMsg && <span className="text-success text-sm">{linkMsg}</span>}
      </div>

      {rows === null && !error ? (
        <p className="tc-label">Loading…</p>
      ) : (rows ?? []).length === 0 ? (
        <EmptyState>No users provisioned yet. Send the first invite above.</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="tc-table">
            <thead>
              <tr>
                <th>Email</th>
                <th>Role</th>
                <th>Plant</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.email}>
                  <td className="font-normal">{row.email}</td>
                  <td>{ROLE_LABELS[row.role] ?? row.role}</td>
                  <td>{row.plant_id ? plantName(row.plant_id) : '—'}</td>
                  <td>
                    <AccessChip active={Boolean(row.user_id)} />
                  </td>
                  <td className="whitespace-nowrap">
                    <div className="flex gap-2 justify-end">
                      <button className="tc-btn-small" onClick={() => openEdit(row)}>
                        Edit
                      </button>
                      <button
                        className="tc-btn-small"
                        onClick={() => removeUser(row)}
                        disabled={row.user_id === profile?.user_id || removingEmail === row.email}
                        title={
                          row.user_id === profile?.user_id
                            ? 'You cannot remove your own access.'
                            : undefined
                        }
                      >
                        {removingEmail === row.email ? 'Removing…' : 'Remove'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editRow && (
        <Modal title={`Edit ${editRow.email}`} onClose={() => setEditRow(null)}>
          <form onSubmit={saveEdit} className="space-y-4">
            <Field label="Role" required>
              <select
                className="tc-input"
                value={editRow.role}
                onChange={(e) =>
                  setEditRow({
                    ...editRow,
                    role: e.target.value,
                    plant_id: e.target.value === 'plant_ehs_rep' ? editRow.plant_id : '',
                  })
                }
              >
                {Object.entries(ROLE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            {editRow.role === 'plant_ehs_rep' && (
              <Field label="Plant" required>
                <select
                  className="tc-input"
                  value={editRow.plant_id}
                  onChange={(e) => setEditRow({ ...editRow, plant_id: e.target.value })}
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
            )}
            {editRow.email === profile?.email && (
              <p className="text-xs text-stone">
                This is your own account. Changing your role takes effect on your next page load.
              </p>
            )}
            <ErrorNote>{editError}</ErrorNote>
            <div className="flex gap-3">
              <button type="submit" className="tc-btn-primary" disabled={savingEdit}>
                {savingEdit ? 'Saving…' : 'Save'}
              </button>
              <button type="button" className="tc-btn-secondary" onClick={() => setEditRow(null)}>
                Back
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
