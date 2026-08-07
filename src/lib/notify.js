import { supabase } from './supabase';

// Fire-and-forget invocation of the act-notify Edge Function after a workflow
// RPC succeeds. The function re-verifies the event server-side and is
// idempotent, so a lost or duplicate invoke can never mis-send. Failures are
// logged, never surfaced as blocking errors — email is a side channel.
export async function notify(kind, entityId) {
  try {
    const { error } = await supabase.functions.invoke('act-notify', {
      body: { kind, entity_id: entityId },
    });
    if (error) console.error(`act-notify ${kind} failed:`, error.message ?? error);
  } catch (err) {
    console.error(`act-notify ${kind} failed:`, err);
  }
}
