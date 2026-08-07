import { createClient } from '@supabase/supabase-js';

// Anon key only — RLS is the boundary. Values come from Netlify env vars
// (VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY); never hardcoded.
const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  // Surfaced in the console instead of a white screen when env vars are missing.
  console.error('Supabase environment variables are missing: set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.');
}

export const supabase = createClient(url ?? '', anonKey ?? '');
