-- act_cron — pg_cron schedules invoking the two scheduled Edge Functions.
--
-- Applied via SQL (not a migration) so no key ever sits in the migration
-- history committed to this repo: __ANON_KEY__ is replaced with the project's
-- anon/publishable key at apply time. The anon key is the browser-safe public
-- key — it only lets the request pass the Edge Function JWT gate; the
-- functions do their privileged reads with the runtime-injected service role
-- key and re-check Berlin local time + act_notification_log idempotency, so
-- double slots (DST safety) and stray invocations are harmless.
--
-- Schedules (pg_cron runs in UTC; the functions gate on Europe/Berlin):
--   act-daily : 04:30 + 05:30 UTC daily  -> exactly one run at 06:30 Berlin
--   act-digest: 05:00 + 06:00 UTC Monday -> exactly one run at 07:00 Berlin

create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule(
  'act-daily-slot-a',
  '30 4 * * *',
  $$ select net.http_post(
       url := 'https://vbtuzjprzusqsxawmgyl.supabase.co/functions/v1/act-daily',
       headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer __ANON_KEY__'),
       body := '{}'::jsonb
     ) $$
);

select cron.schedule(
  'act-daily-slot-b',
  '30 5 * * *',
  $$ select net.http_post(
       url := 'https://vbtuzjprzusqsxawmgyl.supabase.co/functions/v1/act-daily',
       headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer __ANON_KEY__'),
       body := '{}'::jsonb
     ) $$
);

select cron.schedule(
  'act-digest-slot-a',
  '0 5 * * 1',
  $$ select net.http_post(
       url := 'https://vbtuzjprzusqsxawmgyl.supabase.co/functions/v1/act-digest',
       headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer __ANON_KEY__'),
       body := '{}'::jsonb
     ) $$
);

select cron.schedule(
  'act-digest-slot-b',
  '0 6 * * 1',
  $$ select net.http_post(
       url := 'https://vbtuzjprzusqsxawmgyl.supabase.co/functions/v1/act-digest',
       headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer __ANON_KEY__'),
       body := '{}'::jsonb
     ) $$
);
