import { Navigate } from 'react-router-dom';
import { useAuth } from '../lib/AuthContext';
import Footer from '../components/Footer';

// Dead-end for authenticated users without an act_user_roles row.
export default function NotProvisioned() {
  const { session, profile, loading, signOut } = useAuth();

  if (loading) return null;
  if (session === null) return <Navigate to="/login" replace />;
  if (profile) return <Navigate to="/" replace />;

  return (
    <div className="min-h-screen flex flex-col">
      <div className="flex-1 flex items-center justify-center px-4">
        <div className="max-w-md text-center">
          <h1 className="tc-h2 mb-4">Access not provisioned</h1>
          <p className="mb-6">
            You are signed in as {session.user?.email}, but this account has no role in ACT. Contact
            the EHS Admin to be added.
          </p>
          <button onClick={signOut} className="tc-btn-secondary">
            Sign out
          </button>
        </div>
      </div>
      <Footer />
    </div>
  );
}
