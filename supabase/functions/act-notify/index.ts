// act-notify — instant notification router for ACT workflow events.
//
// The frontend invokes this immediately after a triggering workflow RPC
// succeeds, passing { kind, entity_id }. This function NEVER trusts the
// caller's claim: it re-verifies the event server-side (service role), routes
// per the spec's notification matrix, and records every send in
// act_notification_log — a repeated invoke for the same event does not send
// twice. One purpose per email: reference code in the subject, one-line
// summary, the relevant comment or dates, one deep link.
//
// Keys: RESEND_API_KEY is a Supabase Edge Function secret. The service-role
// key is injected by Supabase at runtime. Nothing here reaches the browser.

import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY') ?? '';
const FROM_EMAIL = Deno.env.get('ACT_FROM_EMAIL') || 'ACT — Audit & CAPA Tracker <onboarding@resend.dev>';
const SITE_URL = (Deno.env.get('ACT_SITE_URL') || '').replace(/\/$/, '');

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

// ---------------------------------------------------------------------------
// Email rendering — The Corporate brand, email-safe subset
// ---------------------------------------------------------------------------
function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderEmail(title: string, lines: string[], linkUrl: string, linkLabel: string) {
  const body = lines.map((l) => `<p style="margin:0 0 12px 0;">${l}</p>`).join('');
  return `<!doctype html><html><body style="margin:0;padding:0;background:#F2F2F2;">
<div style="max-width:560px;margin:0 auto;padding:24px 16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#000000;">
  <div style="background:#000000;color:#F2F2F2;padding:12px 16px;letter-spacing:2px;font-size:11px;text-transform:uppercase;">The Corporate — ACT</div>
  <div style="background:#EAE4D5;border:1px solid #B6B09F;border-top:none;padding:24px 16px;">
    <h1 style="margin:0 0 16px 0;font-size:18px;font-weight:bold;">${esc(title)}</h1>
    ${body}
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
  if (!res.ok) {
    console.error(`resend failed for ${to}: ${res.status} ${await res.text()}`);
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Recipient resolution
// ---------------------------------------------------------------------------
async function repEmails(db: SupabaseClient, plantId: string): Promise<string[]> {
  const { data } = await db.from('act_user_roles').select('email').eq('role', 'plant_ehs_rep').eq('plant_id', plantId);
  return (data ?? []).map((r) => r.email);
}

async function auditorEmails(db: SupabaseClient): Promise<string[]> {
  const { data } = await db.from('act_user_roles').select('email').eq('role', 'ehs_auditor');
  return (data ?? []).map((r) => r.email);
}

// The CAPA's single responsible auditor; both auditors while unassigned.
async function responsibleEmails(db: SupabaseClient, capa: { responsible_auditor: string | null }): Promise<string[]> {
  if (capa.responsible_auditor) {
    const { data } = await db.from('act_user_roles').select('email').eq('user_id', capa.responsible_auditor).limit(1);
    if (data && data.length > 0) return [data[0].email];
  }
  return auditorEmails(db);
}

async function roleOf(db: SupabaseClient, userId: string | null): Promise<{ role: string; plant_id: string | null; email: string } | null> {
  if (!userId) return null;
  const { data } = await db.from('act_user_roles').select('role, plant_id, email').eq('user_id', userId).limit(1);
  return data && data.length > 0 ? data[0] : null;
}

// ---------------------------------------------------------------------------
Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders(origin) });
  if (req.method !== 'POST') return json({ ok: false, message: 'method not allowed' }, 405, origin);
  if (!RESEND_API_KEY) return json({ ok: false, message: 'RESEND_API_KEY secret is not set' }, 500, origin);

  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // Caller must be a signed-in ACT member (any role).
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ ok: false, message: 'missing authorization' }, 401, origin);
  const { data: userData, error: userErr } = await db.auth.getUser(token);
  if (userErr || !userData?.user) return json({ ok: false, message: 'invalid session' }, 401, origin);
  const caller = await roleOf(db, userData.user.id);
  if (!caller) return json({ ok: false, message: 'not authorized' }, 403, origin);

  let body: { kind?: string; entity_id?: string };
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, message: 'invalid body' }, 400, origin);
  }
  const kind = body.kind ?? '';
  const entityId = body.entity_id ?? '';
  if (!kind || !entityId) return json({ ok: false, message: 'kind and entity_id are required' }, 400, origin);

  const site = SITE_URL || origin || '';
  const capaLink = (id: string) => `${site}/capas/${id}`;

  // Each handler re-verifies the event and returns sends to perform.
  // dedupeKind is what lands in act_notification_log.kind. Repeatable events
  // carry an occurrence discriminator (the row's updated_at / reopen_count),
  // so a duplicate invoke collides in the log while a legitimate repeat is a
  // distinct kind. The log has a UNIQUE index on (kind, entity, recipient).
  let sends: { to: string; subject: string; html: string }[] = [];
  let dedupeKind = kind;
  let logEntityId = entityId;

  const fmt = (d: string | null) => (d ? d : '—');

  if (kind === 'audit_issued') {
    const { data: audit } = await db.from('act_audits').select('*').eq('id', entityId).maybeSingle();
    if (!audit || audit.status !== 'issued') return json({ ok: false, message: 'event not verified' }, 409, origin);
    const { data: findings } = await db.from('act_findings').select('id, finding_no, classification, title').eq('audit_id', entityId);
    const findingIds = (findings ?? []).map((f) => f.id);
    const { data: capas } = findingIds.length
      ? await db.from('act_capas').select('id, capa_code, title, priority, plan_due_date, finding_id').in('finding_id', findingIds)
      : { data: [] };
    const recommendations = (findings ?? []).filter((f) => f.classification === 'recommendation');
    const capaList = capas ?? [];
    const lines = [
      `Audit ${esc(audit.audit_code)} (${esc(audit.plant_id)}) has been issued.`,
      capaList.length
        ? `New CAPAs — action plans are due by <strong>${fmt(capaList[0].plan_due_date)}</strong>:<br>` +
          capaList.map((c) => `&bull; ${esc(c.capa_code)} — ${esc(c.title)} (${esc(c.priority)})`).join('<br>')
        : 'No CAPAs were raised by this audit.',
    ];
    if (recommendations.length) {
      lines.push('Recommendations (no action required):<br>' + recommendations.map((r) => `&bull; ${esc(r.title)}`).join('<br>'));
    }
    sends = (await repEmails(db, audit.plant_id)).map((to) => ({
      to,
      subject: `${audit.audit_code} — audit issued, ${capaList.length} CAPA${capaList.length === 1 ? '' : 's'}`,
      html: renderEmail(`Audit ${audit.audit_code} issued`, lines, `${site}/audits/${entityId}`, 'Open the audit in ACT'),
    }));
  } else if (kind === 'capa_assigned' || kind === 'capa_raised') {
    const { data: capa } = await db.from('act_capas').select('*').eq('id', entityId).maybeSingle();
    if (!capa || capa.finding_id !== null || capa.entry_mode !== 'assigned') {
      return json({ ok: false, message: 'event not verified' }, 409, origin);
    }
    const creator = await roleOf(db, capa.created_by);
    const creatorIsRep = creator?.role === 'plant_ehs_rep';
    if (kind === 'capa_raised') {
      // rep-created standalone CAPA: both auditors until first touch assigns
      if (!creatorIsRep) return json({ ok: false, message: 'event not verified' }, 409, origin);
      const lines = [
        `${esc(capa.capa_code)} — ${esc(capa.title)} was raised by the ${esc(capa.plant_id)} EHS representative (source: ${esc(capa.source)}, priority ${esc(capa.priority)}).`,
        'It has no responsible auditor yet — the first auditor to open it takes it.',
      ];
      sends = (await auditorEmails(db)).map((to) => ({
        to,
        subject: `${capa.capa_code} — new CAPA raised by ${capa.plant_id}`,
        html: renderEmail(`${capa.capa_code} raised`, lines, capaLink(entityId), 'Open the CAPA in ACT'),
      }));
    } else {
      if (creatorIsRep) return json({ ok: false, message: 'event not verified' }, 409, origin);
      const lines = [
        `${esc(capa.capa_code)} — ${esc(capa.title)} was assigned to ${esc(capa.plant_id)} (source: ${esc(capa.source)}, priority ${esc(capa.priority)}).`,
        `The action plan is due by <strong>${fmt(capa.plan_due_date)}</strong>.`,
      ];
      sends = (await repEmails(db, capa.plant_id)).map((to) => ({
        to,
        subject: `${capa.capa_code} — new CAPA assigned`,
        html: renderEmail(`${capa.capa_code} assigned`, lines, capaLink(entityId), 'Open the CAPA in ACT'),
      }));
    }
  } else if (kind === 'plan_submitted' || kind === 'plan_returned' || kind === 'plan_approved' || kind === 'capa_reopened') {
    const { data: capa } = await db.from('act_capas').select('*').eq('id', entityId).maybeSingle();
    if (!capa) return json({ ok: false, message: 'event not verified' }, 409, origin);
    if (kind === 'plan_submitted') {
      if (capa.status !== 'plan_submitted') return json({ ok: false, message: 'event not verified' }, 409, origin);
      dedupeKind = `plan_submitted:${capa.updated_at}`;
      sends = (await responsibleEmails(db, capa)).map((to) => ({
        to,
        subject: `${capa.capa_code} — plan submitted for approval`,
        html: renderEmail(`${capa.capa_code} — plan submitted`, [
          `${esc(capa.plant_id)} submitted the action plan for ${esc(capa.capa_code)} — ${esc(capa.title)}.`,
          'It is waiting in your review queue.',
        ], capaLink(entityId), 'Review the plan in ACT'),
      }));
    } else if (kind === 'plan_returned') {
      if (capa.status !== 'awaiting_plan') return json({ ok: false, message: 'event not verified' }, 409, origin);
      dedupeKind = `plan_returned:${capa.updated_at}`;
      const { data: comments } = await db.from('act_comments').select('body, created_at').eq('capa_id', entityId)
        .like('body', 'Plan returned:%').order('created_at', { ascending: false }).limit(1);
      const reason = comments && comments.length ? comments[0].body.replace(/^Plan returned:\s*/, '') : '';
      sends = (await repEmails(db, capa.plant_id)).map((to) => ({
        to,
        subject: `${capa.capa_code} — plan returned`,
        html: renderEmail(`${capa.capa_code} — plan returned`, [
          `The action plan for ${esc(capa.capa_code)} — ${esc(capa.title)} was returned for rework.`,
          reason ? `Auditor's comment: <em>${esc(reason)}</em>` : '',
          `Plan due date: <strong>${fmt(capa.plan_due_date)}</strong>.`,
        ].filter(Boolean), capaLink(entityId), 'Rework the plan in ACT'),
      }));
    } else if (kind === 'plan_approved') {
      if (capa.status !== 'in_progress') return json({ ok: false, message: 'event not verified' }, 409, origin);
      dedupeKind = `plan_approved:${capa.updated_at}`;
      sends = (await repEmails(db, capa.plant_id)).map((to) => ({
        to,
        subject: `${capa.capa_code} — plan approved`,
        html: renderEmail(`${capa.capa_code} — plan approved`, [
          `The action plan for ${esc(capa.capa_code)} — ${esc(capa.title)} was approved. The plan is now locked and all actions are in progress.`,
          'From here: update progress notes, upload evidence, and mark actions done. Due-date changes go through extension requests.',
        ], capaLink(entityId), 'Open the CAPA in ACT'),
      }));
    } else {
      // capa_reopened
      if (capa.status !== 'awaiting_plan' || capa.effectiveness_result !== 'failed') {
        return json({ ok: false, message: 'event not verified' }, 409, origin);
      }
      dedupeKind = `capa_reopened:${capa.reopen_count}`;
      const { data: comments } = await db.from('act_comments').select('body').eq('capa_id', entityId)
        .like('body', 'Effectiveness check failed:%').order('created_at', { ascending: false }).limit(1);
      const reason = comments && comments.length ? comments[0].body.replace(/^Effectiveness check failed:\s*/, '') : '';
      sends = (await repEmails(db, capa.plant_id)).map((to) => ({
        to,
        subject: `${capa.capa_code} — reopened after effectiveness check`,
        html: renderEmail(`${capa.capa_code} — reopened`, [
          `The effectiveness check for ${esc(capa.capa_code)} — ${esc(capa.title)} failed. The CAPA is back in planning (reopen #${capa.reopen_count}).`,
          reason ? `Auditor's reason: <em>${esc(reason)}</em>` : '',
          'Verified actions stay locked as history; the revised plan needs new or revised actions.',
        ].filter(Boolean), capaLink(entityId), 'Open the CAPA in ACT'),
      }));
    }
  } else if (kind === 'action_rejected') {
    const { data: action } = await db.from('act_actions').select('*').eq('id', entityId).maybeSingle();
    if (!action || action.status !== 'in_progress' || !action.last_rejection_comment) {
      return json({ ok: false, message: 'event not verified' }, 409, origin);
    }
    const { data: capa } = await db.from('act_capas').select('*').eq('id', action.capa_id).maybeSingle();
    if (!capa) return json({ ok: false, message: 'event not verified' }, 409, origin);
    dedupeKind = `action_rejected:${action.updated_at}`;
    sends = (await repEmails(db, capa.plant_id)).map((to) => ({
      to,
      subject: `${capa.capa_code} — action ${action.action_no} rejected`,
      html: renderEmail(`${capa.capa_code} — action rejected`, [
        `Action ${action.action_no} (${esc(action.description)}) on ${esc(capa.capa_code)} was rejected at verification and is back in progress.`,
        `Auditor's comment: <em>${esc(action.last_rejection_comment)}</em>`,
      ], capaLink(capa.id), 'Open the CAPA in ACT'),
    }));
  } else if (kind === 'extension_requested' || kind === 'extension_decided') {
    const { data: reqRow } = await db.from('act_extension_requests').select('*').eq('id', entityId).maybeSingle();
    if (!reqRow) return json({ ok: false, message: 'event not verified' }, 409, origin);
    const { data: action } = await db.from('act_actions').select('*').eq('id', reqRow.action_id).maybeSingle();
    const { data: capa } = action ? await db.from('act_capas').select('*').eq('id', action.capa_id).maybeSingle() : { data: null };
    if (!action || !capa) return json({ ok: false, message: 'event not verified' }, 409, origin);
    if (kind === 'extension_requested') {
      if (reqRow.status !== 'open') return json({ ok: false, message: 'event not verified' }, 409, origin);
      sends = (await responsibleEmails(db, capa)).map((to) => ({
        to,
        subject: `${capa.capa_code} — extension requested for action ${action.action_no}`,
        html: renderEmail(`${capa.capa_code} — extension requested`, [
          `${esc(capa.plant_id)} requests to move action ${action.action_no} (${esc(action.description)}) from <strong>${fmt(reqRow.old_due_date)}</strong> to <strong>${fmt(reqRow.proposed_due_date)}</strong>.`,
          `Justification: <em>${esc(reqRow.justification)}</em>`,
        ], capaLink(capa.id), 'Decide in ACT'),
      }));
    } else {
      if (reqRow.status !== 'approved' && reqRow.status !== 'rejected') {
        return json({ ok: false, message: 'event not verified' }, 409, origin);
      }
      const approved = reqRow.status === 'approved';
      sends = (await repEmails(db, capa.plant_id)).map((to) => ({
        to,
        subject: `${capa.capa_code} — extension ${approved ? 'approved' : 'rejected'}`,
        html: renderEmail(`${capa.capa_code} — extension ${approved ? 'approved' : 'rejected'}`, [
          approved
            ? `The due date for action ${action.action_no} moved from ${fmt(reqRow.old_due_date)} to <strong>${fmt(reqRow.proposed_due_date)}</strong>. The original date stays on record.`
            : `The extension request for action ${action.action_no} (${fmt(reqRow.old_due_date)} &rarr; ${fmt(reqRow.proposed_due_date)}) was rejected. The due date stays <strong>${fmt(reqRow.old_due_date)}</strong>.`,
          reqRow.decision_comment ? `Comment: <em>${esc(reqRow.decision_comment)}</em>` : '',
        ].filter(Boolean), capaLink(capa.id), 'Open the CAPA in ACT'),
      }));
    }
  } else if (kind === 'comment_new') {
    const { data: comment } = await db.from('act_comments').select('*').eq('id', entityId).maybeSingle();
    if (!comment) return json({ ok: false, message: 'event not verified' }, 409, origin);
    const { data: capa } = await db.from('act_capas').select('*').eq('id', comment.capa_id).maybeSingle();
    if (!capa) return json({ ok: false, message: 'event not verified' }, 409, origin);
    const author = await roleOf(db, comment.author);
    // the other side of the CAPA: rep -> responsible auditor; auditor/admin -> rep
    const recipients = author?.role === 'plant_ehs_rep'
      ? await responsibleEmails(db, capa)
      : await repEmails(db, capa.plant_id);
    const authorLabel = author ? author.email : 'a colleague';
    sends = recipients
      .filter((to) => to !== author?.email)
      .map((to) => ({
        to,
        subject: `${capa.capa_code} — new comment`,
        html: renderEmail(`${capa.capa_code} — new comment`, [
          `${esc(authorLabel)} commented on ${esc(capa.capa_code)} — ${esc(capa.title)}:`,
          `<em>${esc(comment.body)}</em>`,
        ], capaLink(capa.id), 'Reply in ACT'),
      }));
    logEntityId = entityId;
  } else {
    return json({ ok: false, message: `unknown kind: ${kind}` }, 400, origin);
  }

  // ---------------------------------------------------------------------
  // Idempotent send: consult act_notification_log per recipient. The UNIQUE
  // index backstops the check — a concurrent duplicate fails the insert
  // (23505) and is counted as skipped, never double-logged.
  // ---------------------------------------------------------------------
  let sent = 0;
  let skipped = 0;
  for (const s of sends) {
    const { data: existing } = await db.from('act_notification_log').select('id')
      .eq('kind', dedupeKind).eq('entity_id', logEntityId).eq('recipient_email', s.to).limit(1);
    if (existing && existing.length > 0) {
      skipped++;
      continue;
    }
    if (await sendEmail(s.to, s.subject, s.html)) {
      const { error: logErr } = await db.from('act_notification_log')
        .insert({ kind: dedupeKind, entity_id: logEntityId, recipient_email: s.to });
      if (logErr && logErr.code !== '23505') console.error(`log insert failed: ${logErr.message}`);
      sent++;
    }
  }

  return json({ ok: true, sent, skipped }, 200, origin);
});
