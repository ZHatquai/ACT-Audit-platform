import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { supabase } from './supabase';

// Session + ACT role context. A signed-in user with no act_user_roles row gets
// profile === null and lands on Access Not Provisioned — that is the
// invite-only boundary (RLS enforces the same server-side).
const AuthContext = createContext({
  session: undefined,
  profile: undefined,
  plants: [],
  loading: true,
  signOut: () => {},
  refreshProfile: () => {},
});

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined);
  const [profile, setProfile] = useState(undefined);
  const [plants, setPlants] = useState([]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session ?? null));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s ?? null));
    return () => sub.subscription.unsubscribe();
  }, []);

  const loadProfile = useCallback(async (s) => {
    if (!s?.user) {
      setProfile(null);
      setPlants([]);
      return;
    }
    const { data: row } = await supabase
      .from('act_user_roles')
      .select('email, role, plant_id, user_id')
      .eq('user_id', s.user.id)
      .maybeSingle();
    setProfile(row ?? null);
    if (row) {
      const { data: plantRows } = await supabase.rpc('act_list_plants');
      setPlants(plantRows ?? []);
    } else {
      setPlants([]);
    }
  }, []);

  useEffect(() => {
    if (session === undefined) return;
    loadProfile(session);
  }, [session, loadProfile]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
  }, []);

  const refreshProfile = useCallback(() => loadProfile(session), [session, loadProfile]);

  const loading = session === undefined || (session !== null && profile === undefined);

  return (
    <AuthContext.Provider value={{ session, profile, plants, loading, signOut, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

export function usePlantName() {
  const { plants } = useAuth();
  return (plantId) => plants.find((p) => p.plant_id === plantId)?.plant_name ?? plantId ?? '—';
}

export function isAuditorRole(role) {
  return role === 'ehs_auditor' || role === 'ehs_admin';
}
