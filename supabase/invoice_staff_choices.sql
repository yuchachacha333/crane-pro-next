-- 薩摩建設の請求書で、現場ごとに選んだ担当者を残す。
-- Supabase の SQL Editor で、このファイルを1回実行してください。

create table if not exists public.invoice_staff_choices (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  period_start date not null,
  close_key text not null,
  customer_code text not null,
  job_key text not null default '',
  staff_name text not null default '',
  updated_at timestamptz not null default now(),
  constraint invoice_staff_choices_unique unique (company_id, period_start, close_key, customer_code, job_key)
);

create index if not exists invoice_staff_choices_period_idx
  on public.invoice_staff_choices (company_id, period_start, close_key);

grant select, insert, update, delete on table public.invoice_staff_choices to anon, authenticated;

alter table public.invoice_staff_choices enable row level security;

drop policy if exists crane_pro_app_all on public.invoice_staff_choices;
create policy crane_pro_app_all
  on public.invoice_staff_choices
  for all
  to anon, authenticated
  using (true)
  with check (true);
