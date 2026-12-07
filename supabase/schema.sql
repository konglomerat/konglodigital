create table if not exists public.print_job_descriptions (
  job_id text primary key,
  owner_id uuid,
  description text,
  updated_at timestamptz not null default now(),
  constraint print_job_descriptions_owner_id_fkey foreign key (owner_id) references auth.users (id) on delete set null
);

alter table public.print_job_descriptions enable row level security;

drop policy if exists "Authenticated users can read descriptions" on public.print_job_descriptions;
drop policy if exists "Authenticated users can insert descriptions" on public.print_job_descriptions;
drop policy if exists "Owners can update descriptions" on public.print_job_descriptions;

create policy "Authenticated users can read descriptions"
on public.print_job_descriptions
for select
using (auth.role() = 'authenticated');

create policy "Authenticated users can insert descriptions"
on public.print_job_descriptions
for insert
with check (auth.uid() = owner_id);

create policy "Owners can update descriptions"
on public.print_job_descriptions
for update
using (owner_id is null or owner_id = auth.uid())
with check (owner_id is null or owner_id = auth.uid());

create table if not exists public.printer_emptying_state (
  printer_id text primary key,
  needs_emptying boolean not null default false,
  last_status text,
  updated_at timestamptz not null default now()
);

alter table public.printer_emptying_state enable row level security;

drop policy if exists "Authenticated users can read emptying state" on public.printer_emptying_state;
drop policy if exists "Authenticated users can insert emptying state" on public.printer_emptying_state;
drop policy if exists "Authenticated users can update emptying state" on public.printer_emptying_state;

create policy "Authenticated users can read emptying state"
on public.printer_emptying_state
for select
using (auth.role() = 'authenticated');

create policy "Authenticated users can insert emptying state"
on public.printer_emptying_state
for insert
with check (auth.role() = 'authenticated');

create policy "Authenticated users can update emptying state"
on public.printer_emptying_state
for update
using (auth.role() = 'authenticated')
with check (auth.role() = 'authenticated');

create extension if not exists "pgcrypto";

