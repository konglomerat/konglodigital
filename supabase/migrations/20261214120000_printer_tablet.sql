-- An endless series authorizes one next run at a time. Every reservation still
-- requires the normal worker lease, printer checks and a new durable run ID.
alter table public.printer_automations add column endless boolean not null default false;
create function public.printer_series_limit() returns trigger language plpgsql set search_path='' as $$
begin
  if new.revision <> old.revision or new.mode <> 'armed' then
    new.endless := false;
  elsif old.endless and old.phase='watching' and new.phase='awaiting_start'
      and new.last_run_id is distinct from old.last_run_id then
    new.remaining_runs := 1;
  end if;
  -- A worker finishing a plate can have read its old counter just before
  -- the tablet ended this series. Never leave that series armed at zero.
  if new.phase='watching' and new.mode='armed' and new.remaining_runs=0 then
    new.mode := 'off';
    new.endless := false;
    new.clearance_notice_revision := null;
    new.last_message := 'Serie beendet.';
  end if;
  return new;
end $$;
create trigger printer_series_limit before update on public.printer_automations
for each row execute function public.printer_series_limit();

create function public.tablet_series(p_printer text, p_revision bigint, p_user uuid, p_template uuid,
  p_runs integer, p_material jsonb, p_ack boolean) returns boolean language plpgsql set search_path='' as $$
declare current_row public.printer_automations;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_printer, 0));
  select * into current_row from public.printer_automations where printer_id=p_printer for update;
  if coalesce(current_row.revision,0) <> p_revision then return false; end if;
  if p_runs=0 then
    if current_row.mode is distinct from 'armed' then return false; end if;
    -- Keep observing an already dispatched plate, but never start a successor.
    if current_row.phase in ('awaiting_start','printing') then
      update public.printer_automations set endless=false, remaining_runs=0 where printer_id=p_printer;
    else
      perform public.configure_printer_automation(p_printer,current_row.template_id,'off',1,p_user,false,null);
    end if;
  else
    if current_row.mode in ('observe','armed') or p_runs not between -1 and 100 then return false; end if;
    perform public.configure_printer_automation(p_printer,p_template,'armed',greatest(1,p_runs),p_user,p_ack,p_material);
    if p_runs=-1 then
      update public.printer_automations set endless=true where printer_id=p_printer;
    end if;
  end if;
  return true;
end $$;

-- Only explicitly linked part names participate. Never import historic totals.
create table public.printer_inventory_parts (
  part text primary key, resource_id uuid not null
);
alter table public.printer_production add column inventory_totals jsonb not null default '{}';
create table public.printer_inventory_queue (
  seq bigint generated always as identity primary key,
  id uuid not null unique default gen_random_uuid(),
  production_id uuid not null references public.printer_production(id),
  resource_id uuid not null,
  delta integer not null check(delta<>0),
  attempted_at timestamptz,
  booked_at timestamptz
);
create index printer_inventory_due on public.printer_inventory_queue(seq) where booked_at is null;
alter table public.printer_inventory_queue enable row level security;
alter table public.printer_inventory_parts enable row level security;
revoke all on public.printer_inventory_parts,public.printer_inventory_queue from anon,authenticated;
grant all on public.printer_inventory_parts,public.printer_inventory_queue to service_role;
grant usage on sequence public.printer_inventory_queue_seq_seq to service_role;

-- Keep deltas for a resource ordered without blocking other resources.
create view public.printer_inventory_due_entries with (security_invoker=true) as
select distinct on (resource_id) id,resource_id,production_id,delta,attempted_at,seq
from public.printer_inventory_queue where booked_at is null order by resource_id,seq;
revoke all on public.printer_inventory_due_entries from anon,authenticated;
grant select on public.printer_inventory_due_entries to service_role;

-- Corrections made in KongloDigital produce only the difference to the last
-- review. Snapshot the resource IDs so a later correction can undo the receipt.
create function public.queue_print_yield() returns trigger language plpgsql set search_path='' as $$
begin
  select coalesce(jsonb_object_agg(resource_id,n),'{}') into new.inventory_totals from (
    select m.resource_id,sum((item->>'quantity')::integer) n
    from jsonb_array_elements(new.items) item
    join public.printer_inventory_parts m on m.part=item->>'name'
    where new.outcome='good' group by m.resource_id
  ) t;
  insert into public.printer_inventory_queue(production_id,resource_id,delta)
  select new.id,k::uuid,d from (
    select coalesce(a.key,b.key) k,coalesce(a.value::int,0)-coalesce(b.value::int,0) d
    from jsonb_each_text(new.inventory_totals) a full join jsonb_each_text(old.inventory_totals) b using(key)
  ) diff where d<>0;
  return new;
end $$;
create trigger queue_print_yield before update of outcome,items on public.printer_production
for each row when (new.outcome is distinct from old.outcome or new.items is distinct from old.items)
execute function public.queue_print_yield();

create function public.tablet_review(p_job uuid,p_printer text,p_user uuid,p_items jsonb)
returns boolean language plpgsql set search_path='' as $$
declare part_row jsonb;
begin
  perform 1 from public.printer_production where id=p_job and printer_id=p_printer
    and outcome='pending' and not machine_failed and reviewed_at is null for update;
  if not found then return false; end if;
  for part_row in select value from jsonb_array_elements(p_items) order by value->>'name' loop
    insert into public.printer_inventory_parts values(part_row->>'name',(part_row->>'resource')::uuid)
      on conflict (part) do nothing;
    if not exists(select 1 from public.printer_inventory_parts where part=part_row->>'name'
        and resource_id=(part_row->>'resource')::uuid) then raise exception 'Conflicting resource'; end if;
  end loop;
  update public.printer_production set reviewed_at=now(), reviewed_by=p_user,
    outcome=case when jsonb_array_length(p_items)=0 then 'failed' else 'good' end,
    items=coalesce((select jsonb_agg(value-'resource') from jsonb_array_elements(p_items)),'[]')
    where id=p_job;
  return true;
end $$;
revoke all on function public.tablet_series(text,bigint,uuid,uuid,integer,jsonb,boolean),
  public.tablet_review(uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.tablet_series(text,bigint,uuid,uuid,integer,jsonb,boolean),
  public.tablet_review(uuid,text,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
