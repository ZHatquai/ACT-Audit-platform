// act-daily — the daily 06:30 Europe/Berlin job.
//
// Invoked by pg_cron at 04:30 and 05:30 UTC (both slots, so one of them is
// 06:30 Berlin year-round); the function itself gates on Berlin local hour 6,
// so exactly one slot runs per day regardless of DST. Everything is idempotent
// via act_notification_log — a re-run sends nothing twice.
//
// What it sends (spec Section 9.8):
//  * plan-due reminders at −3 days  -> plant rep
//  * action-due reminders at −7 days -> plant rep
//  * effectiveness-check reminders at −7 days -> responsible auditor
//  * quiet-overdue rule: days 1–6 overdue send NOTHING (in-app flags + digest)
//  * at overdue +7 days: one bundled escalation per recipient
//    (responsible auditor + admin) listing newly escalated items

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const FROM_EMAIL = Deno.env.get('ACT_FROM_EMAIL') || 'ACT — Audit & CAPA Tracker <onboarding@resend.dev>';
const SITE_URL = (Deno.env.get('ACT_SITE_URL') || '').replace(/\/$/, '');

function berlinParts(): { date: string; hour: number; weekday: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hour12: false, weekday: 'short',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    hour: parseInt(get('hour'), 10) % 24,
    weekday: get('weekday'),
  };
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderEmail(title: string, blocks: string[], linkUrl: string, linkLabel: string) {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#F2F2F2;">
<div style="max-width:560px;margin:0 auto;padding:24px 16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#000000;">
  <div style="background:#000000;color:#F2F2F2;padding:12px 16px;letter-spacing:2px;font-size:11px;text-transform:uppercase;">The Corporate — ACT</div>
  <div style="background:#EAE4D5;border:1px solid #B6B09F;border-top:none;padding:24px 16px;">
    <h1 style="margin:0 0 16px 0;font-size:18px;font-weight:bold;">${esc(title)}</h1>
    ${blocks.map((b) => `<p style="margin:0 0 12px 0;">${b}</p>`).join('')}
    ${linkUrl ? `<p style="margin:16px 0 0 0;"><a href="${linkUrl}" style="color:#000000;text-decoration:underline;">${esc(linkLabel)}</a></p>` : ''}
  </div>
  <p style="font-size:11px;color:#B6B09F;margin:12px 0 0 0;">Automated notification from ACT, The Corporate's audit &amp; CAPA tracker. Do not reply to this email.</p>
</div>
</body></html>`;
}

async function sendEmail(to: string, subject: string, html: string): Promise<boolean> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${RESEND_API_KEY}` },
    body: JSON.stringify({ from: FROM_EMAIL, to: [to], subject, html }),
  });
  if (!res.ok) console.error(`resend failed for ${to}: ${res.status} ${await res.text()}`);
  return res.ok;
}

async function alreadySent(db: SupabaseClient, kind: string, entityId: string | null, to: string): Promise<boolean> {
  let q = db.from('act_notification_log').select('id').eq('kind', kind).eq('recipient_email', to);
  q = entityId === null ? q.is('entity_id', null) : q.eq('entity_id', entityId);
  const { data } = await q.limit(1);
  return !!(data && data.length > 0);
}

