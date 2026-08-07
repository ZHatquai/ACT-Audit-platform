// Date/format helpers. Brand voice: dates as "14 October 2025".
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${hh}:${mm}`;
}

export function todayISO() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function addDaysISO(iso, n) {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function isOverdue(dueIso) {
  if (!dueIso) return false;
  return String(dueIso).slice(0, 10) < todayISO();
}

export function daysOverdue(dueIso) {
  if (!dueIso) return 0;
  const due = new Date(`${String(dueIso).slice(0, 10)}T00:00:00`);
  const now = new Date(`${todayISO()}T00:00:00`);
  return Math.max(0, Math.round((now - due) / 86400000));
}

// Plant labels arrive as "TC-FAC-001 — Vietnam"; keep them short where needed.
export function plantShort(name) {
  if (!name) return '';
  const parts = String(name).split('—');
  return parts.length > 1 ? parts[1].trim() : name;
}
