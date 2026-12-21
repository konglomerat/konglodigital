begin;

-- Lanes je Aufgabenliste (Board): Spalten wie „Neu“, „In Arbeit“, „Erledigt“,
-- die die Nutzer selbst anlegen, umbenennen und entfernen. Projekte bleiben,
-- ordnen aber nichts mehr an — sie sind nur noch farbige Labels.
-- Eine Lane mit is_done = true hakt ab: Karten darin haben done_at gesetzt.
create table if not exists public.task_lanes (
  id uuid primary key default gen_random_uuid(),
  board text not null,
  name text not null check (length(btrim(name)) > 0),
  position integer not null default 0,
  is_done boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists task_lanes_board_idx on public.task_lanes (board, position);

-- Lane und Reihenfolge darin. Fehlt die Lane (ältere Wege, gelöschte Lane),
-- zeigt die App die Karte in der ersten Lane bzw. in der Erledigt-Lane.
alter table public.tasks
  add column if not exists lane_id uuid references public.task_lanes (id) on delete set null,
  add column if not exists lane_position double precision;

create index if not exists tasks_lane_idx on public.tasks (lane_id, lane_position);

-- Farbe des Projekt-Labels aus der Hauspalette.
alter table public.task_projects
  add column if not exists color text check (color in ('pink', 'blau', 'gelb', 'braun', 'grau'));

-- Bestehende Boards bekommen die drei Standard-Lanes.
insert into public.task_lanes (board, name, position, is_done)
select boards.board, lanes.name, lanes.position, lanes.is_done
from (select distinct board from public.task_projects) as boards
cross join (
  values ('Neu', 0, false), ('In Arbeit', 1, false), ('Erledigt', 2, true)
) as lanes (name, position, is_done)
where not exists (select 1 from public.task_lanes existing where existing.board = boards.board);

-- Offene Aufgaben nach „Neu“, erledigte nach „Erledigt“; die neuesten oben.
update public.tasks as task
set
  lane_id = lane.id,
  lane_position = -extract(epoch from task.created_at)
from public.task_projects as project, public.task_lanes as lane
where task.project_id = project.id
  and lane.board = project.board
  and task.lane_id is null
  and lane.name = case when task.done_at is null then 'Neu' else 'Erledigt' end;

-- Farben reihum je Board, in der bisherigen Reihenfolge der Projekte.
update public.task_projects as project
set color = (array['pink', 'blau', 'gelb', 'braun', 'grau'])[1 + (ranked.rank - 1) % 5]
from (
  select id, row_number() over (partition by board order by position, created_at) as rank
  from public.task_projects
) as ranked
where project.id = ranked.id
  and project.color is null;

-- Zugriff nur über den Service-Role-Client, nachdem die App das Board geprüft hat.
alter table public.task_lanes enable row level security;

commit;
