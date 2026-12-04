-- 見積の記録。新しいものが上に来る一覧に使います。
-- Supabase の SQL Editor で、このファイルを1回実行してください。
create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid,
  quote_no text not null,
  customer_code text not null default '',
  customer_name text not null default '',
  contact_name text not null default '',
  postal text not null default '',
  address text not null default '',
  subject text not null default '',
  model_name text not null default '',
  quantity text not null default '',
  unit_name text not null default '',
  unit_price numeric,
  note text not null default '',
  lines jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists quotes_company_created_idx
  on public.quotes (company_id, created_at desc);

alter table public.quotes enable row level security;

grant select, insert, update, delete on table public.quotes to anon, authenticated;

drop policy if exists crane_pro_app_all on public.quotes;
create policy crane_pro_app_all
  on public.quotes
  for all
  to anon, authenticated
  using (true)
  with check (true);
