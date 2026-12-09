begin;

-- Kasse: Privat oder Firma. Bei Firma steht der Firmenname auf der
-- Campai-Rechnung (Debitor vom Typ „business“), die bestellende Person als
-- „z. Hd.“ darunter.
alter table public.shop_orders
  add column if not exists customer_type text not null default 'private'
    check (customer_type in ('private', 'company')),
  add column if not exists company_name text;

alter table public.shop_orders
  drop constraint if exists shop_orders_company_name_check;
alter table public.shop_orders
  add constraint shop_orders_company_name_check
    check (customer_type <> 'company' or length(btrim(coalesce(company_name, ''))) > 0);

commit;
