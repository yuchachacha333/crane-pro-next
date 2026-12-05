-- 庸車（外注）への支払いにかかる付帯明細（残業・鉄板・高速代など）。
-- 売上側の付帯（dispatch_extras）とは分けて保存する。
-- Supabase の SQL Editor で、このファイルを1回実行してください。

create table if not exists public.dispatch_purchase_extras (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  dispatch_id uuid not null references public.dispatches(id) on delete cascade,
  item_name text not null default '',
  quantity numeric not null default 1,
  unit text not null default '',
  unit_price numeric not null default 0,
  amount numeric not null default 0,
  notes text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists dispatch_purchase_extras_dispatch_idx on public.dispatch_purchase_extras (dispatch_id);
create index if not exists dispatch_purchase_extras_company_idx on public.dispatch_purchase_extras (company_id);

grant select, insert, update, delete on table public.dispatch_purchase_extras to anon, authenticated;

alter table public.dispatch_purchase_extras enable row level security;

drop policy if exists crane_pro_app_all on public.dispatch_purchase_extras;
create policy crane_pro_app_all
  on public.dispatch_purchase_extras
  for all
  to anon, authenticated
  using (true)
  with check (true);
