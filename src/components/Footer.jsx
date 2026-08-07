import { useState } from 'react';
import { DATA_NOTE } from '../lib/config';

// Permanent GDPR data note (spec Section 7): footer link on every screen,
// expanding in place to the confirmed statement.
export default function Footer() {
  const [open, setOpen] = useState(false);
  return (
    <footer className="border-t-hairline border-stone/35 bg-chalk">
      <div className="max-w-page mx-auto px-6 py-4">
        <button onClick={() => setOpen(!open)} className="tc-label underline cursor-pointer">
          Data protection note
        </button>
        {open && <p className="text-xs text-ink mt-2 max-w-2xl">{DATA_NOTE}</p>}
      </div>
    </footer>
  );
}
