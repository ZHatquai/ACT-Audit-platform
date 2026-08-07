import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { ErrorNote } from './ui';

// Evidence/attachment block backed by the private act-files bucket.
// kind: 'audits' | 'findings' | 'actions'; parentId: the parent row's uuid.
// table: matching metadata table. Reads use short-lived signed URLs.
export default function FileList({ kind, parentId, table, fkColumn, files, onChange, canUpload, canDelete }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const safeName = file.name.replace(/[^\w.\- ]+/g, '_');
      const path = `${kind}/${parentId}/${Date.now()}-${safeName}`;
      const { error: upErr } = await supabase.storage.from('act-files').upload(path, file);
      if (upErr) throw upErr;
      const { error: metaErr } = await supabase.from(table).insert({
        [fkColumn]: parentId,
        file_path: path,
        file_name: file.name,
      });
      if (metaErr) throw metaErr;
      onChange?.();
    } catch (err) {
      setError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  }

  async function open(f) {
    setError('');
    const { data, error: signErr } = await supabase.storage
      .from('act-files')
      .createSignedUrl(f.file_path, 300);
    if (signErr) {
      setError(signErr.message);
      return;
    }
    window.open(data.signedUrl, '_blank', 'noopener');
  }

  async function remove(f) {
    if (!window.confirm(`Delete ${f.file_name}? This cannot be undone.`)) return;
    setBusy(true);
    setError('');
    try {
      const { error: rmErr } = await supabase.storage.from('act-files').remove([f.file_path]);
      if (rmErr) throw rmErr;
      const { error: metaErr } = await supabase.from(table).delete().eq('id', f.id);
      if (metaErr) throw metaErr;
      onChange?.();
    } catch (err) {
      setError(err.message ?? String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {(files ?? []).length === 0 && <p className="text-stone text-sm">No files.</p>}
      <ul className="space-y-1">
        {(files ?? []).map((f) => (
          <li key={f.id} className="flex items-center gap-3 text-sm">
            <button onClick={() => open(f)} className="underline text-ink text-left">
              {f.file_name}
            </button>
            {canDelete && (
              <button onClick={() => remove(f)} className="tc-label hover:text-error" disabled={busy}>
                Delete
              </button>
            )}
          </li>
        ))}
      </ul>
      {canUpload && (
        <label className="tc-btn-small mt-3 cursor-pointer inline-block">
          {busy ? 'Working…' : 'Upload file'}
          <input type="file" className="hidden" onChange={upload} disabled={busy} />
        </label>
      )}
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}
