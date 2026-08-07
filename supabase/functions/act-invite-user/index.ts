// act-invite-user — admin-only Edge Function: creates/updates the act_user_roles
// row and sends the Supabase Auth invite email.
//
// Clone of the existing invite-user (which is untouched), authorizing the caller
// as ehs_admin in act_user_roles instead. The service-role key is injected by
// Supabase at runtime and never appears in the repo or the browser. The invite
// email is delivered through the project's configured Auth SMTP (Resend).
//
// "Already registered" invitees are handled gracefully: they get the ACT role
// row, are linked immediately, and can sign in at ACT's login with a magic link.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const VALID_ROLES = ['ehs_admin', 'ehs_auditor', 'plant_ehs_rep'];

function corsHeaders(origin: string | null) {
  return {
    'Access-Control-Allow-Origin': origin ?? '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

function json(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(origin) },
  });
}

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json({ ok: false, message: 'method not allowed' }, 405, origin);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // --- authorize: the caller must be a signed-in ehs_admin (ACT role table) ---
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ ok: false, message: 'missing authorization' }, 401, origin);

  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData?.user) return json({ ok: false, message: 'invalid session' }, 401, origin);

  const { data: roleRow, error: roleErr } = await admin
    .from('act_user_roles')
    .select('role')
    .eq('user_id', userData.user.id)
    .eq('role', 'ehs_admin')
    .maybeSingle();
  if (roleErr) return json({ ok: false, message: 'authorization check failed' }, 500, origin);
  if (!roleRow) return json({ ok: false, message: 'not authorized' }, 403, origin);

  // --- input ---
  let body: { email?: string; role?: string; plant_id?: string | null; redirectTo?: string };
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, message: 'invalid body' }, 400, origin);
  }
  const email = (body.email ?? '').trim().toLowerCase();
  const role = (body.role ?? '').trim();
  const plantId = body.plant_id ? String(body.plant_id).trim() : null;
  if (!email) return json({ ok: false, message: 'email is required' }, 400, origin);
  if (!VALID_ROLES.includes(role)) return json({ ok: false, message: 'invalid role' }, 400, origin);
  if (role === 'plant_ehs_rep' && !plantId) {
    return json({ ok: false, message: 'a plant is required for a plant EHS rep' }, 400, origin);
  }

  // --- create or update the role row (constraints validate role/plant pairing) ---
  const { error: upsertErr } = await admin.from('act_user_roles').upsert(
    { email, role, plant_id: role === 'plant_ehs_rep' ? plantId : null },
    { onConflict: 'email' },
  );
  if (upsertErr) return json({ ok: false, message: `role row failed: ${upsertErr.message}` }, 400, origin);

  // --- send the invite (delivered via the configured Auth SMTP = Resend) ---
  const redirectTo = body.redirectTo || Deno.env.get('ACT_SITE_URL') || origin || undefined;
  const { error: inviteErr } = await admin.auth.admin.inviteUserByEmail(
    email,
    redirectTo ? { redirectTo } : undefined,
  );

  if (inviteErr) {
    const msg = (inviteErr.message ?? '').toLowerCase();
    const exists =
      (inviteErr as { status?: number }).status === 422 ||
      msg.includes('already') ||
      msg.includes('registered') ||
      msg.includes('exists');
    if (exists) {
      // Already-registered colleague: link the pending row to the existing auth
      // user right away so they show as Active, then done — they sign in at
      // ACT's login with a magic link, no invite email needed.
      const { data: linked } = await admin.rpc('act_admin_link_user', { p_email: email });
      return json(
        {
          ok: true,
          status: 'exists',
          linked: linked ?? false,
          message: 'This person already has an account; they can sign in at the ACT login page.',
        },
        200,
        origin,
      );
    }
    return json({ ok: false, message: inviteErr.message }, 400, origin);
  }

  return json({ ok: true, status: 'invited', message: `Invite emailed to ${email}.` }, 200, origin);
});
