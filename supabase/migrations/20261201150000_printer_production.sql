-- A physical job has one result. A stock entry is derived from that result,
-- so retrying the same confirmation cannot increment inventory a second time.
create table public.printer_production (
  id uuid primary key default gen_random_uuid(),
  printer_id text not null,
  job_key text not null,
  task_id text,
  template_id uuid references public.printer_automation_templates(id),
  title text not null,
  finished_at timestamptz not null,
  time_is_start boolean not null default false,
  outcome text not null check (outcome in ('pending','good','failed')),
  machine_failed boolean not null default false,
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items)='array'),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  unique (printer_id, job_key),
  check (not machine_failed or outcome='failed'),
  check ((outcome='good') = (jsonb_array_length(items)>0))
);
create index printer_production_finished on public.printer_production(outcome,finished_at desc);
alter table public.printer_production enable row level security;
revoke all on public.printer_production from anon, authenticated;
grant all on public.printer_production to service_role;

create view public.printer_production_stock with (security_invoker=true) as
select min(item->>'name') as part, sum((item->>'quantity')::bigint) as quantity, count(distinct p.id) as prints
from public.printer_production p cross join lateral jsonb_array_elements(p.items) as item
where p.outcome='good' group by lower(item->>'name');
revoke all on public.printer_production_stock from anon,authenticated;
grant select on public.printer_production_stock to service_role;

create function public.record_completed_printer_run() returns trigger
language plpgsql set search_path='' as $$
begin
  if new.state='completed' then
    insert into public.printer_production(printer_id,job_key,template_id,title,finished_at,outcome)
    select new.printer_id, 'run:'||new.id,t.id,t.name,now(),'pending'
    from public.printer_automation_templates t where t.id=new.template_id
    on conflict(printer_id,job_key) do nothing;
  end if;
  return new;
end $$;
create trigger printer_run_production after update of state on public.printer_automation_runs
for each row when (new.state='completed' and old.state is distinct from new.state)
execute function public.record_completed_printer_run();

-- The original runs only store start time. Prefer no invented finish time.
insert into public.printer_production(printer_id,job_key,template_id,title,finished_at,time_is_start,outcome)
select r.printer_id,'run:'||r.id,t.id,t.name,r.created_at,true,'pending'
from public.printer_automation_runs r join public.printer_automation_templates t on t.id=r.template_id
where r.state='completed';

-- Match the generated run name to the template on the same printer. Cloud
-- prints repeated later from a file of that name retain their own task key.
create function public.observe_printer_production(p_printer text,p_key text,p_task text,p_title text,
  p_started timestamptz,p_ended timestamptz,p_failed boolean) returns void
language plpgsql set search_path='' as $$
declare
  run public.printer_automation_runs;
  chosen_key text := p_key;
  chosen_title text := p_title;
  template uuid;
  existing_key text;
begin
  if p_title ~* '^konglo-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}(\.gcode(\.3mf)?)?$' then
    select * into run from public.printer_automation_runs
      where id=substring(p_title from 8 for 36)::uuid and printer_id=p_printer;
    if found then
      template := run.template_id;
      select name into chosen_title from public.printer_automation_templates where id=template;
      if (p_started between run.created_at - interval '3 minutes' and run.created_at + interval '15 minutes')
        or (p_started is null and not exists(select 1 from public.printer_production
          where printer_id=p_printer and job_key='run:'||run.id and task_id is not null and task_id is distinct from p_task))
        then chosen_key := 'run:'||run.id; end if;
    end if;
  end if;
  if p_task is not null then
    select job_key into existing_key from public.printer_production where printer_id=p_printer and task_id=p_task;
    chosen_key := coalesce(existing_key,chosen_key);
  end if;
  insert into public.printer_production as p(printer_id,job_key,task_id,template_id,title,finished_at,outcome,machine_failed)
  values(p_printer,chosen_key,p_task,template,chosen_title,p_ended,case when p_failed then 'failed' else 'pending' end,p_failed)
  on conflict(printer_id,job_key) do update set
    task_id=coalesce(p.task_id,excluded.task_id), finished_at=case when p.time_is_start then excluded.finished_at else p.finished_at end,
    time_is_start=false, outcome=case when p_failed and p.reviewed_at is null then 'failed' else p.outcome end,
    machine_failed=p.machine_failed or (p_failed and p.reviewed_at is null)
  where p.time_is_start or (p.task_id is null and excluded.task_id is not null) or (p_failed and not p.machine_failed and p.reviewed_at is null);
end $$;
revoke all on function public.observe_printer_production(text,text,text,text,timestamptz,timestamptz,boolean) from public,anon,authenticated;
grant execute on function public.observe_printer_production(text,text,text,text,timestamptz,timestamptz,boolean) to service_role;
create unique index printer_production_task on public.printer_production(printer_id,task_id) where task_id is not null;
notify pgrst,'reload schema';
