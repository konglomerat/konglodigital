begin;

-- Shop unter /shop: Bestellungen und Warteliste. Die Produkte selbst pflegt
-- der Verein im Payload-CMS (Collection shop-products); hier steht nur, was
-- bestellt wurde, zu welchem Preis, und wie weit Zahlung und Abholung sind.
--
-- Bezahlt wird per PayPal (eigene Anbindung, Campai kann keine Online-Zahlung
-- per API anstoßen) oder per Vorkasse. In beiden Fällen entsteht eine
-- Campai-Rechnung; `campai` sammelt die IDs, damit ein erneuter Versuch nach
-- einem Fehler dort weitermacht, wo er abbrach.
create table if not exists public.shop_orders (
  id uuid primary key default gen_random_uuid(),
  -- Fortlaufend je Jahr: SB-2026-001. Vergibt der Trigger unten.
  number text not null unique,
  -- Steht in der Bestätigungs-URL; wer ihn kennt, sieht die Bestellung.
  public_token text not null unique
    default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  status text not null default 'awaiting_payment'
    check (status in (
      'awaiting_payment', 'paid', 'ready', 'picked_up', 'cancelled', 'expired'
    )),
  payment_method text not null
    check (payment_method in ('paypal', 'vorkasse')),
  first_name text not null,
  last_name text not null,
  email text not null,
  phone text,
  address_line text not null,
  zip text not null,
  city text not null,
  -- [{productId, slug, title, variant, unitCents, qty}] — Preise zum
  -- Bestellzeitpunkt, nicht aus dem CMS nachgeschlagen.
  items jsonb not null,
  total_cents integer not null check (total_cents > 0),
  paypal_order_id text unique,
  paypal_capture_id text,
  paid_at timestamptz,
  campai jsonb not null default '{}'::jsonb,
  history jsonb not null default '[]'::jsonb,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists shop_orders_status_idx
  on public.shop_orders (status, created_at desc);

create or replace function public.set_shop_order_number()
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
  perform pg_advisory_xact_lock(hashtext('shop_orders.number'));
  select coalesce(max(substring(number from 9)::integer), 0) + 1
    into next_number
    from public.shop_orders
    where number like 'SB-' || year || '-%';
  new.number := 'SB-' || year || '-' || lpad(next_number::text, 3, '0');
  return new;
end;
$$;

drop trigger if exists shop_orders_number on public.shop_orders;
create trigger shop_orders_number
  before insert on public.shop_orders
  for each row execute function public.set_shop_order_number();

-- Wer sich für ein (noch) nicht erhältliches Produkt interessiert. Ohne
-- Double-Opt-in; jede Benachrichtigung trägt einen Austragen-Link. Ein
-- zweiter Eintrag derselben Adresse ergänzt nur die Varianten.
create table if not exists public.shop_waitlist (
  id uuid primary key default gen_random_uuid(),
  product_id text not null,
  product_slug text not null,
  product_title text not null,
  variants text[] not null default '{}',
  email text not null,
  unsubscribe_token text not null unique
    default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Die App speichert E-Mails klein geschrieben.
create unique index if not exists shop_waitlist_product_email_idx
  on public.shop_waitlist (product_id, email);

-- Kundschaft hat kein Konto: Zugriff nur mit dem Service-Role-Client, nachdem
-- die App geprüft hat (öffentliche Routen) bzw. shop.manage (Verwaltung).
alter table public.shop_orders enable row level security;
alter table public.shop_waitlist enable row level security;

commit;
