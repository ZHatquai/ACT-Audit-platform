import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/AuthContext';
import { ErrorNote, SuccessNote, Field } from '../components/ui';
import Footer from '../components/Footer';

// Magic-link sign-in. Invite-only: anyone can receive a link (signups stay on
// project-wide), but without an act_user_roles row they land on Access Not
// Provisioned and read zero data.
export default function Login() {
  const { session, loading } = useAuth();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!loading && session) return <Navigate to="/" replace />;

  async function sendLink(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { error: err } = await supabase.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: { emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (err) setError(err.message);
    else setSent(true);
  }

  return (
    <div className="min-h-screen flex flex-col">
      <div className="flex-1 flex items-center justify-center px-4">
        <div className="w-full max-w-sm">
          <div className="flex items-center gap-3 mb-10">
            <span className="bg-ink text-chalk w-10 h-10 flex items-center justify-center font-medium text-xl">
              C
            </span>
            <span className="uppercase tracking-[0.12em] font-light">The Corporate</span>
          </div>
          <h1 className="tc-h1 mb-2">ACT</h1>
          <p className="tc-subhead mb-8">Audit &amp; CAPA Tracker</p>
          {sent ? (
            <div className="tc-card">
              <SuccessNote>Check your inbox — your sign-in link is on its way to {email}.</SuccessNote>
              <button className="tc-label underline mt-2" onClick={() => setSent(false)}>
                Use a different address
              </button>
            </div>
          ) : (
            <form onSubmit={sendLink} className="space-y-4">
              <Field label="Work email" required>
                <input
                  type="email"
                  className="tc-input"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@thecorporate.com"
                  required
                  autoFocus
                />
              </Field>
              <button type="submit" className="tc-btn-primary w-full" disabled={busy || !email.trim()}>
                {busy ? 'Sending…' : 'Send sign-in link'}
              </button>
              <ErrorNote>{error}</ErrorNote>
              <p className="text-xs text-stone">
                Invited employees only. You click the link in your email and you are in — no password.
              </p>
            </form>
          )}
        </div>
      </div>
      <Footer />
    </div>
  );
}
