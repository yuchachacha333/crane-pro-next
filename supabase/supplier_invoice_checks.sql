-- 仕入先から届いた請求書の税抜総額と、その月の確認。
-- 内訳は請求書本体で管理し、ここでは月・仕入先ごとの総額だけを残す。
-- Supabase の SQL Editor で、このファイルを1回実行してください。

create table if not exists public.supplier_invoice_checks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  month_start date not null,
  supplier_key text not null,
  supplier_code text not null default '',
  supplier_name text not null,
  invoice_total numeric,
  confirmed boolean not null default false,
  confirmed_at timestamptz,
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'supplier_invoice_checks_month_start_day'
      and conrelid = 'public.supplier_invoice_checks'::regclass
  ) then
    alter table public.supplier_invoice_checks
      add constraint supplier_invoice_checks_month_start_day
      check (extract(day from month_start) = 1);
  end if;
  if not exists (
    select 1
    from pg_constraint
    where conname = 'supplier_invoice_checks_supplier_key_nonempty'
      and conrelid = 'public.supplier_invoice_checks'::regclass
  ) then
    alter table public.supplier_invoice_checks
      add constraint supplier_invoice_checks_supplier_key_nonempty
      check (char_length(supplier_key) > 0);
  end if;
  if not exists (
    select 1
    from pg_constraint
    where conname = 'supplier_invoice_checks_month_supplier_key'
      and conrelid = 'public.supplier_invoice_checks'::regclass
  ) then
    alter table public.supplier_invoice_checks
      add constraint supplier_invoice_checks_month_supplier_key
      unique (company_id, month_start, supplier_key);
  end if;
end $$;

grant select, insert, update on table public.supplier_invoice_checks to anon, authenticated;

alter table public.supplier_invoice_checks enable row level security;

drop policy if exists crane_pro_app_all on public.supplier_invoice_checks;
create policy crane_pro_app_all
  on public.supplier_invoice_checks
  for all
  to anon, authenticated
  using (true)
  with check (true);
