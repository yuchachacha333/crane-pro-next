-- 請求書を出したあとも、庸車への仕入金額と支払付帯だけは直せるようにする。
-- 売上・配車のほかの項目は、これまでどおりロックしたまま。
-- Supabase の SQL Editor で、このファイルを1回実行してください。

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
    if tg_op = 'UPDATE'
      and (to_jsonb(new) - 'purchase_amount') = (to_jsonb(old) - 'purchase_amount') then
      return new;
    end if;
    raise exception 'invoice_locked' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists dispatch_purchase_extras_block_locked on public.dispatch_purchase_extras;
