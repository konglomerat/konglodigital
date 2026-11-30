alter table public.printer_automations add column clearance_check text;

create function public.request_printer_clearance_check(p_run uuid, p_revision bigint)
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
    and clearance_check is distinct from ('checked:' || request_key)
    and exists (select 1 from public.printer_automation_runs r where r.id = p_run and r.state = 'completed');
  return found;
end $$;
revoke all on function public.request_printer_clearance_check(uuid,bigint) from public, anon, authenticated;
grant execute on function public.request_printer_clearance_check(uuid,bigint) to service_role;
