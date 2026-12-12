begin;

-- Bestellungen atomar anlegen. Bisher prüfte die App Bestand und
-- Gutscheinlimit und legte die Bestellung danach in einem zweiten Schritt an;
-- dazwischen konnten parallele Bestellungen (etwa nach der Wartelisten-Mail)
-- dasselbe letzte Stück oder denselben Einmal-Gutschein bekommen.
-- shop_place_order prüft und legt an, unter einer Sperre.

-- Vorkasse: Wann die Zahlungserinnerung rausging. Danach läuft die Nachfrist;
-- ist sie um und Campai meldet noch einen offenen Betrag, wird storniert.
alter table public.shop_orders
  add column if not exists payment_reminded_at timestamptz;

-- Ab der 1000. Bestellung eines Jahres schnitt lpad(…, 3) die Nummer auf drei
-- Stellen ab („100“), die es schon gab — jede weitere Bestellung scheiterte.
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
  new.number := 'SB-' || year || '-'
    || lpad(next_number::text, greatest(3, length(next_number::text)), '0');
  return new;
end;
$$;

-- p_order: die Spalten der neuen Bestellung (snake_case wie in der Tabelle).
-- p_stock: {"<productId>": <Gesamtbestand laut CMS>} für jedes Produkt der
--   Bestellung mit begrenztem Bestand. Der Bestand selbst steht im CMS, die
--   Belegung nur hier — deshalb gibt die App ihn mit.
-- p_paypal_reservation_minutes: so lange halten unbezahlte PayPal-Bestellungen
--   den Bestand (PAYPAL_RESERVATION_MINUTES in der App).
--
-- Fehler (errcode P0001, die App übersetzt sie):
--   message 'shop_stock',             detail '<productId>|<noch verfügbar>'
--   message 'shop_coupon_exhausted',  detail '<code>'
--   message 'shop_coupon_unknown',    detail '<code>'
create or replace function public.shop_place_order(
  p_order jsonb,
  p_stock jsonb,
  p_paypal_reservation_minutes integer
)
returns public.shop_orders
language plpgsql
as $$
declare
  active_statuses constant text[] :=
    array['awaiting_payment', 'paid', 'ready', 'picked_up'];
  stock_entry record;
  requested integer;
  reserved integer;
  coupon_code_value text := nullif(p_order->>'coupon_code', '');
  coupon_row public.shop_coupons%rowtype;
  redemptions integer;
  inserted public.shop_orders%rowtype;
begin
  -- Eine Bestellung nach der anderen. Die Sperre gilt bis zum Ende der
  -- Transaktion, also bis die neue Zeile sichtbar ist.
  perform pg_advisory_xact_lock(hashtext('shop_orders.place'));

  -- Verfallene PayPal-Reservierungen zuerst freigeben (wie
  -- expireStalePaypalOrders in der App). Bestellungen, bei denen PayPal die
  -- Zahlung noch prüft, tragen schon eine Capture-ID und bleiben.
  update public.shop_orders
     set status = 'expired', updated_at = now()
   where status = 'awaiting_payment'
     and payment_method = 'paypal'
     and paypal_capture_id is null
     and created_at < now() - make_interval(mins => p_paypal_reservation_minutes);

  for stock_entry in select key, value from jsonb_each(coalesce(p_stock, '{}'::jsonb)) loop
    select coalesce(sum((item->>'qty')::integer), 0)
      into requested
      from jsonb_array_elements(p_order->'items') as item
     where item->>'productId' = stock_entry.key;

    select coalesce(sum((item->>'qty')::integer), 0)
      into reserved
      from public.shop_orders o,
           jsonb_array_elements(o.items) as item
     where o.status = any(active_statuses)
       and item->>'productId' = stock_entry.key;

    if reserved + requested > (stock_entry.value)::integer then
      raise exception using
        errcode = 'P0001',
        message = 'shop_stock',
        detail = stock_entry.key || '|'
          || greatest(0, (stock_entry.value)::integer - reserved)::text;
    end if;
  end loop;

  if coupon_code_value is not null then
    select * into coupon_row from public.shop_coupons where code = coupon_code_value;
    if not found or not coupon_row.active then
      raise exception using errcode = 'P0001', message = 'shop_coupon_unknown',
        detail = coupon_code_value;
    end if;
    if coupon_row.max_redemptions is not null then
      select count(*) into redemptions
        from public.shop_orders
       where coupon_code = coupon_code_value
         and status = any(active_statuses);
      if redemptions >= coupon_row.max_redemptions then
        raise exception using errcode = 'P0001', message = 'shop_coupon_exhausted',
          detail = coupon_code_value;
      end if;
    end if;
  end if;

  insert into public.shop_orders (
    payment_method, customer_type, company_name, first_name, last_name, email,
    phone, address_line, zip, city, items, coupon_code, discount_cents,
    total_cents, history
  ) values (
    p_order->>'payment_method',
    coalesce(p_order->>'customer_type', 'private'),
    nullif(p_order->>'company_name', ''),
    p_order->>'first_name',
    p_order->>'last_name',
    p_order->>'email',
    nullif(p_order->>'phone', ''),
    p_order->>'address_line',
    p_order->>'zip',
    p_order->>'city',
    p_order->'items',
    coupon_code_value,
    coalesce((p_order->>'discount_cents')::integer, 0),
    (p_order->>'total_cents')::integer,
    coalesce(p_order->'history', '[]'::jsonb)
  )
  returning * into inserted;

  return inserted;
end;
$$;

-- Nur der Service-Role-Client der App darf bestellen.
revoke all on function public.shop_place_order(jsonb, jsonb, integer) from public;
revoke all on function public.shop_place_order(jsonb, jsonb, integer) from anon, authenticated;
grant execute on function public.shop_place_order(jsonb, jsonb, integer) to service_role;

commit;
