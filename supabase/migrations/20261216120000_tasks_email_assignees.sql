begin;

-- Aufgaben aus Mails (Gmail-Add-on, apps/gmail-addon) und zuständige Personen.
-- Plan: docs/gmail-aufgaben-addon.md
alter table public.tasks
  add column if not exists notes text,
  -- Herkunft, falls die Aufgabe aus einer Mail stammt.
  add column if not exists source_kind text check (source_kind in ('email')),
  add column if not exists source_from text,
  add column if not exists source_subject text,
  add column if not exists source_snippet text,
  add column if not exists source_date timestamptz,
  -- Message-ID-Header ohne <>; gleich in allen weitergeleiteten Kopien.
  add column if not exists source_message_id text;

-- Dieselbe Mail nicht doppelt im selben Projekt, wenn zwei Leute klicken.
create unique index if not exists tasks_source_message_uniq
  on public.tasks (project_id, source_message_id)
  where source_message_id is not null;

create index if not exists tasks_source_message_idx
  on public.tasks (source_message_id)
  where source_message_id is not null;

-- Zuständige Personen: beliebig viele pro Aufgabe. Hakt eine davon ab, ist die
-- Aufgabe für alle erledigt (tasks.done_at/done_by).
create table if not exists public.task_assignees (
  task_id uuid not null references public.tasks (id) on delete cascade,
  user_id uuid not null,
  assigned_by uuid,
  assigned_at timestamptz not null default now(),
  primary key (task_id, user_id)
);

create index if not exists task_assignees_user_idx on public.task_assignees (user_id);

-- Zugriff nur über den Service-Role-Client, nachdem die App geprüft hat.
alter table public.task_assignees enable row level security;

commit;
