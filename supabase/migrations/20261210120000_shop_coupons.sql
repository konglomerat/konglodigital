begin;

-- Gutscheincodes für den Shop. Angelegt in der Verwaltung (shop.manage),
-- eingelöst an der Kasse. Je Bestellung höchstens ein Code; der Rabatt wird
-- serverseitig nachgerechnet und mit der Bestellung gespeichert.
create table if not exists public.shop_coupons (
  id uuid primary key default gen_random_uuid(),
  -- Die App speichert Codes in Großbuchstaben ohne Leerzeichen.
  code text not null unique check (code ~ '^[A-Z0-9_-]{3,40}$'),
  kind text not null check (kind in ('percent', 'amount')),
  -- percent: 1–99 (%), amount: Cent (brutto).
  value integer not null check (value > 0),
  active boolean not null default true,
  valid_from timestamptz,
  valid_until timestamptz,
  -- null = unbegrenzt oft einlösbar.
  max_redemptions integer check (max_redemptions is null or max_redemptions > 0),
  -- Mindestbestellwert in Cent (brutto), null = keiner.
  min_order_cents integer check (min_order_cents is null or min_order_cents > 0),
  note text,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind <> 'percent' or value between 1 and 99)
);

alter table public.shop_coupons enable row level security;

-- Bestellungen merken sich Code und Rabatt; total_cents bleibt der zu
-- zahlende Betrag (nach Rabatt).
alter table public.shop_orders
  add column if not exists coupon_code text,
  add column if not exists discount_cents integer not null default 0
    check (discount_cents >= 0);

create index if not exists shop_orders_coupon_code_idx
  on public.shop_orders (coupon_code)
  where coupon_code is not null;

commit;
