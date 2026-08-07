// act-digest — the Monday 07:00 Europe/Berlin per-user digest.
//
// Invoked by pg_cron at 05:00 and 06:00 UTC on Mondays (both slots so one is
// 07:00 Berlin year-round); gates internally on Berlin local time Monday 07.
// One digest per user, covering only their items. An empty digest is not sent.
// Idempotent per ISO week via act_notification_log.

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

function isoWeekKey(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const year = d.getUTCFullYear();
  const jan1 = new Date(Date.UTC(year, 0, 1));
  const week = Math.ceil(((d.getTime() - jan1.getTime()) / 86400000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function section(title: string, rows: string[]): string {
  if (rows.length === 0) return '';
  return `<p style="margin:16px 0 4px 0;font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#6b6553;">${esc(title)}</p>
<p style="margin:0 0 8px 0;">${rows.map(esc).join('<br>')}</p>`;
}

function renderDigest(title: string, sections: string[]): string {
  return `<!doctype html><html><body style="margin:0;padding:0;background:#F2F2F2;">
<div style="max-width:560px;margin:0 auto;padding:24px 16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#000000;">
  <div style="background:#000000;color:#F2F2F2;padding:12px 16px;letter-spacing:2px;font-size:11px;text-transform:uppercase;">The Corporate — ACT</div>
  <div style="background:#EAE4D5;border:1px solid #B6B09F;border-top:none;padding:24px 16px;">
    <h1 style="margin:0 0 8px 0;font-size:18px;font-weight:bold;">${esc(title)}</h1>
    ${sections.join('')}
    <p style="margin:16px 0 0 0;"><a href="${SITE_URL}" style="color:#000000;text-decoration:underline;">Open ACT</a></p>
  </div>
  <p style="font-size:11px;color:#B6B09F;margin:12px 0 0 0;">Weekly digest from ACT, The Corporate's audit &amp; CAPA tracker. Do not reply to this email.</p>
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

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  if (!RESEND_API_KEY) return new Response(JSON.stringify({ ok: false, message: 'RESEND_API_KEY not set' }), { status: 500 });

  let force = false;
  try {
    const body = await req.json();
    force = body?.force === true;
  } catch { /* no body is fine */ }

  const now = berlinParts();
  if (!force && (now.weekday !== 'Mon' || now.hour !== 7)) {
    return new Response(JSON.stringify({ ok: true, skipped: `Berlin time is ${now.weekday} ${now.hour}h, not Mon 07h` }), { status: 200 });
  }

  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const today = now.date;
  const weekKind = `digest:${isoWeekKey(today)}`;

  // Load everything once — 8 users, hundreds of rows at most.
  const { data: roles } = await db.from('act_user_roles').select('email, role, plant_id, user_id');
  const { data: capas } = await db.from('act_capas').select('*').neq('status', 'closed');
  const { data: actions } = await db.from('act_actions').select('*').in('status', ['in_progress', 'done']);
  const { data: extensions } = await db.from('act_extension_requests').select('*').eq('status', 'open');
  const { data: audits } = await db.from('act_audits').select('*').in('status', ['planned', 'in_progress']);

  const capaById = new Map((capas ?? []).map((c) => [c.id, c]));
  const openActions = (actions ?? []).filter((a) => capaById.has(a.capa_id));
  const openExtensions = (extensions ?? []).filter((e) => openActions.some((a) => a.id === e.action_id) ||
    (capas ?? []).some((c) => openActions.some((a) => a.id === e.action_id && a.capa_id === c.id)));

  const overdueActions = openActions.filter((a) => a.status === 'in_progress' && a.due_date < today);
  const overduePlans = (capas ?? []).filter((c) => c.status === 'awaiting_plan' && c.plan_due_date && c.plan_due_date < today);
  const doneAwaitingVerify = openActions.filter((a) => a.status === 'done');
  const plansSubmitted = (capas ?? []).filter((c) => c.status === 'plan_submitted');
  const checks = (capas ?? []).filter((c) => c.status === 'effectiveness_check' && c.effectiveness_check_date && c.effectiveness_check_date <= addDays(today, 30));

  const capaLabel = (c: { capa_code: string; plant_id: string; title: string }) => `${c.capa_code} (${c.plant_id}) — ${c.title}`;
  const actionLabel = (a: { capa_id: string; action_no: number; description: string; due_date: string }) => {
    const c = capaById.get(a.capa_id);
    return `${c?.capa_code ?? '?'} action ${a.action_no} — due ${a.due_date}: ${a.description}`;
  };

  let sent = 0;
  let skipped = 0;

  for (const user of roles ?? []) {
    const sections: string[] = [];

    if (user.role === 'plant_ehs_rep' && user.plant_id) {
      const mine = (c: { plant_id: string }) => c.plant_id === user.plant_id;
      const myCapaIds = new Set((capas ?? []).filter(mine).map((c) => c.id));
      const myActions = openActions.filter((a) => myCapaIds.has(a.capa_id));

      sections.push(section('Overdue', [
        ...overduePlans.filter(mine).map((c) => `${c.capa_code} — plan was due ${c.plan_due_date}`),
        ...overdueActions.filter((a) => myCapaIds.has(a.capa_id)).map(actionLabel),
      ]));
      sections.push(section('Actions due in the next 14 days',
        myActions.filter((a) => a.status === 'in_progress' && a.due_date >= today && a.due_date <= addDays(today, 14)).map(actionLabel)));
      sections.push(section('Waiting on the auditor', [
        ...plansSubmitted.filter(mine).map((c) => `${c.capa_code} — plan submitted`),
        ...doneAwaitingVerify.filter((a) => myCapaIds.has(a.capa_id)).map((a) => `${capaById.get(a.capa_id)?.capa_code} action ${a.action_no} — done, awaiting verification`),
        ...openExtensions.filter((e) => myActions.some((a) => a.id === e.action_id)).map((e) => {
          const a = myActions.find((x) => x.id === e.action_id)!;
          return `${capaById.get(a.capa_id)?.capa_code} action ${a.action_no} — extension requested to ${e.proposed_due_date}`;
        }),
      ]));
      sections.push(section('Audits in the next 60 days',
        (audits ?? []).filter((a) => mine(a) && a.scheduled_start >= today && a.scheduled_start <= addDays(today, 60))
          .map((a) => `${a.audit_code} — ${a.audit_type} audit from ${a.scheduled_start}`)));
    } else if (user.role === 'ehs_auditor') {
      const mineOrUnassigned = (c: { responsible_auditor: string | null }) =>
        c.responsible_auditor === user.user_id || c.responsible_auditor === null;
      sections.push(section('Plans awaiting your approval', plansSubmitted.filter(mineOrUnassigned).map(capaLabel)));
      sections.push(section('Actions awaiting your verification',
        doneAwaitingVerify.filter((a) => mineOrUnassigned(capaById.get(a.capa_id)!)).map(actionLabel)));
      sections.push(section('Open extension requests',
        openExtensions.filter((e) => {
          const a = openActions.find((x) => x.id === e.action_id);
          return a && mineOrUnassigned(capaById.get(a.capa_id)!);
        }).map((e) => {
          const a = openActions.find((x) => x.id === e.action_id)!;
          return `${capaById.get(a.capa_id)?.capa_code} action ${a.action_no} — ${e.old_due_date} to ${e.proposed_due_date}`;
        })));
      sections.push(section('Effectiveness checks due in 30 days',
        checks.filter(mineOrUnassigned).map((c) => `${capaLabel(c)} — check ${c.effectiveness_check_date}`)));
      sections.push(section('Overdue across plants',
        [...overduePlans.map((c) => `${c.capa_code} (${c.plant_id}) — plan was due ${c.plan_due_date}`),
         ...overdueActions.map(actionLabel)]));
    } else if (user.role === 'ehs_admin') {
      const plants = [...new Set((capas ?? []).map((c) => c.plant_id))].sort();
      sections.push(section('Open CAPAs per plant',
        plants.map((p) => `${p}: ${(capas ?? []).filter((c) => c.plant_id === p).length} open`)));
      sections.push(section('Overdue per plant',
        plants.map((p) => {
          const po = overduePlans.filter((c) => c.plant_id === p).length +
            overdueActions.filter((a) => capaById.get(a.capa_id)?.plant_id === p).length;
          return `${p}: ${po} overdue item${po === 1 ? '' : 's'}`;
        }).filter((s) => !s.includes(': 0 '))));
      sections.push(section('Escalated (7+ days overdue)', [
        ...overduePlans.filter((c) => c.plan_due_date! <= addDays(today, -7)).map((c) => `${c.capa_code} (${c.plant_id}) — plan was due ${c.plan_due_date}`),
        ...overdueActions.filter((a) => a.due_date <= addDays(today, -7)).map(actionLabel),
      ]));
      sections.push(section('Waiting on auditors', [
        ...plansSubmitted.map(capaLabel),
        ...doneAwaitingVerify.map((a) => `${capaById.get(a.capa_id)?.capa_code} action ${a.action_no} — awaiting verification`),
      ]));
    }

    const content = sections.filter(Boolean);
    if (content.length === 0) { skipped++; continue; } // empty digest is not sent

    const { data: existing } = await db.from('act_notification_log').select('id')
      .eq('kind', weekKind).eq('recipient_email', user.email).limit(1);
    if (existing && existing.length > 0) { skipped++; continue; }

    if (await sendEmail(user.email, `ACT weekly digest — ${today}`, renderDigest('Your week in ACT', content))) {
      const { error: logErr } = await db.from('act_notification_log')
        .insert({ kind: weekKind, entity_id: null, recipient_email: user.email });
      if (logErr && logErr.code !== '23505') console.error(`log insert failed: ${logErr.message}`);
      sent++;
    }
  }

  return new Response(JSON.stringify({ ok: true, date: today, sent, skipped }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
});
