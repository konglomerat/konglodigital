alter table public.printer_automations add column series_paused boolean not null default false;

create or replace function public.configure_printer_automation(p_printer text, p_template uuid, p_mode text,
  p_runs integer, p_user uuid, p_acknowledge boolean default false, p_material jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare current_row public.printer_automations; required_material jsonb;
begin
  -- Serialize inserts and updates, including two concurrent first-time requests.
  perform pg_advisory_xact_lock(hashtextextended(p_printer, 0));
  select * into current_row from public.printer_automations where printer_id = p_printer for update;
  required_material := coalesce(p_material, current_row.material_requirement, '{"type":"PETG","color":"000000","nozzle":0.4,"source":"auto"}'::jsonb);
  if p_mode <> 'off' then
    if current_row.phase in ('awaiting_start','printing','blocked') and not p_acknowledge then
      raise exception 'Previous dispatch must be checked before rearming';
    end if;
    if not exists(select 1 from public.printer_automation_templates where id = p_template and printer_id = p_printer) then
      raise exception 'Template does not belong to printer';
    end if;
  end if;
  insert into public.printer_automations(printer_id, template_id, mode, remaining_runs, authorized_by, last_message, material_requirement)
  values (p_printer, p_template, p_mode, p_runs, p_user, case when p_mode = 'off' then 'Ausgeschaltet' else 'Warte auf aktuelle Druckerdaten' end, required_material)
  on conflict (printer_id) do update set template_id = excluded.template_id, mode = excluded.mode,
    series_paused = false, material_requirement = excluded.material_requirement, remaining_runs = excluded.remaining_runs, authorized_by = p_user,
    revision = public.printer_automations.revision + 1,
    phase = case when p_mode = 'off' then public.printer_automations.phase else 'watching' end,
    idle_since = null, last_observed_at = null, clear_since = null, last_verdict = null,
    last_image_hash = null, last_image_at = null,
    lease_token = null, lease_until = null, last_message = excluded.last_message, updated_at = now();
end $$;

create or replace function public.claim_printer_automation(p_printer text, p_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare claimed public.printer_automations;
begin
  update public.printer_automations set lease_token = p_token,
    lease_until = now() + interval '120 seconds', checked_at = now()
  where printer_id = p_printer and mode <> 'off'
    and (not series_paused or phase in ('awaiting_start','printing'))
    and (lease_until is null or lease_until < now())
  returning * into claimed;
  return to_jsonb(claimed);
end $$;

create or replace function public.reserve_printer_automation_run(p_printer text, p_token uuid, p_revision bigint, p_run uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare current_row public.printer_automations;
begin
  select * into current_row from public.printer_automations where printer_id = p_printer for update;
  if current_row is null or current_row.lease_token is distinct from p_token
    or current_row.lease_until is null or current_row.lease_until <= now() or current_row.revision <> p_revision
    or current_row.series_paused or current_row.mode <> 'armed' or current_row.phase <> 'watching' or current_row.remaining_runs < 1 then
    return false;
  end if;
  insert into public.printer_automation_runs(id, printer_id, template_id, state, message)
    values (p_run, p_printer, current_row.template_id, 'dispatching', 'Start reserviert; Rückmeldung wird erwartet.');
  -- Durable intent BEFORE the external action. A crash never causes a resend.
  update public.printer_automations set phase = 'awaiting_start', last_run_id = p_run,
    dispatched_at = now(), remaining_runs = remaining_runs - 1, idle_since = null, clear_since = null,
    last_message = 'Start reserviert; Rückmeldung wird erwartet.', updated_at = now()
    where printer_id = p_printer;
  return true;
end $$;

create function public.set_printer_series_paused(p_printer text, p_revision bigint, p_paused boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  -- Invalidate a pending bed check. Keep an already reserved run's lease so its receipt can still be recorded.
  update public.printer_automations set series_paused = p_paused,
    idle_since = null, last_observed_at = null, clear_since = null, last_image_hash = null, last_verdict = null,
    lease_token = case when phase = 'watching' then null else lease_token end,
    lease_until = case when phase = 'watching' then null else lease_until end,
    last_message = case when phase <> 'watching' then last_message when p_paused then 'Serie pausiert.'
      else 'Serie fortgesetzt. Warte auf Leerlauf und ein freies Druckbett.' end, updated_at = now()
  where printer_id = p_printer and revision = p_revision and mode = 'armed' and phase <> 'blocked'
    and remaining_runs > 0 and series_paused <> p_paused;
  return found;
end $$;
revoke all on function public.set_printer_series_paused(text,bigint,boolean) from public, anon, authenticated;
grant execute on function public.set_printer_series_paused(text,bigint,boolean) to service_role;
