alter table public.printer_automations
  add column camera_position text,
  add column camera_settle_until timestamptz,
  add column clearance_requested_at timestamptz;

create function public.stamp_printer_clearance_request()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.clearance_requested_at := clock_timestamp();
  return new;
end $$;

create trigger stamp_printer_clearance_request before update of clearance_check on public.printer_automations
for each row when (new.clearance_check like 'pending:%' and new.clearance_check is distinct from old.clearance_check)
execute function public.stamp_printer_clearance_request();

create or replace function public.request_printer_clearance_check(p_run uuid, p_revision bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare request_key text := p_run::text || ':' || p_revision::text;
begin
  -- Invalidate any bed check already in flight, including its right to reserve a start.
  update public.printer_automations set clearance_check = 'pending:' || request_key,
    lease_token = null, lease_until = null, clear_since = null, last_verdict = null, last_image_hash = null,
    last_message = 'Abräumen in Telegram bestätigt. Frische Kameraprüfung angefordert.'
  where last_run_id = p_run and revision = p_revision and phase = 'watching' and mode = 'armed'
    and remaining_runs > 0 and not series_paused and clearance_notice_revision is null
    and clearance_check is distinct from ('pending:' || request_key)
    and (clearance_check is distinct from ('checked:' || request_key) or clearance_requested_at is null
      or clearance_requested_at < now() - interval '30 minutes')
    and exists (select 1 from public.printer_automation_runs r where r.id = p_run and r.state = 'completed');
  return found;
end $$;
