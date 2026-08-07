import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth, isAuditorRole } from './lib/AuthContext';
import Shell from './components/Shell';
import Login from './views/Login';
import NotProvisioned from './views/NotProvisioned';
import PlantDashboard from './views/PlantDashboard';
import AuditProgram from './views/AuditProgram';
import AuditDetail from './views/AuditDetail';
import ReviewQueue from './views/ReviewQueue';
import CapaRegister from './views/CapaRegister';
import CapaDetail from './views/CapaDetail';
import NewCapa from './views/NewCapa';
import Scorecards from './views/Scorecards';
import ManagementReview from './views/ManagementReview';
import Users from './views/Users';
import MasterData from './views/MasterData';
import ChangeLog from './views/ChangeLog';

// Role-aware landing: rep -> Plant Dashboard; auditor/admin -> Review Queue.
function Home() {
  const { profile } = useAuth();
  if (!profile) return null;
  return <Navigate to={isAuditorRole(profile.role) ? '/review' : '/dashboard'} replace />;
}

function RequireRole({ check, children }) {
  const { profile } = useAuth();
  if (!profile || !check(profile.role)) return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/not-provisioned" element={<NotProvisioned />} />
      <Route element={<Shell />}>
        <Route path="/" element={<Home />} />
        <Route
          path="/dashboard"
          element={
            <RequireRole check={(r) => r === 'plant_ehs_rep'}>
              <PlantDashboard />
            </RequireRole>
          }
        />
        <Route path="/audits" element={<AuditProgram />} />
        <Route path="/audits/:id" element={<AuditDetail />} />
        <Route
          path="/review"
          element={
            <RequireRole check={isAuditorRole}>
              <ReviewQueue />
            </RequireRole>
          }
        />
        <Route path="/capas" element={<CapaRegister />} />
        <Route path="/capas/new" element={<NewCapa />} />
        <Route path="/capas/:id" element={<CapaDetail />} />
        <Route
          path="/scorecards"
          element={
            <RequireRole check={isAuditorRole}>
              <Scorecards />
            </RequireRole>
          }
        />
        <Route
          path="/management-review"
          element={
            <RequireRole check={isAuditorRole}>
              <ManagementReview />
            </RequireRole>
          }
        />
        <Route
          path="/users"
          element={
            <RequireRole check={(r) => r === 'ehs_admin'}>
              <Users />
            </RequireRole>
          }
        />
        <Route
          path="/master-data"
          element={
            <RequireRole check={(r) => r === 'ehs_admin'}>
              <MasterData />
            </RequireRole>
          }
        />
        <Route
          path="/change-log"
          element={
            <RequireRole check={isAuditorRole}>
              <ChangeLog />
            </RequireRole>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
