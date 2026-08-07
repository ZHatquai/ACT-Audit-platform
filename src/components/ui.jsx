// Shared UI atoms — The Corporate brand: square corners, hairline borders,
// status via text weight + restrained color, never decorative fills.
import {
  CAPA_STATUS_LABELS,
  AUDIT_STATUS_LABELS,
  ACTION_STATUS_LABELS,
  CLASSIFICATION_LABELS,
  PRIORITY_LABELS,
} from '../lib/config';

const STATUS_LABELS = {
  ...CAPA_STATUS_LABELS,
  ...AUDIT_STATUS_LABELS,
  ...ACTION_STATUS_LABELS,
  open: 'Open',
  approved: 'Approved',
  rejected: 'Rejected',
};

// One badge language everywhere: uppercase tracked label in a hairline box.
// Terminal/negative states get stronger treatment without breaking brand.
export function StatusBadge({ status }) {
  const label = STATUS_LABELS[status] ?? status;
  const solid = status === 'closed' || status === 'issued' || status === 'verified' || status === 'approved';
  const negative = status === 'cancelled' || status === 'rejected';
  return (
    <span
      className={`inline-block px-2 py-0.5 text-[10px] uppercase tracking-[0.14em] font-medium whitespace-nowrap border-hairline ${
        solid
          ? 'bg-ink text-chalk border-ink'
          : negative
            ? 'text-error border-error'
            : 'text-ink border-stone'
      }`}
    >
      {label}
    </span>
  );
}

export function PriorityBadge({ priority }) {
  return (
    <span
      className={`inline-block px-2 py-0.5 text-[10px] uppercase tracking-[0.14em] whitespace-nowrap border-hairline border-stone ${
        priority === 'high' ? 'font-medium bg-ink text-chalk border-ink' : 'text-ink'
      }`}
    >
      {PRIORITY_LABELS[priority] ?? priority}
    </span>
  );
}

export function ClassificationBadge({ classification }) {
  const label = CLASSIFICATION_LABELS[classification] ?? classification;
  const major = classification === 'major_nc';
  return (
    <span
      className={`inline-block px-2 py-0.5 text-[10px] uppercase tracking-[0.14em] whitespace-nowrap border-hairline ${
        major ? 'bg-ink text-chalk border-ink font-medium' : 'text-ink border-stone'
      }`}
    >
      {label}
    </span>
  );
}

export function OverdueFlag({ days }) {
  return (
    <span className="text-error text-[11px] uppercase tracking-[0.12em] font-medium whitespace-nowrap">
      Overdue{days ? ` ${days}d` : ''}
    </span>
  );
}

export function PageTitle({ kicker, title, children }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        {kicker && <p className="tc-subhead mb-1">{kicker}</p>}
        <h1 className="tc-h1">{title}</h1>
      </div>
      {children && <div className="flex items-center gap-3">{children}</div>}
    </div>
  );
}

export function EmptyState({ children }) {
  return (
    <div className="tc-card text-center py-10">
      <p className="text-stone text-sm">{children}</p>
    </div>
  );
}

export function Field({ label, children, required }) {
  return (
    <label className="block">
      <span className="tc-label block mb-1">
        {label}
        {required && ' *'}
      </span>
      {children}
    </label>
  );
}

export function ErrorNote({ children }) {
  if (!children) return null;
  return <p className="text-error text-sm my-2">{String(children)}</p>;
}

export function SuccessNote({ children }) {
  if (!children) return null;
  return <p className="text-success text-sm my-2">{String(children)}</p>;
}

export function Stat({ label, value, warn }) {
  return (
    <div className="tc-card-elevated">
      <p className="tc-label mb-1">{label}</p>
      <p className={`font-display text-3xl ${warn ? 'text-error' : 'text-ink'}`}>{value}</p>
    </div>
  );
}

export function Modal({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 bg-ink/40 flex items-start justify-center z-50 p-4 overflow-y-auto" onClick={onClose}>
      <div
        className="bg-white border-hairline border-stone max-w-lg w-full p-6 mt-16"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-4">
          <h2 className="tc-h3">{title}</h2>
          <button onClick={onClose} className="text-stone hover:text-ink text-xl leading-none">
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