async function logSend(db: SupabaseClient, kind: string, entityId: string | null, to: string) {
  const { error } = await db.from('act_notification_log').insert({ kind, entity_id: entityId, recipient_email: to });
  // 23505 = a concurrent run already logged this send — benign (UNIQUE backstop)
  if (error && error.code !== '23505') console.error(`log insert failed: ${error.message}`);
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  if (!RESEND_API_KEY) return new Response(JSON.stringify({ ok: false, message: 'RESEND_API_KEY not set' }), { status: 500 });

  let force = false;
  try {
    const body = await req.json();
    force = body?.force === true;
  } catch { /* no body is fine */ }

  const now = berlinParts();
  if (!force && now.hour !== 6) {
    return new Response(JSON.stringify({ ok: true, skipped: `Berlin hour is ${now.hour}, not 06` }), { status: 200 });
  }

  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const today = now.date;

  // Role lookups
  const { data: roles } = await db.from('act_user_roles').select('email, role, plant_id, user_id');
  const reps = (plant: string) => (roles ?? []).filter((r) => r.role === 'plant_ehs_rep' && r.plant_id === plant).map((r) => r.email);
  const auditors = (roles ?? []).filter((r) => r.role === 'ehs_auditor').map((r) => r.email);
  const admins = (roles ?? []).filter((r) => r.role === 'ehs_admin').map((r) => r.email);
  const responsible = (uid: string | null) => {
    if (uid) {
      const row = (roles ?? []).find((r) => r.user_id === uid);
      if (row) return [row.email];
    }
    return auditors;
  };

  let sent = 0;

  // --- 1. plan-due reminders (−3 days) -> rep ---
  const { data: planDue } = await db.from('act_capas').select('id, capa_code, title, plant_id, plan_due_date')
    .eq('status', 'awaiting_plan').eq('plan_due_date', addDays(today, 3));
  for (const c of planDue ?? []) {
    const kind = `plan_due_reminder:${c.plan_due_date}`;
    for (const to of reps(c.plant_id)) {
      if (await alreadySent(db, kind, c.id, to)) continue;
      if (await sendEmail(to, `${c.capa_code} — action plan due in 3 days`,
        renderEmail(`${c.capa_code} — plan due ${c.plan_due_date}`,
          [`The action plan for ${esc(c.capa_code)} — ${esc(c.title)} is due by <strong>${c.plan_due_date}</strong>.`],
          `${SITE_URL}/capas/${c.id}`, 'Draft the plan in ACT'))) {
        await logSend(db, kind, c.id, to); sent++;
      }
    }
  }

  // --- 2. action-due reminders (−7 days) -> rep ---
  const { data: actionsDue } = await db.from('act_actions').select('id, action_no, description, due_date, capa_id')
    .eq('status', 'in_progress').eq('due_date', addDays(today, 7));
  for (const a of actionsDue ?? []) {
    const { data: capa } = await db.from('act_capas').select('id, capa_code, plant_id').eq('id', a.capa_id).maybeSingle();
    if (!capa) continue;
    const kind = `action_due_reminder:${a.due_date}`;
    for (const to of reps(capa.plant_id)) {
      if (await alreadySent(db, kind, a.id, to)) continue;
      if (await sendEmail(to, `${capa.capa_code} — action ${a.action_no} due in 7 days`,
        renderEmail(`${capa.capa_code} — action due ${a.due_date}`,
          [`Action ${a.action_no} (${esc(a.description)}) is due by <strong>${a.due_date}</strong>.`],
          `${SITE_URL}/capas/${capa.id}`, 'Open the CAPA in ACT'))) {
        await logSend(db, kind, a.id, to); sent++;
      }
    }
  }

  // --- 3. effectiveness-check reminders (−7 days) -> responsible auditor ---
  const { data: checksDue } = await db.from('act_capas').select('id, capa_code, title, plant_id, effectiveness_check_date, responsible_auditor')
    .eq('status', 'effectiveness_check').eq('effectiveness_check_date', addDays(today, 7));
  for (const c of checksDue ?? []) {
    const kind = `effectiveness_reminder:${c.effectiveness_check_date}`;
    for (const to of responsible(c.responsible_auditor)) {
      if (await alreadySent(db, kind, c.id, to)) continue;
      if (await sendEmail(to, `${c.capa_code} — effectiveness check due in 7 days`,
        renderEmail(`${c.capa_code} — effectiveness check ${c.effectiveness_check_date}`,
          [`The effectiveness check for ${esc(c.capa_code)} — ${esc(c.title)} (${esc(c.plant_id)}) is due by <strong>${c.effectiveness_check_date}</strong>.`],
          `${SITE_URL}/capas/${c.id}`, 'Open the CAPA in ACT'))) {
        await logSend(db, kind, c.id, to); sent++;
      }
    }
  }

  // --- 4. overdue +7 escalation, bundled per recipient ---
  // Days 1–6 overdue stay silent by design (in-app flags + weekly digest).
  type Item = { id: string; kind: string; label: string; link: string; recipients: string[] };
  const items: Item[] = [];

  const { data: overdueActions } = await db.from('act_actions').select('id, action_no, description, due_date, capa_id')
    .eq('status', 'in_progress').lte('due_date', addDays(today, -7));
  for (const a of overdueActions ?? []) {
    const { data: capa } = await db.from('act_capas').select('id, capa_code, plant_id, responsible_auditor').eq('id', a.capa_id).maybeSingle();
    if (!capa) continue;
    items.push({
      id: a.id,
      kind: `escalation_action:${a.due_date}`,
      label: `${capa.capa_code} action ${a.action_no} (${capa.plant_id}) — due ${a.due_date}: ${a.description}`,
      link: `${SITE_URL}/capas/${capa.id}`,
      recipients: [...new Set([...responsible(capa.responsible_auditor), ...admins])],
    });
  }

  const { data: overduePlans } = await db.from('act_capas').select('id, capa_code, title, plant_id, plan_due_date, responsible_auditor')
    .eq('status', 'awaiting_plan').lte('plan_due_date', addDays(today, -7));
  for (const c of overduePlans ?? []) {
    items.push({
      id: c.id,
      kind: `escalation_plan:${c.plan_due_date}`,
      label: `${c.capa_code} (${c.plant_id}) — plan due ${c.plan_due_date}, still awaiting a plan: ${c.title}`,
      link: `${SITE_URL}/capas/${c.id}`,
      recipients: [...new Set([...responsible(c.responsible_auditor), ...admins])],
    });
  }

  // bundle: recipient -> fresh items
  const bundles = new Map<string, Item[]>();
  for (const item of items) {
    for (const to of item.recipients) {
      if (await alreadySent(db, item.kind, item.id, to)) continue;
      if (!bundles.has(to)) bundles.set(to, []);
      bundles.get(to)!.push(item);
    }
  }
  for (const [to, list] of bundles) {
    const ok = await sendEmail(to, `ACT escalation — ${list.length} item${list.length === 1 ? '' : 's'} 7+ days overdue`,
      renderEmail('Overdue escalation', [
        'These items crossed 7 days overdue:',
        list.map((i) => `&bull; ${esc(i.label)}`).join('<br>'),
      ], `${SITE_URL}/review`, 'Open the review queue in ACT'));
    if (ok) {
      for (const i of list) await logSend(db, i.kind, i.id, to);
      sent++;
    }
  }

  return new Response(JSON.stringify({ ok: true, date: today, sent }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
});
