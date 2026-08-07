-- 0029_harden_act_trigger_function_grants
-- The security advisor flagged the ACT trigger functions as executable via
-- /rest/v1/rpc by anon/authenticated. Trigger functions cannot actually run
-- outside a trigger context ("trigger functions can only be called as
-- triggers"), but revoking EXECUTE removes them from the exposed RPC surface
-- entirely — mirroring the ec_ hardening pass (migration 0013). Triggers keep
-- firing: execution privilege is checked at CREATE TRIGGER time, not at fire
-- time.

revoke all on function public.act_audits_before_insert() from public, anon, authenticated;
revoke all on function public.act_audits_guard_update() from public, anon, authenticated;
revoke all on function public.act_findings_before_insert() from public, anon, authenticated;
revoke all on function public.act_findings_guard_update() from public, anon, authenticated;
revoke all on function public.act_capas_before_insert() from public, anon, authenticated;
revoke all on function public.act_capas_guard_update() from public, anon, authenticated;
revoke all on function public.act_capas_after_insert() from public, anon, authenticated;
revoke all on function public.act_actions_before_insert() from public, anon, authenticated;
revoke all on function public.act_actions_guard_update() from public, anon, authenticated;
revoke all on function public.act_extension_requests_before_insert() from public, anon, authenticated;
revoke all on function public.act_extension_requests_guard_update() from public, anon, authenticated;
revoke all on function public.act_extension_requests_after_insert() from public, anon, authenticated;
revoke all on function public.act_touch_updated_at() from public, anon, authenticated;
revoke all on function public.act_block_mutation() from public, anon, authenticated;
revoke all on function public.act_log_override() from public, anon, authenticated;
revoke all on function public.handle_new_act_user() from public, anon, authenticated;
