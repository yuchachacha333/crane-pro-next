-- オペレーターの休み予定。現場が入っている配車とは別に保存する。
-- Supabase の SQL Editor で、このファイルを1回実行してください。
alter table public.dispatches
  add column if not exists is_day_off boolean not null default false;