create table if not exists public.resources (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users (id) on delete set null,
  author_name text,
  name text not null,
  pretty_title text,
  excerpt text,
  description text,
  image text,
  images text[],
  media_previews jsonb,
  media_posters jsonb,
  project_links jsonb,
  social_media_consent boolean not null default false,
  is_private boolean not null default false,
  workshop_resource_id uuid references public.resources (id) on delete set null,
  gps_latitude double precision,
  gps_longitude double precision,
  gps_altitude double precision,
  type text,
  priority smallint not null default 3,
  attachable boolean not null default false,
  tags text[],
  categories jsonb,
  map_features jsonb,
  publish_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.resources add column if not exists gps_latitude double precision;
alter table public.resources add column if not exists gps_longitude double precision;
alter table public.resources add column if not exists gps_altitude double precision;
alter table public.resources add column if not exists priority smallint not null default 3;
alter table public.resources add column if not exists map_features jsonb;
alter table public.resources add column if not exists pretty_title text;
alter table public.resources add column if not exists media_previews jsonb;
alter table public.resources add column if not exists media_posters jsonb;
alter table public.resources add column if not exists project_links jsonb;
alter table public.resources add column if not exists social_media_consent boolean not null default false;
alter table public.resources add column if not exists is_private boolean not null default false;
alter table public.resources add column if not exists workshop_resource_id uuid references public.resources (id) on delete set null;
alter table public.resources add column if not exists author_name text;
alter table public.resources add column if not exists publish_date date;
alter table public.resources add column if not exists excerpt text;
alter table public.resources add column if not exists campai_resource_id text;
alter table public.resources add column if not exists campai_offer_id text;
alter table public.resources add column if not exists campai_default_rate_id text;
alter table public.resources add column if not exists campai_site_id text;
alter table public.resources add column if not exists campai_sync_status text not null default 'pending';
alter table public.resources add column if not exists campai_last_synced_at timestamptz;
alter table public.resources add column if not exists campai_sync_error text;

create table if not exists public.resource_pretty_titles (
  resource_id uuid not null references public.resources (id) on delete cascade,
  pretty_title text not null,
  is_current boolean not null default false,
  created_at timestamptz not null default now(),
  constraint resource_pretty_titles_pk primary key (resource_id, pretty_title)
);

create unique index if not exists resource_pretty_titles_pretty_title_key
  on public.resource_pretty_titles (pretty_title);
create unique index if not exists resource_pretty_titles_current_per_resource_idx
  on public.resource_pretty_titles (resource_id)
  where is_current;

with resource_pretty_base as (
  select
    id as resource_id,
    coalesce(
      nullif(
        trim(
          both '-'
          from regexp_replace(
            regexp_replace(
              replace(
                replace(
                  replace(
                    replace(lower(trim(name)), 'ä', 'ae'),
                    'ö',
                    'oe'
                  ),
                  'ü',
                  'ue'
                ),
                'ß',
                'ss'
              ),
              '[^a-z0-9]+',
              '-',
              'g'
            ),
            '-+',
            '-',
            'g'
          )
        ),
        ''
      ),
      'resource-' || left(id::text, 8)
    ) as base_slug
  from public.resources
), resource_pretty_ranked as (
  select
    resource_id,
    case
      when row_number() over (partition by base_slug order by resource_id) = 1
        then base_slug
      else base_slug || '-' || row_number() over (partition by base_slug order by resource_id)
    end as pretty_title
  from resource_pretty_base
)
update public.resources as resources
set pretty_title = ranked.pretty_title
from resource_pretty_ranked as ranked
where resources.id = ranked.resource_id
  and (resources.pretty_title is null or resources.pretty_title = '');

insert into public.resource_pretty_titles (resource_id, pretty_title, is_current)
select id, pretty_title, true
from public.resources
where pretty_title is not null and pretty_title <> ''
on conflict (resource_id, pretty_title)
do update set is_current = excluded.is_current;

update public.resource_pretty_titles as resource_pretty_titles
set is_current = resource_pretty_titles.pretty_title = resources.pretty_title
from public.resources as resources
where resources.id = resource_pretty_titles.resource_id;

-- Neues Volkshaus Cotta: public room requests, contract signatures and billing
-- state. Public clients never access these tables directly; public and token
-- based operations go through server routes using the service role.
create table if not exists public.volkshaus_booking_requests (
  id uuid primary key default gen_random_uuid(),
  reference_code text not null unique,
  access_token text not null unique,
  request_status text not null default 'new'
    check (request_status in ('new', 'in_review', 'needs_info', 'approved', 'rejected')),
  reservation_status text not null default 'none'
    check (reservation_status in ('none', 'held', 'confirmed', 'cancelled', 'completed')),
  contract_status text not null default 'draft'
    check (contract_status in ('draft', 'sent', 'customer_signed', 'fully_signed', 'cancelled')),
  invoice_status text not null default 'not_created'
    check (invoice_status in ('not_created', 'creating', 'configuration_required', 'draft_created', 'created', 'error', 'cancelled')),
  payment_status text not null default 'not_due'
    check (payment_status in ('not_due', 'open', 'paid', 'overdue', 'refunded')),
  customer_name text not null,
  organization text,
  email text not null,
  phone text,
  billing_address_line text not null,
  billing_zip text not null,
  billing_city text not null,
  event_title text not null,
  event_description text not null,
  usage_type text not null
    check (usage_type in ('commercial', 'neighborhood')),
  frequency text not null
    check (frequency in ('one_time', 'recurring')),
  recurring_occurrences integer not null default 1
    check (recurring_occurrences between 1 and 4),
  expected_attendees integer not null
    check (expected_attendees between 1 and 500),
  booking_date date not null,
  start_time time not null,
  end_time time not null,
  setup_start_time time,
  teardown_end_time time,
  start_at timestamptz not null,
  end_at timestamptz not null,
  setup_start_at timestamptz,
  teardown_end_at timestamptz,
  requested_rooms text[] not null default '{}'::text[],
  equipment jsonb not null default '{}'::jsonb,
  special_requirements text,
  price_snapshot jsonb not null default '{}'::jsonb,
  price_adjustment_cents integer not null default 0,
  price_adjustment_reason text,
  internal_notes text,
  hold_expires_at timestamptz,
  assigned_user_id uuid references auth.users (id) on delete set null,
  backup_assigned_user_id uuid references auth.users (id) on delete set null,
  contract_version integer not null default 0,
  contract_snapshot jsonb,
  contract_hash text,
  customer_signature jsonb,
  customer_signed_at timestamptz,
  staff_signature jsonb,
  staff_signed_at timestamptz,
  staff_signed_by uuid references auth.users (id) on delete set null,
  campai_debtor_account integer,
  campai_invoice_id text,
  campai_error text,
  notification_status text,
  notification_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint volkshaus_booking_time_order
    check (end_at > start_at),
  constraint volkshaus_booking_rooms_present
    check (cardinality(requested_rooms) > 0)
);

alter table public.volkshaus_booking_requests
  add column if not exists backup_assigned_user_id uuid references auth.users (id) on delete set null;

create index if not exists volkshaus_booking_requests_date_idx
  on public.volkshaus_booking_requests (booking_date, start_at, end_at);
create index if not exists volkshaus_booking_requests_workflow_idx
  on public.volkshaus_booking_requests (
    request_status,
    reservation_status,
    contract_status
  );
create index if not exists volkshaus_booking_requests_email_idx
  on public.volkshaus_booking_requests (lower(email));

create table if not exists public.volkshaus_booking_events (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.volkshaus_booking_requests (id) on delete cascade,
  actor_type text not null
    check (actor_type in ('customer', 'staff', 'system')),
  actor_user_id uuid references auth.users (id) on delete set null,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists volkshaus_booking_events_booking_idx
  on public.volkshaus_booking_events (booking_id, created_at);

alter table public.volkshaus_booking_requests enable row level security;
alter table public.volkshaus_booking_events enable row level security;

create table if not exists public.material_orders (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users (id) on delete set null,
  supplier_name text not null default '',
  supplier_invoice_number text not null default '',
  supplier_invoice_date date,
  participant_count integer not null default 0,
  total_amount_euro numeric(12,2) not null default 0,
  shipping_amount_euro numeric(12,2) not null default 0,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.material_orders enable row level security;

drop policy if exists "Authenticated users can read material orders" on public.material_orders;
drop policy if exists "Authenticated users can insert material orders" on public.material_orders;
drop policy if exists "Authenticated users can update material orders" on public.material_orders;

create policy "Authenticated users can read material orders"
on public.material_orders
for select
using (auth.role() = 'authenticated');

create policy "Authenticated users can insert material orders"
on public.material_orders
for insert
with check (auth.role() = 'authenticated');

create policy "Authenticated users can update material orders"
on public.material_orders
for update
using (auth.role() = 'authenticated')
with check (auth.role() = 'authenticated');

create table if not exists public.member_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  campai_contact_id text,
  campai_member_number text,
  campai_debtor_account integer,
  campai_segments text[] not null default '{}'::text[],
  campai_name text,
  avatar_url text,
  short_bio text,
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.member_profiles add column if not exists campai_contact_id text;
alter table public.member_profiles add column if not exists campai_member_number text;
alter table public.member_profiles add column if not exists campai_debtor_account integer;
alter table public.member_profiles add column if not exists campai_segments text[] not null default '{}'::text[];
alter table public.member_profiles add column if not exists campai_name text;
alter table public.member_profiles add column if not exists avatar_url text;
alter table public.member_profiles add column if not exists short_bio text;
alter table public.member_profiles add column if not exists preferences jsonb not null default '{}'::jsonb;
alter table public.member_profiles add column if not exists updated_at timestamptz not null default now();

create unique index if not exists member_profiles_campai_contact_id_key
  on public.member_profiles (campai_contact_id)
  where campai_contact_id is not null;
create unique index if not exists member_profiles_campai_member_number_key
  on public.member_profiles (campai_member_number)
  where campai_member_number is not null;

alter table public.member_profiles enable row level security;

drop policy if exists "Users can read own member profile" on public.member_profiles;
drop policy if exists "Users can insert own member profile" on public.member_profiles;
drop policy if exists "Users can update own member profile" on public.member_profiles;

create policy "Users can read own member profile"
on public.member_profiles
for select
using (auth.uid() = user_id);

-- Schreiben nur serverseitig (Service-Role): sonst könnten Mitglieder
-- Campai-Kontakt und -Namen selbst setzen.
revoke insert, update, delete on public.member_profiles from anon, authenticated;

-- Rollen mit Geltungsbereich. Welche Rolle was darf, steht im Code
-- (src/lib/access/role-config.ts) — hier nur, wer welche Rolle wo hat.
-- Geprüft wird in der App; Vergabe und Übersichten laufen danach mit dem
-- Service-Role-Client.
create table if not exists public.scopes (
  id text primary key check (id ~ '^[a-z0-9-]+$'),
  name text not null,
  type text not null check (type in ('werkbereich', 'projekt')),
  -- Zweistellige Campai-Kostenstelle 2; darüber filtert die Buchhaltung.
  campai_cost_center text unique check (campai_cost_center ~ '^[0-9]{2}$'),
  created_at timestamptz not null default now()
);

alter table public.scopes enable row level security;

drop policy if exists "Authenticated users can read scopes" on public.scopes;
create policy "Authenticated users can read scopes"
on public.scopes
for select
to authenticated
using (true);

-- Werkbereiche und Projekte der Übersichtsseite /werkbereiche. Buchdruck und
-- Metall sind inaktiv und fehlen bewusst.
insert into public.scopes (id, name, type, campai_cost_center) values
  ('3d-druck', '3D Druck', 'werkbereich', '51'),
  ('siebdruck', 'Siebdruck', 'werkbereich', '52'),
  ('beton', 'Beton', 'werkbereich', '53'),
  ('cnc', 'CNC', 'werkbereich', '54'),
  ('elektronik', 'Elektronik', 'werkbereich', '55'),
  ('darkroom', 'Darkroom', 'werkbereich', '56'),
  ('holz', 'Holz', 'werkbereich', '57'),
  ('kunststoffschmiede', 'Kunststoffschmiede', 'werkbereich', '58'),
  ('laser', 'Laser', 'werkbereich', '59'),
  ('neuweltbib', 'Neuweltbib', 'werkbereich', '60'),
  ('printshop', 'Printshop', 'werkbereich', '61'),
  ('textil', 'Textil', 'werkbereich', '62'),
  ('materialvermittlung', 'Materialvermittlung', 'werkbereich', '63'),
  ('riso', 'Riso', 'werkbereich', '64'),
  ('aenderei', 'Änderei', 'projekt', '70'),
  ('forum', 'FOR:UM', 'projekt', '73'),
  ('tools2go', 'Tools2Go', 'projekt', '78'),
  ('vhc', 'VHC', 'projekt', '80')
on conflict (id) do update
set name = excluded.name,
    type = excluded.type,
    campai_cost_center = excluded.campai_cost_center;

create table if not exists public.role_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role ~ '^[a-z_]+$'),
  -- null = global
  scope_id text references public.scopes (id) on delete cascade,
  -- Vorbereitet für ein späteres Vergaberecht; derzeit ungenutzt.
  can_grant boolean not null default false,
  granted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index if not exists role_assignments_user_role_scope_key
  on public.role_assignments (user_id, role, coalesce(scope_id, ''));
create index if not exists role_assignments_scope_id_idx
  on public.role_assignments (scope_id);

alter table public.role_assignments enable row level security;

drop policy if exists "Users can read own role assignments"
  on public.role_assignments;
create policy "Users can read own role assignments"
on public.role_assignments
for select
to authenticated
using (user_id = auth.uid());

-- Der letzte globale Admin bleibt. Gilt auch, wenn sein auth.users-Eintrag
-- gelöscht wird (on delete cascade).
create or replace function public.prevent_removing_last_global_admin()
returns trigger
language plpgsql
as $$
begin
  if old.role <> 'admin' or old.scope_id is not null then
    return coalesce(new, old);
  end if;

  if tg_op = 'UPDATE' and new.role = 'admin' and new.scope_id is null then
    return new;
  end if;

  -- Zwei gleichzeitige Entzüge dürfen nicht beide durchrutschen.
  perform pg_advisory_xact_lock(hashtext('role_assignments_global_admin'));

  if not exists (
    select 1
    from public.role_assignments
    where role = 'admin'
      and scope_id is null
      and id <> old.id
  ) then
    raise exception 'Der letzte globale Admin kann nicht entfernt werden.'
      using errcode = 'P0001';
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists role_assignments_keep_last_global_admin
  on public.role_assignments;
create trigger role_assignments_keep_last_global_admin
before update or delete on public.role_assignments
for each row
execute function public.prevent_removing_last_global_admin();

-- Newsletter-Entwürfe: newsletter.manage prüft die App; die RLS erlaubt
-- jedem nur die eigenen Entwürfe.
create table if not exists public.newsletter_drafts (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users (id) on delete cascade,
  name text not null,
  design text not null default 'konglomerat'
    check (design in ('konglomerat', 'volkshaus-cotta')),
  content jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists newsletter_drafts_created_by_updated_at_idx
  on public.newsletter_drafts (created_by, updated_at desc);

alter table public.newsletter_drafts enable row level security;

grant select, insert, update, delete
  on public.newsletter_drafts
  to authenticated;
grant all
  on public.newsletter_drafts
  to service_role;

drop policy if exists "Owners can read own newsletter drafts"
  on public.newsletter_drafts;
drop policy if exists "Owners can insert own newsletter drafts"
  on public.newsletter_drafts;
drop policy if exists "Owners can update own newsletter drafts"
  on public.newsletter_drafts;
drop policy if exists "Owners can delete own newsletter drafts"
  on public.newsletter_drafts;

create policy "Owners can read own newsletter drafts"
on public.newsletter_drafts
for select
using (created_by = auth.uid());

create policy "Owners can insert own newsletter drafts"
on public.newsletter_drafts
for insert
with check (created_by = auth.uid());

create policy "Owners can update own newsletter drafts"
on public.newsletter_drafts
for update
using (created_by = auth.uid())
with check (created_by = auth.uid());

create policy "Owners can delete own newsletter drafts"
on public.newsletter_drafts
for delete
using (created_by = auth.uid());

-- Volkshaus-Buchungen liest und schreibt die App nur mit dem
-- Service-Role-Client; ohne Policies bleiben sie für alle anderen zu.
drop policy if exists "Admins can read VHC bookings" on public.volkshaus_booking_requests;
drop policy if exists "Admins can update VHC bookings" on public.volkshaus_booking_requests;
drop policy if exists "Admins can read VHC booking events" on public.volkshaus_booking_events;
drop policy if exists "VHC team can read bookings" on public.volkshaus_booking_requests;
drop policy if exists "VHC team can update bookings" on public.volkshaus_booking_requests;
drop policy if exists "VHC team can read booking events" on public.volkshaus_booking_events;

create table if not exists public.access_code_inbox (
  id uuid primary key default gen_random_uuid(),
  sender text,
  recipient text,
  subject text,
  access_code text,
  extracted_from text not null default 'none',
  body_preview text,
  raw_payload jsonb,
  created_at timestamptz not null default now(),
  constraint access_code_inbox_extracted_from_check
    check (extracted_from in ('subject', 'body', 'none'))
);

alter table public.access_code_inbox enable row level security;

drop policy if exists "Authenticated users can read access code inbox" on public.access_code_inbox;
drop policy if exists "Authenticated users can insert access code inbox" on public.access_code_inbox;
drop policy if exists "Authenticated users can update access code inbox" on public.access_code_inbox;
drop policy if exists "Authenticated users can delete access code inbox" on public.access_code_inbox;

create policy "Authenticated users can read access code inbox"
on public.access_code_inbox
for select
using (auth.role() = 'authenticated');

create index if not exists access_code_inbox_created_at_idx
  on public.access_code_inbox (created_at desc);

with normalized_member_profiles as (
  select
    users.id as user_id,
    nullif(btrim(users.raw_user_meta_data ->> 'campai_contact_id'), '') as campai_contact_id,
    nullif(btrim(users.raw_user_meta_data ->> 'campai_member_number'), '') as campai_member_number,
    case
      when nullif(btrim(users.raw_user_meta_data ->> 'campai_debtor_account'), '') is null then null
      else (users.raw_user_meta_data ->> 'campai_debtor_account')::integer
    end as campai_debtor_account,
    case
      when jsonb_typeof(users.raw_user_meta_data -> 'campai_segments') = 'array' then array(
        select jsonb_array_elements_text(users.raw_user_meta_data -> 'campai_segments')
      )
      when jsonb_typeof(users.raw_user_meta_data -> 'campai_segments') = 'string' then array[
        users.raw_user_meta_data ->> 'campai_segments'
      ]
      else '{}'::text[]
    end as campai_segments,
    nullif(btrim(users.raw_user_meta_data ->> 'campai_name'), '') as campai_name,
    nullif(btrim(users.raw_user_meta_data ->> 'avatar_url'), '') as avatar_url,
    nullif(btrim(users.raw_user_meta_data ->> 'short_bio'), '') as short_bio
  from auth.users as users
)
insert into public.member_profiles (
  user_id,
  campai_contact_id,
  campai_member_number,
  campai_debtor_account,
  campai_segments,
  campai_name,
  avatar_url,
  short_bio
)
select
  user_id,
  campai_contact_id,
  campai_member_number,
  campai_debtor_account,
  campai_segments,
  campai_name,
  avatar_url,
  short_bio
from normalized_member_profiles
where campai_contact_id is not null
  or campai_member_number is not null
  or campai_debtor_account is not null
  or array_length(campai_segments, 1) is not null
  or campai_name is not null
  or avatar_url is not null
  or short_bio is not null
on conflict (user_id)
do update set
  campai_contact_id = excluded.campai_contact_id,
  campai_member_number = excluded.campai_member_number,
  campai_debtor_account = excluded.campai_debtor_account,
  campai_segments = excluded.campai_segments,
  campai_name = excluded.campai_name,
  avatar_url = excluded.avatar_url,
  short_bio = excluded.short_bio,
  updated_at = now();

drop table if exists public.registration_invites;

with resource_pretty_migration_base as (
  select
    id as resource_id,
    coalesce(
      nullif(
        trim(
          both '-'
          from regexp_replace(
            regexp_replace(
              replace(
                replace(
                  replace(
                    replace(lower(trim(name)), 'ä', 'ae'),
                    'ö',
                    'oe'
                  ),
                  'ü',
                  'ue'
                ),
                'ß',
                'ss'
              ),
              '[^a-z0-9]+',
              '-',
              'g'
            ),
            '-+',
            '-',
            'g'
          )
        ),
        ''
      ),
      'resource-' || left(id::text, 8)
    ) as base_slug
  from public.resources
), resource_pretty_migration_ranked as (
  select
    resource_id,
    case
      when row_number() over (partition by base_slug order by resource_id) = 1
        then base_slug
      else base_slug || '-' || row_number() over (partition by base_slug order by resource_id)
    end as pretty_title
  from resource_pretty_migration_base
), resource_pretty_migration_changed as (
  select
    resources.id as resource_id,
    resources.pretty_title as previous_pretty_title,
    ranked.pretty_title as next_pretty_title
  from public.resources as resources
  join resource_pretty_migration_ranked as ranked
    on ranked.resource_id = resources.id
  where coalesce(resources.pretty_title, '') <> ranked.pretty_title
)
insert into public.resource_pretty_titles (resource_id, pretty_title, is_current)
select resource_id, previous_pretty_title, false
from resource_pretty_migration_changed
where previous_pretty_title is not null and previous_pretty_title <> ''
on conflict (resource_id, pretty_title)
do nothing;

with resource_pretty_migration_base as (
  select
    id as resource_id,
    coalesce(
      nullif(
        trim(
          both '-'
          from regexp_replace(
            regexp_replace(
              replace(
                replace(
                  replace(
                    replace(lower(trim(name)), 'ä', 'ae'),
                    'ö',
                    'oe'
                  ),
                  'ü',
                  'ue'
                ),
                'ß',
                'ss'
              ),
              '[^a-z0-9]+',
              '-',
              'g'
            ),
            '-+',
            '-',
            'g'
          )
        ),
        ''
      ),
      'resource-' || left(id::text, 8)
    ) as base_slug
  from public.resources
), resource_pretty_migration_ranked as (
  select
    resource_id,
    case
      when row_number() over (partition by base_slug order by resource_id) = 1
        then base_slug
      else base_slug || '-' || row_number() over (partition by base_slug order by resource_id)
    end as pretty_title
  from resource_pretty_migration_base
), resource_pretty_migration_changed as (
  select
    resources.id as resource_id,
    resources.pretty_title as previous_pretty_title,
    ranked.pretty_title as next_pretty_title
  from public.resources as resources
  join resource_pretty_migration_ranked as ranked
    on ranked.resource_id = resources.id
  where coalesce(resources.pretty_title, '') <> ranked.pretty_title
)
insert into public.resource_pretty_titles (resource_id, pretty_title, is_current)
select resource_id, next_pretty_title, true
from resource_pretty_migration_changed
on conflict (resource_id, pretty_title)
do update set is_current = excluded.is_current;

with resource_pretty_migration_base as (
  select
    id as resource_id,
    coalesce(
      nullif(
        trim(
          both '-'
          from regexp_replace(
            regexp_replace(
              replace(
                replace(
                  replace(
                    replace(lower(trim(name)), 'ä', 'ae'),
                    'ö',
                    'oe'
                  ),
                  'ü',
                  'ue'
                ),
                'ß',
                'ss'
              ),
              '[^a-z0-9]+',
              '-',
              'g'
            ),
            '-+',
            '-',
            'g'
          )
        ),
        ''
      ),
      'resource-' || left(id::text, 8)
    ) as base_slug
  from public.resources
), resource_pretty_migration_ranked as (
  select
    resource_id,
    case
      when row_number() over (partition by base_slug order by resource_id) = 1
        then base_slug
      else base_slug || '-' || row_number() over (partition by base_slug order by resource_id)
    end as pretty_title
  from resource_pretty_migration_base
), resource_pretty_migration_changed as (
  select
    resources.id as resource_id,
    resources.pretty_title as previous_pretty_title,
    ranked.pretty_title as next_pretty_title
  from public.resources as resources
  join resource_pretty_migration_ranked as ranked
    on ranked.resource_id = resources.id
  where coalesce(resources.pretty_title, '') <> ranked.pretty_title
)
update public.resource_pretty_titles as resource_pretty_titles
set is_current = false
from resource_pretty_migration_changed as changed
where resource_pretty_titles.resource_id = changed.resource_id
  and resource_pretty_titles.pretty_title <> changed.next_pretty_title
  and resource_pretty_titles.is_current = true;

with resource_pretty_migration_base as (
  select
    id as resource_id,
    coalesce(
      nullif(
        trim(
          both '-'
          from regexp_replace(
            regexp_replace(
              replace(
                replace(
                  replace(
                    replace(lower(trim(name)), 'ä', 'ae'),
                    'ö',
                    'oe'
                  ),
                  'ü',
                  'ue'
                ),
                'ß',
                'ss'
              ),
              '[^a-z0-9]+',
              '-',
              'g'
            ),
            '-+',
            '-',
            'g'
          )
        ),
        ''
      ),
      'resource-' || left(id::text, 8)
    ) as base_slug
  from public.resources
), resource_pretty_migration_ranked as (
  select
    resource_id,
    case
      when row_number() over (partition by base_slug order by resource_id) = 1
        then base_slug
      else base_slug || '-' || row_number() over (partition by base_slug order by resource_id)
    end as pretty_title
  from resource_pretty_migration_base
), resource_pretty_migration_changed as (
  select
    resources.id as resource_id,
    resources.pretty_title as previous_pretty_title,
    ranked.pretty_title as next_pretty_title
  from public.resources as resources
  join resource_pretty_migration_ranked as ranked
    on ranked.resource_id = resources.id
  where coalesce(resources.pretty_title, '') <> ranked.pretty_title
)
update public.resources as resources
set pretty_title = changed.next_pretty_title
from resource_pretty_migration_changed as changed
where resources.id = changed.resource_id;

update public.resources
set map_features =
  case
    when map_features is null or jsonb_typeof(map_features) <> 'array'
      then jsonb_build_array(
        jsonb_build_object(
          'id', 'gps-point',
          'layer', 'location',
          'geometryType', 'Point',
          'point', jsonb_build_array(gps_longitude, gps_latitude)
        )
      )
    when not exists (
      select 1
      from jsonb_array_elements(map_features) as feature
      where feature ->> 'id' = 'gps-point'
    )
      then jsonb_build_array(
        jsonb_build_object(
          'id', 'gps-point',
          'layer', 'location',
          'geometryType', 'Point',
          'point', jsonb_build_array(gps_longitude, gps_latitude)
        )
      ) || map_features
    else map_features
  end
where gps_latitude is not null
  and gps_longitude is not null;

alter table public.resources drop column if exists related_resources;

alter table public.resources enable row level security;

drop policy if exists "Authenticated users can read resources" on public.resources;
drop policy if exists "Owners can insert resources" on public.resources;
drop policy if exists "Members can insert own resources" on public.resources;
drop policy if exists "Owners can update resources" on public.resources;
drop policy if exists "Owners can delete resources" on public.resources;
drop policy if exists "Owners can delete own showcases" on public.resources;

create policy "Authenticated users can read resources"
on public.resources
for select
using (
  auth.role() = 'authenticated'
  and (
    not coalesce(is_private, false)
    or owner_id = auth.uid()
  )
);

-- Anlegen darf jedes Mitglied, eigene Einträge bearbeiten auch. Fremde
-- bearbeiten (Rolle Inventar bzw. Showcase) und Inventar löschen laufen nach
-- der Prüfung in der App über den Service-Role-Client.
create policy "Members can insert own resources"
on public.resources
for insert
with check (auth.uid() = owner_id);

create policy "Owners can update resources"
on public.resources
for update
using (owner_id = auth.uid())
with check (owner_id = auth.uid());

create policy "Owners can delete own showcases"
on public.resources
for delete
using (
  owner_id = auth.uid()
  and lower(btrim(coalesce(type, ''))) = 'project'
);

create table if not exists public.resource_links (
  resource_a uuid not null references public.resources (id) on delete cascade,
  resource_b uuid not null references public.resources (id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint resource_links_pk primary key (resource_a, resource_b),
  constraint resource_links_order check (resource_a < resource_b)
);

alter table public.resource_links enable row level security;
alter table public.resource_pretty_titles enable row level security;

drop policy if exists "Authenticated users can read resource links" on public.resource_links;
drop policy if exists "Authorized users can insert resource links" on public.resource_links;
drop policy if exists "Authorized users can delete resource links" on public.resource_links;
drop policy if exists "Authenticated users can read resource pretty titles" on public.resource_pretty_titles;
drop policy if exists "Authorized users can insert resource pretty titles" on public.resource_pretty_titles;
drop policy if exists "Authorized users can update resource pretty titles" on public.resource_pretty_titles;
drop policy if exists "Authorized users can delete resource pretty titles" on public.resource_pretty_titles;
drop policy if exists "Owners can insert resource links" on public.resource_links;
drop policy if exists "Owners can delete resource links" on public.resource_links;
drop policy if exists "Owners can insert resource pretty titles" on public.resource_pretty_titles;
drop policy if exists "Owners can update resource pretty titles" on public.resource_pretty_titles;
drop policy if exists "Owners can delete resource pretty titles" on public.resource_pretty_titles;

create policy "Authenticated users can read resource links"
on public.resource_links
for select
using (
  auth.role() = 'authenticated'
  and exists (
    select 1
    from public.resources r
    where r.id = resource_a
      and (
        not coalesce(r.is_private, false)
        or r.owner_id = auth.uid()
      )
  )
  and exists (
    select 1
    from public.resources r
    where r.id = resource_b
      and (
        not coalesce(r.is_private, false)
        or r.owner_id = auth.uid()
      )
  )
);

create policy "Owners can insert resource links"
on public.resource_links
for insert
with check (
  exists (
    select 1
    from public.resources r
    where (r.id = resource_a or r.id = resource_b)
      and r.owner_id = auth.uid()
  )
);

create policy "Owners can delete resource links"
on public.resource_links
for delete
using (
  exists (
    select 1
    from public.resources r
    where (r.id = resource_a or r.id = resource_b)
      and r.owner_id = auth.uid()
  )
);

create policy "Authenticated users can read resource pretty titles"
on public.resource_pretty_titles
for select
using (
  auth.role() = 'authenticated'
  and exists (
    select 1
    from public.resources r
    where r.id = resource_id
      and (
        not coalesce(r.is_private, false)
        or r.owner_id = auth.uid()
      )
  )
);

create policy "Owners can insert resource pretty titles"
on public.resource_pretty_titles
for insert
with check (
  exists (
    select 1
    from public.resources r
    where r.id = resource_id
      and r.owner_id = auth.uid()
  )
);

create policy "Owners can update resource pretty titles"
on public.resource_pretty_titles
for update
using (
  exists (
    select 1
    from public.resources r
    where r.id = resource_id
      and r.owner_id = auth.uid()
  )
)
with check (
  exists (
    select 1
    from public.resources r
    where r.id = resource_id
      and r.owner_id = auth.uid()
  )
);

create policy "Owners can delete resource pretty titles"
on public.resource_pretty_titles
for delete
using (
  exists (
    select 1
    from public.resources r
    where r.id = resource_id
      and r.owner_id = auth.uid()
  )
);

create index if not exists resource_links_resource_a_idx on public.resource_links (resource_a);
create index if not exists resource_links_resource_b_idx on public.resource_links (resource_b);

with pretty_title_normalization_base as (
  select
    resources.id as resource_id,
    resources.pretty_title as previous_pretty_title,
    coalesce(
      nullif(
        trim(
          both '-'
          from regexp_replace(
            regexp_replace(
              replace(
                replace(
                  replace(
                    replace(
                      lower(
                        trim(
                          coalesce(
                            nullif(resources.pretty_title, ''),
                            resources.name,
                            'resource-' || left(resources.id::text, 8)
                          )
                        )
                      ),
                      'ä',
                      'ae'
                    ),
                    'ö',
                    'oe'
                  ),
                  'ü',
                  'ue'
                ),
                'ß',
                'ss'
              ),
              '[^a-z0-9]+',
              '-',
              'g'
            ),
            '-+',
            '-',
            'g'
          )
        ),
        ''
      ),
      'resource-' || left(resources.id::text, 8)
    ) as base_slug
  from public.resources as resources
), pretty_title_normalization_ranked as (
  select
    resource_id,
    previous_pretty_title,
    case
      when row_number() over (partition by base_slug order by resource_id) = 1
        then base_slug
      else base_slug || '-' || row_number() over (partition by base_slug order by resource_id)
    end as next_pretty_title
  from pretty_title_normalization_base
), pretty_title_normalization_changed as (
  select
    resource_id,
    previous_pretty_title,
    next_pretty_title
  from pretty_title_normalization_ranked
  where coalesce(previous_pretty_title, '') <> next_pretty_title
)
insert into public.resource_pretty_titles (resource_id, pretty_title, is_current)
select resource_id, previous_pretty_title, false
from pretty_title_normalization_changed
where previous_pretty_title is not null and previous_pretty_title <> ''
on conflict (resource_id, pretty_title)
do nothing;

with pretty_title_normalization_base as (
  select
    resources.id as resource_id,
    resources.pretty_title as previous_pretty_title,
    coalesce(
      nullif(
        trim(
          both '-'
          from regexp_replace(
            regexp_replace(
              replace(
                replace(
                  replace(
                    replace(
                      lower(
                        trim(
                          coalesce(
                            nullif(resources.pretty_title, ''),
                            resources.name,
                            'resource-' || left(resources.id::text, 8)
                          )
                        )
                      ),
                      'ä',
                      'ae'
                    ),
                    'ö',
                    'oe'
                  ),
                  'ü',
                  'ue'
                ),
                'ß',
                'ss'
              ),
              '[^a-z0-9]+',
              '-',
              'g'
            ),
            '-+',
            '-',
            'g'
          )
        ),
        ''
      ),
      'resource-' || left(resources.id::text, 8)
    ) as base_slug
  from public.resources as resources
), pretty_title_normalization_ranked as (
  select
    resource_id,
    previous_pretty_title,
    case
      when row_number() over (partition by base_slug order by resource_id) = 1
        then base_slug
      else base_slug || '-' || row_number() over (partition by base_slug order by resource_id)
    end as next_pretty_title
  from pretty_title_normalization_base
), pretty_title_normalization_changed as (
  select
    resource_id,
    previous_pretty_title,
    next_pretty_title
  from pretty_title_normalization_ranked
  where coalesce(previous_pretty_title, '') <> next_pretty_title
)
insert into public.resource_pretty_titles (resource_id, pretty_title, is_current)
select resource_id, next_pretty_title, true
from pretty_title_normalization_changed
on conflict (resource_id, pretty_title)
do update set is_current = excluded.is_current;

with pretty_title_normalization_base as (
  select
    resources.id as resource_id,
    resources.pretty_title as previous_pretty_title,
    coalesce(
      nullif(
        trim(
          both '-'
          from regexp_replace(
            regexp_replace(
              replace(
                replace(
                  replace(
                    replace(
                      lower(
                        trim(
                          coalesce(
                            nullif(resources.pretty_title, ''),
                            resources.name,
                            'resource-' || left(resources.id::text, 8)
                          )
                        )
                      ),
                      'ä',
                      'ae'
                    ),
                    'ö',
                    'oe'
                  ),
                  'ü',
                  'ue'
                ),
                'ß',
                'ss'
              ),
              '[^a-z0-9]+',
              '-',
              'g'
            ),
            '-+',
            '-',
            'g'
          )
        ),
        ''
      ),
      'resource-' || left(resources.id::text, 8)
    ) as base_slug
  from public.resources as resources
), pretty_title_normalization_ranked as (
  select
    resource_id,
    previous_pretty_title,
    case
      when row_number() over (partition by base_slug order by resource_id) = 1
        then base_slug
      else base_slug || '-' || row_number() over (partition by base_slug order by resource_id)
    end as next_pretty_title
  from pretty_title_normalization_base
), pretty_title_normalization_changed as (
  select
    resource_id,
    previous_pretty_title,
    next_pretty_title
  from pretty_title_normalization_ranked
  where coalesce(previous_pretty_title, '') <> next_pretty_title
)
update public.resource_pretty_titles as resource_pretty_titles
set is_current = false
from pretty_title_normalization_changed as changed
where resource_pretty_titles.resource_id = changed.resource_id
  and resource_pretty_titles.pretty_title <> changed.next_pretty_title
  and resource_pretty_titles.is_current = true;

with pretty_title_normalization_base as (
  select
    resources.id as resource_id,
    resources.pretty_title as previous_pretty_title,
    coalesce(
      nullif(
        trim(
          both '-'
          from regexp_replace(
            regexp_replace(
              replace(
                replace(
                  replace(
                    replace(
                      lower(
                        trim(
                          coalesce(
                            nullif(resources.pretty_title, ''),
                            resources.name,
                            'resource-' || left(resources.id::text, 8)
                          )
                        )
                      ),
                      'ä',
                      'ae'
                    ),
                    'ö',
                    'oe'
                  ),
                  'ü',
                  'ue'
                ),
                'ß',
                'ss'
              ),
              '[^a-z0-9]+',
              '-',
              'g'
            ),
            '-+',
            '-',
            'g'
          )
        ),
        ''
      ),
      'resource-' || left(resources.id::text, 8)
    ) as base_slug
  from public.resources as resources
), pretty_title_normalization_ranked as (
  select
    resource_id,
    previous_pretty_title,
    case
      when row_number() over (partition by base_slug order by resource_id) = 1
        then base_slug
      else base_slug || '-' || row_number() over (partition by base_slug order by resource_id)
    end as next_pretty_title
  from pretty_title_normalization_base
), pretty_title_normalization_changed as (
  select
    resource_id,
    previous_pretty_title,
    next_pretty_title
  from pretty_title_normalization_ranked
  where coalesce(previous_pretty_title, '') <> next_pretty_title
)
update public.resources as resources
set pretty_title = changed.next_pretty_title
from pretty_title_normalization_changed as changed
where resources.id = changed.resource_id;

update public.resource_pretty_titles as resource_pretty_titles
set is_current = resource_pretty_titles.pretty_title = resources.pretty_title
from public.resources as resources
where resources.id = resource_pretty_titles.resource_id;

-- Ehrenamtsbonus: aktive Mitglieder beantragen für ehrenamtliches Engagement
-- entweder 10 Zugangstage pro Quartal oder uneingeschränkten Zugang. Ein
-- Vorstandsmitglied entscheidet allein — es wird nicht abgestimmt, festgehalten
-- wird nur, wer entschieden hat.
--
-- Ein bestehendes Abo wird für den Bonuszeitraum pausiert und durch die
-- beantragte Option ersetzt. Was eine Bewilligung auslöst, hängt damit allein
-- am Zugang, den das Mitglied beim Einreichen hatte — dieser Zugang wird
-- mitgeschrieben und nicht später neu ermittelt. Der Beitragsstand dagegen
-- steht nicht hier: er kommt live aus Campai (offene Forderung des Debitors).
create table if not exists public.ehrenamtsbonus_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'in_review'
    check (status in ('in_review', 'approved', 'rejected', 'cancelled')),
  -- Momentaufnahme aus den Systemdaten beim Einreichen; im Formular steht sie
  -- dem Mitglied nur lesend gegenüber.
  current_access text not null
    check (current_access in ('keine_karte', 'punktekarte', 'abo_klein', 'abo_gross')),
  -- „anerkennung" ändert nichts am Zugang: der Antrag läuft trotzdem durch die
  -- Prüfung und ist die Grundlage für das Abzeichen im Profil.
  requested_option text not null
    check (requested_option in ('tage_10', 'unbegrenzt', 'anerkennung')),
  -- Mehrfachauswahl: wo im Verein war das Mitglied aktiv?
  werkbereiche text[] not null default '{}'::text[],
  -- Der Bonus wirkt immer ab Quartalsbeginn und ist befristet.
  valid_from date not null,
  valid_until date not null,
  reason text not null,
  decision_note text,
  -- Wer entschieden hat. Bleibt beim Löschen des Kontos leer, die Entscheidung
  -- selbst bleibt bestehen — deshalb prüft der Constraint unten nur das Datum.
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  -- Stornierung eines angenommenen Bonus: immer mit Begründung, die das
  -- Mitglied in seiner Antragsliste liest. `decided_at` bleibt dabei stehen —
  -- storniert wird nur, worüber schon entschieden war.
  cancellation_note text,
  cancelled_by uuid references auth.users (id) on delete set null,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  constraint ehrenamtsbonus_validity_order check (valid_until > valid_from),
  constraint ehrenamtsbonus_werkbereiche_present
    check (cardinality(werkbereiche) > 0),
  constraint ehrenamtsbonus_decision_complete check (
    (status = 'in_review' and decided_at is null)
    or (status <> 'in_review' and decided_at is not null)
  ),
  constraint ehrenamtsbonus_cancellation_complete check (
    (status = 'cancelled'
      and cancelled_at is not null
      and cancellation_note is not null)
    or (status <> 'cancelled' and cancelled_at is null)
  )
);

create index if not exists ehrenamtsbonus_requests_user_idx
  on public.ehrenamtsbonus_requests (user_id, created_at desc);
create index if not exists ehrenamtsbonus_requests_status_idx
  on public.ehrenamtsbonus_requests (status, valid_until);

alter table public.ehrenamtsbonus_requests enable row level security;

drop policy if exists "Users can read own ehrenamtsbonus requests"
  on public.ehrenamtsbonus_requests;
drop policy if exists "Users can insert own ehrenamtsbonus requests"
  on public.ehrenamtsbonus_requests;
drop policy if exists "Vorstand can read ehrenamtsbonus requests"
  on public.ehrenamtsbonus_requests;
drop policy if exists "Vorstand can update ehrenamtsbonus requests"
  on public.ehrenamtsbonus_requests;

create policy "Users can read own ehrenamtsbonus requests"
on public.ehrenamtsbonus_requests
for select
using (auth.uid() = user_id);

-- Ein Mitglied darf einen Antrag stellen, aber nicht entscheiden: alles, was
-- zur Entscheidung gehört, muss beim Einfügen leer sein. Ohne diese Bedingung
-- könnte ein Mitglied am API-Weg vorbei eine Zeile mit status = 'approved'
-- einfügen — die Route ist nicht die Grenze, die Policy ist es.
create policy "Users can insert own ehrenamtsbonus requests"
on public.ehrenamtsbonus_requests
for insert
with check (
  auth.uid() = user_id
  and status = 'in_review'
  and decision_note is null
  and decided_by is null
  and decided_at is null
);

-- Alle Anträge sieht und entscheidet nur der Vorstand (ehrenamtsbonus.manage);
-- das prüft die App und schreibt dann mit dem Service-Role-Client.

-- Mitgliedsanträge von /registration. Der Vorstand prüft sie unter Vorstand →
-- Anträge, kann sie korrigieren, Rückfragen stellen und sie annehmen oder
-- ablehnen. Erst beim Annehmen entsteht das Mitglied in Campai (Kontakt,
-- Debitor, Verträge, Rechnung); bis dahin lebt der Antrag nur hier.
--
-- Eine Tabelle, kein Ereignisprotokoll: `submitted_data` hält die Einreichung
-- unverändert fest, `data` den korrigierten Stand — was geändert wurde, ergibt
-- der Vergleich. `history` sagt nur, wer wann was getan hat. `campai` sammelt
-- die IDs der Schritte beim Annehmen, damit ein erneuter Klick nach einem
-- Fehler dort weitermacht, wo er abbrach.
create table if not exists public.membership_applications (
  id uuid primary key default gen_random_uuid(),
  -- Fortlaufend je Jahr: A-2026-001. Vergibt der Trigger unten.
  number text not null unique,
  status text not null default 'pending'
    check (status in (
      'pending', 'inquiry', 'invoice_draft', 'welcomed', 'completed', 'rejected'
    )),
  -- Für Liste und Suche aus `data` gespiegelt.
  email text not null,
  first_name text not null,
  last_name text not null,
  submitted_data jsonb not null,
  data jsonb not null,
  -- PNG-Data-URLs; geleert, sobald der Antrag als PDF in Campai liegt.
  signatures jsonb,
  campai jsonb not null default '{}'::jsonb,
  -- Abgehakte Aufnahme-Schritte: Roseguarden, Zahlung, Zugangskarte.
  checklist jsonb not null default '{}'::jsonb,
  rejection_reason text,
  history jsonb not null default '[]'::jsonb,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint membership_applications_rejection_reason check (
    status <> 'rejected' or length(btrim(coalesce(rejection_reason, ''))) > 0
  )
);

-- Admin-only printer automation (20261024150000).
-- Browser clients have no direct access. All operations go through admin-gated
-- routes or the separately authenticated worker. Camera/files stay private.
create table if not exists public.printer_automation_templates (
  id uuid primary key default gen_random_uuid(),
  printer_id text not null,
  name text not null check (char_length(name) between 1 and 120),
  file_name text not null,
  storage_path text not null unique,
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  model text not null,
  plate integer not null check (plate between 1 and 100),
  use_ams boolean not null default false,
  ams_mapping integer[] not null default '{}',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists public.printer_automations (
  series_paused boolean not null default false,
  clearance_notice_revision bigint,
  clearance_check text,
  printer_id text primary key,
  template_id uuid references public.printer_automation_templates(id),
  mode text not null default 'off' check (mode in ('off','observe','armed')),
  phase text not null default 'watching' check (phase in ('watching','awaiting_start','printing','blocked')),
  remaining_runs integer not null default 1 check (remaining_runs between 0 and 100),
  authorized_by uuid references auth.users(id) on delete set null,
  revision bigint not null default 1,
  idle_since timestamptz,
  last_observed_at timestamptz,
  clear_since timestamptz,
  last_image_hash text,
  last_image_at timestamptz,
  last_verdict jsonb,
  last_message text not null default 'Ausgeschaltet',
  last_run_id uuid,
  dispatched_at timestamptz,
  checked_at timestamptz,
  lease_token uuid,
  lease_until timestamptz,
  updated_at timestamptz not null default now()
);
create table if not exists public.printer_automation_runs (
  id uuid primary key,
  printer_id text not null references public.printer_automations(printer_id),
  template_id uuid not null references public.printer_automation_templates(id),
  state text not null check (state in ('dispatching','accepted','printing','completed','rejected','unknown')),
  message text not null,
  created_at timestamptz not null default now()
);
create index if not exists printer_automation_runs_created_at_idx on public.printer_automation_runs(created_at desc);
alter table public.printer_automation_templates enable row level security;
alter table public.printer_automations enable row level security;
alter table public.printer_automation_runs enable row level security;
revoke all on public.printer_automation_templates, public.printer_automations, public.printer_automation_runs from anon, authenticated;
grant all on public.printer_automation_templates, public.printer_automations, public.printer_automation_runs to service_role;

insert into storage.buckets(id, name, public, file_size_limit)
values ('printer-automation', 'printer-automation', false, 52428800)
on conflict (id) do update set public = false, file_size_limit = 52428800;

-- Also protect against pre-existing broad storage policies in an installation.
drop policy if exists "Printer automation storage is server only" on storage.objects;
create policy "Printer automation storage is server only" on storage.objects
as restrictive for all to anon, authenticated
using (bucket_id <> 'printer-automation')
with check (bucket_id <> 'printer-automation');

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

create or replace function public.configure_printer_automation(p_printer text, p_template uuid, p_mode text,
  p_runs integer, p_user uuid, p_acknowledge boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare current_row public.printer_automations;
begin
  -- Serialize inserts and updates, including two concurrent first-time requests.
  perform pg_advisory_xact_lock(hashtextextended(p_printer, 0));
  select * into current_row from public.printer_automations where printer_id = p_printer for update;
  if p_mode <> 'off' then
    if current_row.phase in ('awaiting_start','printing','blocked') and not p_acknowledge then
      raise exception 'Previous dispatch must be checked before rearming';
    end if;
    if not exists(select 1 from public.printer_automation_templates where id = p_template and printer_id = p_printer) then
      raise exception 'Template does not belong to printer';
    end if;
  end if;
  insert into public.printer_automations(printer_id, template_id, mode, remaining_runs, authorized_by, last_message)
  values (p_printer, p_template, p_mode, p_runs, p_user, case when p_mode = 'off' then 'Ausgeschaltet' else 'Warte auf aktuelle Druckerdaten' end)
  on conflict (printer_id) do update set template_id = excluded.template_id, mode = excluded.mode,
    remaining_runs = excluded.remaining_runs, authorized_by = p_user,
    revision = public.printer_automations.revision + 1,
    phase = case when p_mode = 'off' then public.printer_automations.phase else 'watching' end,
    idle_since = null, last_observed_at = null, clear_since = null, last_verdict = null,
    last_image_hash = null, last_image_at = null,
    lease_token = null, lease_until = null, last_message = excluded.last_message, updated_at = now();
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

revoke all on function public.claim_printer_automation(text,uuid),
  public.configure_printer_automation(text,uuid,text,integer,uuid,boolean),
  public.reserve_printer_automation_run(text,uuid,bigint,uuid) from public, anon, authenticated;
grant execute on function public.claim_printer_automation(text,uuid),
  public.configure_printer_automation(text,uuid,text,integer,uuid,boolean),
  public.reserve_printer_automation_run(text,uuid,bigint,uuid) to service_role;

-- Material policy is saved atomically with the configuration revision/lease reset.
alter table public.printer_automations add column material_requirement jsonb not null
  default '{"type":"PETG","color":"000000","nozzle":0.4,"source":"auto"}'::jsonb
  check (coalesce(jsonb_typeof(material_requirement) = 'object'
    and material_requirement ?& array['type','color','nozzle','source']
    and material_requirement->>'type' in ('PETG','PLA','ABS','ASA','TPU','TPU-AMS','PA','PC')
    and material_requirement->>'color' ~ '^[0-9A-F]{6}$'
    and jsonb_typeof(material_requirement->'nozzle') = 'number'
    and material_requirement->>'nozzle' in ('0.2','0.4','0.6','0.8')
    and material_requirement->>'source' in ('auto','ams','external'), false));
drop function public.configure_printer_automation(text,uuid,text,integer,uuid,boolean);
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

revoke all on function public.configure_printer_automation(text,uuid,text,integer,uuid,boolean,jsonb) from public, anon, authenticated;
grant execute on function public.configure_printer_automation(text,uuid,text,integer,uuid,boolean,jsonb) to service_role;

create index if not exists membership_applications_status_idx
  on public.membership_applications (status, created_at desc);

create or replace function public.set_membership_application_number()
returns trigger
language plpgsql
as $$
declare
  year text := to_char(coalesce(new.created_at, now()), 'YYYY');
  next_number integer;
begin
  if new.number is not null then
    return new;
  end if;
  -- Zwei gleichzeitige Anträge sollen nicht dieselbe Nummer ziehen.
  perform pg_advisory_xact_lock(hashtext('membership_applications.number'));
  select coalesce(max(substring(number from 8)::integer), 0) + 1
    into next_number
    from public.membership_applications
    where number like 'A-' || year || '-%';
  new.number := 'A-' || year || '-' || lpad(next_number::text, 3, '0');
  return new;
end;
$$;

drop trigger if exists membership_applications_number
  on public.membership_applications;
create trigger membership_applications_number
  before insert on public.membership_applications
  for each row execute function public.set_membership_application_number();

-- Antragstellende haben kein Konto, der Vorstand arbeitet über die App: Zugriff
-- nur mit dem Service-Role-Client, nachdem die App members.onboarding geprüft
-- hat. Ohne Policy kommt sonst niemand an die Zeilen.
alter table public.membership_applications enable row level security;

-- Aufgabenlisten. Zuerst für den Vorstand (Leiste rechts unter Vorstand),
-- angelegt aber für beliebige Bereiche: `board` sagt, wem die Liste gehört —
-- 'vorstand' oder künftig z. B. 'scope:<scopeId>' für einen Werkbereich.
-- Wer welches Board sehen darf, entscheidet die App (src/lib/tasks/boards.ts).
create table if not exists public.task_projects (
  id uuid primary key default gen_random_uuid(),
  board text not null,
  name text not null check (length(btrim(name)) > 0),
  position integer not null default 0,
  created_at timestamptz not null default now(),
  unique (board, name)
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.task_projects (id) on delete cascade,
  title text not null check (length(btrim(title)) > 0),
  due_date date,
  -- 1 = Hoch, 2 = Mittel, 3 = Niedrig.
  priority smallint check (priority between 1 and 3),
  done_at timestamptz,
  done_by uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists tasks_project_idx on public.tasks (project_id, done_at);

insert into public.task_projects (board, name, position) values
  ('vorstand', 'Mitgliederverwaltung', 0),
  ('vorstand', 'Mitarbeiter', 1),
  ('vorstand', 'Allgemein', 2),
  ('buchhaltung', 'Überweisen', 0)
on conflict (board, name) do nothing;

-- Zugriff nur über den Service-Role-Client, nachdem die App das Board geprüft hat.
alter table public.task_projects enable row level security;
alter table public.tasks enable row level security;

-- Aktivitätslog unter Verwaltung → Admin → Log: was Verwaltung und Mitglieder
-- (Selfservice) in konglodigital ausgelöst haben und ob es geklappt hat — vor
-- allem, ob es in Campai ankam. Die App schreibt nach der Antwort (after()),
-- damit niemand darauf wartet. Ein Eintrag pro Aktion, nur angehängt.
create table if not exists public.activity_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  actor_user_id uuid references auth.users (id) on delete set null,
  -- Name zum Zeitpunkt der Aktion, damit gelöschte Konten lesbar bleiben.
  actor_name text,
  -- Bereich für den Filter, z. B. 'buchung', 'erstattung', 'tarif'.
  area text not null,
  -- Was genau, z. B. 'expense.create', 'tariff.change'.
  action text not null,
  status text not null check (status in ('ok', 'warning', 'error')),
  summary text not null,
  -- Campai-ID (Beleg, Kontakt) zum Nachschlagen.
  campai_ref text,
  -- Fehlermeldung, Campai-Antwort, Warnungen (gekürzt).
  detail jsonb
);

create index if not exists activity_log_created_at_idx
  on public.activity_log (created_at desc);
create index if not exists activity_log_problems_idx
  on public.activity_log (created_at desc) where status <> 'ok';

-- Zugriff nur über den Service-Role-Client, nachdem die App activity.view
-- geprüft hat.
alter table public.activity_log enable row level security;

-- Altes Rollenmodell: erst ganz am Ende, wenn keine Policy mehr daran hängt.
drop function if exists public.has_right(text);
drop table if exists public.user_access;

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
