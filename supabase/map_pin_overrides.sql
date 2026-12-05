-- 現場マスタに無い現場でも、直したピンの位置を住所ごとに覚えておく表。
-- Supabase の SQL Editor で、このファイルを1回実行してください。

create table if not exists public.map_pin_overrides (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  address text not null,
  latitude double precision not null,
  longitude double precision not null,
  updated_at timestamptz not null default now(),
  constraint map_pin_overrides_address_nonempty check (char_length(address) > 0),
  constraint map_pin_overrides_company_address unique (company_id, address)
);

grant select, insert, update, delete on table public.map_pin_overrides to anon, authenticated;

alter table public.map_pin_overrides enable row level security;

drop policy if exists crane_pro_app_all on public.map_pin_overrides;
create policy crane_pro_app_all
  on public.map_pin_overrides
  for all
  to anon, authenticated
  using (true)
  with check (true);
