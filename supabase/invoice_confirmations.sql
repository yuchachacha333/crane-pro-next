-- 請求書を出す前の「確認OK」と、出したあとに配車を編集できなくするロック。
-- Supabase の SQL Editor で、このファイルを1回実行してください。

create table if not exists public.invoice_confirmations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  period_start date not null,
  close_key text not null,
  customer_code text not null,
  job_key text not null default '',
  confirmed_at timestamptz not null default now(),
  constraint invoice_confirmations_unique unique (company_id, period_start, close_key, customer_code, job_key)
);

create index if not exists invoice_confirmations_period_idx
  on public.invoice_confirmations (company_id, period_start, close_key);

create table if not exists public.dispatch_invoice_locks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  dispatch_id uuid not null,
  period_start date not null,
  close_key text not null,
  customer_code text not null,
  job_key text not null default '',
  locked_at timestamptz not null default now(),
  constraint dispatch_invoice_locks_dispatch unique (company_id, dispatch_id)
);

create index if not exists dispatch_invoice_locks_dispatch_idx
  on public.dispatch_invoice_locks (dispatch_id);

grant select, insert, update, delete on table public.invoice_confirmations to anon, authenticated;
grant select, insert, update, delete on table public.dispatch_invoice_locks to anon, authenticated;

alter table public.invoice_confirmations enable row level security;
alter table public.dispatch_invoice_locks enable row level security;

drop policy if exists crane_pro_app_all on public.invoice_confirmations;
create policy crane_pro_app_all
  on public.invoice_confirmations
  for all
  to anon, authenticated
  using (true)
  with check (true);

drop policy if exists crane_pro_app_all on public.dispatch_invoice_locks;
create policy crane_pro_app_all
  on public.dispatch_invoice_locks
  for all
  to anon, authenticated
  using (true)
  with check (true);

create or replace function public.block_locked_dispatch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if exists (
    select 1
    from public.dispatch_invoice_locks
    where company_id = old.company_id
      and dispatch_id = old.id
  ) then
    raise exception 'invoice_locked' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists dispatches_block_locked on public.dispatches;
create trigger dispatches_block_locked
  before update or delete on public.dispatches
  for each row
  execute function public.block_locked_dispatch();

create or replace function public.block_locked_dispatch_child()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  target uuid;
begin
  target := coalesce(new.dispatch_id, old.dispatch_id);
  if target is not null and exists (
    select 1 from public.dispatch_invoice_locks where dispatch_id = target
  ) then
    raise exception 'invoice_locked' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists dispatch_extras_block_locked on public.dispatch_extras;
create trigger dispatch_extras_block_locked
  before insert or update or delete on public.dispatch_extras
  for each row
  execute function public.block_locked_dispatch_child();

drop trigger if exists dispatch_purchase_extras_block_locked on public.dispatch_purchase_extras;
create trigger dispatch_purchase_extras_block_locked
  before insert or update or delete on public.dispatch_purchase_extras
  for each row
  execute function public.block_locked_dispatch_child();
