alter table public.printer_production
  add column plate_items jsonb check (jsonb_typeof(plate_items)='array'),
  add column plate_checked_at timestamptz;
notify pgrst,'reload schema';
