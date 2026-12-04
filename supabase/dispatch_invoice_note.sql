-- 請求書の備考。配車・作業指示の備考（notes）とは別に保存する。
-- Supabase の SQL Editor で、このファイルを1回実行してください。
alter table public.dispatches
  add column if not exists invoice_note text;
