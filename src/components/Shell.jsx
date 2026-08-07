import { NavLink, Outlet, Navigate, useLocation } from 'react-router-dom';
import { useAuth, isAuditorRole } from '../lib/AuthContext';
import Footer from './Footer';

const REP_NAV = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/audits', label: 'Audits' },
  { to: '/capas', label: 'CAPAs' },
  { to: '/capas/new', label: 'New CAPA' },
];

const AUDITOR_NAV = [
  { to: '/review', label: 'Review Queue' },
  { to: '/audits', label: 'Audit Program' },
  { to: '/capas', label: 'CAPA Register' },
  { to: '/scorecards', label: 'Scorecards' },
  { to: '/management-review', label: 'Management Review' },
];

const ADMIN_NAV = [
  ...AUDITOR_NAV,
  { to: '/users', label: 'Users' },
  { to: '/master-data', label: 'Master Data' },
  { to: '/change-log', label: 'Change Log' },
];

export default function Shell() {
  const { session, profile, loading, signOut } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="tc-label">Loading…</p>
      </div>
    );
  }
  if (session === null) return <Navigate to="/login" replace state={{ from: location }} />;
  if (profile === null) return <Navigate to="/not-provisioned" replace />;

  const nav =
    profile.role === 'ehs_admin' ? ADMIN_NAV : profile.role === 'ehs_auditor' ? AUDITOR_NAV : REP_NAV;

  return (
    <div className="min-h-screen flex flex-col">
      <header className="bg-ink text-chalk">
        <div className="max-w-page mx-auto px-6 py-4 flex flex-wrap items-center gap-x-8 gap-y-2">
          <div className="flex items-center gap-3 no-underline">
            <span className="bg-chalk text-ink w-8 h-8 flex items-center justify-center font-medium text-lg leading-none">
              C
            </span>
            <span className="uppercase tracking-[0.12em] font-light text-sm">
              The Corporate <span className="font-medium">· ACT</span>
            </span>
          </div>
          <nav className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs uppercase tracking-[0.1em]">
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/capas' || item.to === '/audits'}
                className={({ isActive }) =>
                  `no-underline py-1 border-b ${
                    isActive
                      ? 'text-chalk border-chalk font-medium'
                      : 'text-stone border-transparent hover:text-chalk'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-4 text-xs">
            <span className="text-stone">{profile.email}</span>
            <button onClick={signOut} className="uppercase tracking-[0.1em] text-stone hover:text-chalk">
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="flex-1 w-full max-w-page mx-auto px-6 py-10">
        <Outlet />
      </main>
      <Footer />
    </div>
  );
}
